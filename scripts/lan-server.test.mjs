import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,symlink,writeFile} from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import worker from '../worker/index.js';
import {lanHost,lanPort,loopback,meetingServer} from './lan-server.mjs';
import {meetingTLS} from './lan-tls.mjs';

test('LAN selection fails closed for public, unassigned or ambiguous addresses',()=>{
  const interfaces={en0:[{address:'192.168.1.5'}],utun1:[{address:'10.0.0.2'}]};
  assert.equal(lanHost(undefined,interfaces),'192.168.1.5');
  interfaces.en1=[{address:'172.17.1.3'}];
  assert.throws(()=>lanHost(undefined,interfaces));
  assert.equal(lanHost('172.17.1.3',interfaces),'172.17.1.3');
  for (const host of ['0.0.0.0','192.168.1.6','8.8.8.8','localhost','::']) {
    assert.throws(()=>lanHost(host,interfaces));
  }
  for (const port of ['0','80','65536','4178/somewhere']) assert.throws(()=>lanPort(port));
});

test('loopback TLS, static files, worker cookies and cancellation of live room events', {timeout:15000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'imkon-server-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const directory=join(dir,'client');
  await mkdir(directory);
  await writeFile(join(directory,'index.html'),'<html><head></head><body>test</body></html>');
  await writeFile(join(directory,'sample.mp4'),'0123456789');
  await writeFile(join(directory,'sample.wasm'),'test');
  await writeFile(join(dir,'outside.js'),'outside');
  await symlink(join(dir,'outside.js'),join(directory,'outside.js'));
  const certificate=await meetingTLS({host:loopback});
  t.after(certificate.cleanup);
  const {tls}=certificate;
  assert.equal(certificate.leaf.checkIP(loopback),loopback);
  const password=randomUUID();
  const env={LOCAL_ROOMS:true,ACCOUNT_USERNAME:'fixture',SESSION_SECRET:randomUUID(),
    ACCOUNT_PASSWORD_SHA256:createHash('sha256').update(password).digest('hex')};
  const publicOrigin='https://192.168.1.5:4179';
  const aborted=Promise.withResolvers(), canceled=Promise.withResolvers();
  const handler={
    fetch(req,context) {
      assert.equal(context.LOCAL_ROOMS,true);
      if (new URL(req.url).pathname!=='/api/rooms/ABCD123456/events') return worker.fetch(req,context);
      assert.equal(req.headers.get('cf-connecting-ip'),loopback);
      assert.equal(req.headers.get('oai-authenticated-user-id'),null);
      assert.equal(req.headers.get('authorization'),'Bearer example');
      assert.equal(req.headers.get('x-imkon-room'),'ABCD123456');
      req.signal.addEventListener('abort',()=>aborted.resolve(),{once:true});
      return new Response(new ReadableStream({
        start(controller){controller.enqueue(new TextEncoder().encode('{"event":"ready"}\n'));},
        cancel(){canceled.resolve();}
      }),{headers:{'Content-Type':'application/x-ndjson'}});
    }
  };
  async function listen(secure) {
    const server=await meetingServer({directory,tls:secure?tls:undefined,env,publicOrigin,handler});
    server.listen(0,loopback);
    await once(server,'listening');
    t.after(()=>{server.close();server.closeAllConnections();});
    const port=server.address().port;
    const origin=(secure?'https://':'http://')+loopback+':'+port;
    async function request(path,{headers={},body,stream}={}) {
      const req=(secure?https:http).request({hostname:loopback,port,ca:tls.cert,agent:false,
        path,method:body?'POST':'GET',headers:{origin,...headers}});
      req.end(body);
      const [res]=await once(req,'response');
      if (stream) return res;
      const chunks=[];
      for await (const chunk of res) chunks.push(chunk);
      return {status:res.statusCode,headers:res.headers,text:Buffer.concat(chunks).toString()};
    }
    return {request,origin};
  }
  const {request,origin}=await listen(true);
  const local=await listen(false);
  for (const client of [request,local.request]) {
    const index=await client('/?room=ABCD123456');
    assert.equal(index.status,200);
    assert.ok(index.text.includes('<meta name="imkon-lan-origin" content="'+publicOrigin+'">'));
    assert.equal((await client('/',{headers:{host:'127.0.0.1:1'}})).status,421);
    for (const path of ['/.env','/../outside.js','/%2e%2e/outside.js','/outside.js','/@vite/client','/worker/index.js']) {
      assert.equal((await client(path)).status,404);
    }
  }
  assert.equal((await local.request('/api/session',{headers:{origin}})).status,403);
  assert.equal((await request('/sample.wasm')).headers['content-type'],'application/wasm');
  const segment=await request('/sample.mp4',{headers:{range:'bytes=2-5'}});
  assert.equal(segment.status,206);
  assert.equal(segment.text,'2345');
  assert.equal((await request('/sample.mp4',{headers:{range:'bytes=12-'}})).status,416);
  assert.equal((await request('/api/login',{body:'x'.repeat(2049)})).status,413);
  const login=await request('/api/login',{body:JSON.stringify({username:'fixture',password})});
  assert.equal(login.status,200);
  const cookie=login.headers['set-cookie'][0];
  assert.match(cookie,/^__Host-.*HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await request('/api/session',{headers:{cookie:cookie.split(';')[0]}})).status,200);
  // A logged-in host and a guest on the second listener must share one room,
  // without sending the host's account cookie to the guest.
  const post = (client,path,data,headers={}) => client(path,{
    headers:{'content-type':'application/json',...headers},body:JSON.stringify(data)
  });
  const account={cookie:cookie.split(';')[0]};
  const create=await post(request,'/api/rooms/create',{name:'Aziz',mode:'voice',capacity:2},account);
  assert.equal(create.status,200);
  const room=JSON.parse(create.text);
  const joined=await post(local.request,'/api/rooms/join',{name:'Nodira',mode:'sign',code:room.code});
  assert.equal(joined.status,200);
  assert.equal(joined.headers['set-cookie'],undefined);
  const guest={authorization:'Bearer '+JSON.parse(joined.text).token};
  const host={...account,authorization:'Bearer '+room.token};
  const base='/api/rooms/'+room.code;
  const stream=await request(base+'/events',{stream:true,headers:host});
  assert.equal(stream.statusCode,200);
  assert.equal(JSON.parse((await once(stream,'data'))[0]).members.length,2);
  const message=once(stream,'data');
  const sent=await post(local.request,base+'/action',{
    type:'message',id:randomUUID(),kind:'sign',text:'Salom'
  },guest);
  assert.equal(sent.status,200);
  assert.equal(JSON.parse((await message)[0]).message.text,'Salom');
  stream.destroy();
  await post(local.request,base+'/action',{type:'leave'},guest);
  await post(request,base+'/action',{type:'leave'},host);

  const live=await request('/api/rooms/ABCD123456/events',{stream:true,headers:{
    'cf-connecting-ip':'8.8.8.8','oai-authenticated-user-id':'spoofed',
    authorization:'Bearer example','x-imkon-room':'ABCD123456'
  }});
  assert.equal(live.statusCode,200);
  assert.equal((await once(live,'data'))[0].toString(),'{"event":"ready"}\n');
  live.destroy();
  await Promise.all([aborted.promise,canceled.promise]);
});
