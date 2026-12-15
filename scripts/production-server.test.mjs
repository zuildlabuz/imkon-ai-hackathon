import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,mkdir,rm,writeFile,symlink} from 'node:fs/promises';
import {request} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {gunzipSync,gzipSync} from 'node:zlib';
import worker from '../worker/index.js';
import {productionServer} from './serve-production.mjs';

const origin='https://imkon.terantrade.uz';
const password=randomUUID();
const env={PUBLIC_ORIGIN:origin,ACCOUNT_USERNAME:'fixture',SESSION_SECRET:randomUUID(),
  ACCOUNT_PASSWORD_SHA256:createHash('sha256').update(password).digest('hex'),
  ELEVENLABS_API_KEY:'fixture',TURN_SECRET:randomUUID(),UNRELATED:'ignored'};

test('production rejects incomplete credentials and a mismatched origin before listening',async()=>{
  for (const key of ['ACCOUNT_USERNAME','SESSION_SECRET','ACCOUNT_PASSWORD_SHA256','ELEVENLABS_API_KEY','PUBLIC_ORIGIN']) {
    await assert.rejects(productionServer({env:{...env,[key]:''}}),new RegExp(key));
  }
  await assert.rejects(productionServer({env:{...env,PUBLIC_ORIGIN:origin+'/other'}}),/PUBLIC_ORIGIN/);
});

test('production handles a trusted proxy, same-origin sessions, assets and streaming rooms',{timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'imkon-production-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const directory=join(dir,'client');
  await mkdir(join(directory,'assets'),{recursive:true});
  await writeFile(join(directory,'index.html'),'<head>https://imkon.zuildlab.uz</head>');
  await writeFile(join(directory,'assets/index-ABcd1234.js'),'x'.repeat(2048));
  await writeFile(join(directory,'model.onnx'),'test');
  await writeFile(join(directory,'module.mjs'),'test');
  await writeFile(join(directory,'module.wasm'),'test');
  await writeFile(join(dir,'private.js'),'private');
  await symlink(join(dir,'private.js'),join(directory,'symlink.js'));
  let incoming;
  const handler={fetch(req,config){
    incoming={url:req.url,headers:req.headers,config};
    return worker.fetch(req,config);
  }};
  const server=await productionServer({directory,env,handler});
  t.after(()=>{server.close();server.closeAllConnections();});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port;
  const proxy={host:new URL(origin).host,origin,'x-forwarded-for':'2001:db8::3','x-forwarded-proto':'https'};
  async function call(path,{headers={},data,local=false,stream=false}={}) {
    const req=request({port,path,hostname:'127.0.0.1',agent:false,method:data?'POST':'GET',
      headers:{...(!local&&proxy),'content-type':'application/json',...headers}});
    req.end(data&&JSON.stringify(data));
    const [res]=await once(req,'response');
    if (stream) return res;
    const chunks=[];
    for await (const chunk of res) chunks.push(chunk);
    return {status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)};
  }
  assert.equal((await call('/healthz',{local:true})).status,200);
  assert.equal((await call('/healthz')).status,404);
  assert.equal((await call('/',{local:true})).status,421);
  assert.equal((await call('/',{headers:{host:'localhost'}})).status,421);
  assert.equal((await call('/',{headers:{'x-forwarded-proto':'http'}})).status,403);
  assert.equal((await call('/',{headers:{'x-forwarded-for':'1.2.3.4, 127.0.0.1'}})).status,403);
  assert.equal((await call('/api/login',{data:{},headers:{origin:'https://invalid.test'}})).status,403);
  for (const path of ['/.env','/../private.js','/%2e%2e/private.js','/symlink.js','/.git/index','/worker/index.js']) {
    assert.equal((await call(path)).status,404);
  }
  assert.equal((await call('/?room=ABCD123456')).body.toString(),'<head>'+origin+'</head>');
  const js=await call('/assets/index-ABcd1234.js',{headers:{'accept-encoding':'gzip, br'}});
  assert.equal(js.headers['content-encoding'],'gzip');
  assert.match(js.headers['cache-control'],/immutable/);
  assert.equal(gunzipSync(js.body).length,2048);
  assert.equal((await call('/module.mjs')).headers['content-type'],'text/javascript');
  assert.equal((await call('/module.wasm')).headers['content-type'],'application/wasm');
  await writeFile(join(directory,'module.wasm.gz'),gzipSync('test'));
  const packed=await call('/module.wasm',{headers:{'accept-encoding':'gzip, br'}});
  assert.equal(packed.headers['content-type'],'application/wasm');
  assert.equal(packed.headers['content-encoding'],'gzip');
  assert.equal(gunzipSync(packed.body).toString(),'test');
  assert.equal((await call('/module.wasm',{headers:{'accept-encoding':'gzip;q=0'}})).body.toString(),'test');
  assert.equal((await call('/module.wasm.gz')).status,404);
  const model=await call('/model.onnx');
  assert.match(model.headers['cache-control'],/no-cache/);
  assert.equal((await call('/model.onnx',{headers:{'if-none-match':model.headers.etag}})).status,304);
  const login=await call('/api/login',{data:{username:'fixture',password},
    headers:{'cf-connecting-ip':'192.0.2.33','oai-authenticated-user-id':'spoofed'}});
  assert.equal(login.status,200);
  assert.equal(incoming.url,origin+'/api/login');
  assert.equal(incoming.headers.get('cf-connecting-ip'),proxy['x-forwarded-for']);
  assert.equal(incoming.headers.get('oai-authenticated-user-id'),null);
  assert.equal(incoming.config.UNRELATED,undefined);
  assert.equal(incoming.config.TURN_SECRET,env.TURN_SECRET);
  assert.equal(incoming.config.LOCAL_ROOMS,true);
  assert.match(login.headers['set-cookie'][0],/HttpOnly; Secure; SameSite=Strict/);
  const headers={cookie:login.headers['set-cookie'][0].split(';')[0]};
  const create=await call('/api/rooms/create',{headers,data:{name:'Test',mode:'voice',capacity:2}});
  assert.equal(create.status,200);
  const room=JSON.parse(create.body);
  headers.authorization='Bearer '+room.token;
  const base='/api/rooms/'+room.code;
  const events=await call(base+'/events',{headers,stream:true});
  assert.equal(events.statusCode,200);
  assert.equal(events.headers['x-accel-buffering'],'no');
  assert.equal(JSON.parse((await once(events,'data'))[0]).type,'snapshot');
  const message=once(events,'data');
  await call(base+'/action',{headers,data:{type:'message',kind:'text',text:'Salom',id:randomUUID()}});
  assert.equal(JSON.parse((await message)[0]).message.text,'Salom');
  events.destroy();
  assert.equal((await call(base+'/action',{headers,data:{type:'leave'}})).status,200);
});
