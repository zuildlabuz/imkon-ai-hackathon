import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import worker,{ConversationRoom} from './index.js';

const origin = 'https://imkon.test';
const password = 'temporary-fixture-password';
const hello = (kind = 'text', text = 'Salom') => ({type:'message',id:crypto.randomUUID(),kind,text});
const offer = () => ({type:'offer',exchange:crypto.randomUUID(),sdp:'v=0\r\ns=Test\r\n'});
const joiner = {name:'Ali',mode:'sign'};
const create = {...joiner,mode:'voice',capacity:2};
const scope = room => ({authorization:'Bearer ' + room.token,'x-imkon-room':room.code});
const read = async reader => {
  const {value,done} = await reader.read();
  assert.equal(done,false);
  const line = new TextDecoder().decode(value);
  assert.ok(line.endsWith('\n'));
  return line.trim() ? JSON.parse(line) : null;
};
async function json(response) {
  const body = await response.json();
  assert.equal(response.status,200,JSON.stringify(body.error));
  return body;
}

async function fixture(t,settings = {}) {
  const env = {LOCAL_ROOMS:true, ACCOUNT_USERNAME:'Test', ACCOUNT_PASSWORD_SHA256:createHash('sha256').update(password).digest('hex'),
    SESSION_SECRET:crypto.randomUUID(),...settings};
  const ip = crypto.randomUUID();
  function request(path, {cookie,body,headers,signal} = {}) {
    const data = body instanceof FormData ? body : JSON.stringify(body);
    return worker.fetch(new Request(origin + '/api/' + path, {
      method:body === undefined ? 'GET' : 'POST', body:data, signal,
      headers:{origin,'cf-connecting-ip':ip,...(cookie && {cookie}),
        ...(typeof data === 'string' && {'content-type':'application/json'}),...headers}
    }),env);
  }
  async function login() {
    const result = await request('login',{body:{username:'Test',password}});
    assert.equal(result.status,200);
    return result.headers.get('set-cookie').split(';')[0];
  }
  const cookie = await login();
  const rooms = [];
  async function open(overrides = {}, credentials = cookie) {
    const room = await json(await request('rooms/create',{cookie:credentials,body:{...create,...overrides}}));
    rooms.push({...room,cookie:credentials});
    return rooms.at(-1);
  }
  async function join(room,overrides = {}) {
    const result = await request('rooms/join',{body:{...joiner,code:room.code,...overrides}});
    assert.equal(result.headers.get('set-cookie'),null);
    rooms.push(await json(result));
    return rooms.at(-1);
  }
  function call(room,body,overrides = {}) {
    return request('rooms/' + room.code + (body ? '/action' : '/events'),
      {body,cookie:room.cookie,headers:scope(room),...overrides});
  }
  async function listen(room,signal) {
    const response = await call(room,undefined,{signal});
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/application\/x-ndjson/);
    assert.match(response.headers.get('cache-control'),/no-store/);
    const reader = response.body.getReader();
    t.after(() => reader.cancel());
    return reader;
  }
  const leave = room => call(room,{type:'leave'});
  t.after(async () => {for (const room of rooms) await leave(room);});
  return {env,cookie,request,login,open,join,call,listen,leave};
}

test('only a logged-in owner can create, while a code grants just one room seat',async t => {
  const f = await fixture(t);
  assert.equal((await f.request('rooms/create',{body:create})).status,401);
  assert.equal((await f.request('rooms/create',{cookie:f.cookie,body:create,headers:{origin:'https://foreign.test'}})).status,403);
  const a = await f.open(), b = await f.open();
  assert.match(a.code,/^[A-HJ-NP-Z2-9]{10}$/);
  assert.notEqual(a.code,b.code);
  const guest = await f.join(a,{code:a.code.toLowerCase().replace(/^(.{5})/,'$1-'),name:'  ali  '});
  assert.equal(guest.self.name,'ali (2)');
  assert.deepEqual(guest.members,[a.self,guest.self]);
  assert.notEqual(guest.token,a.token);
  assert.deepEqual(Object.keys(guest.self).sort(),['id','mode','name']);
  assert.equal((await f.request('session',{headers:scope(guest)})).status,401);
  assert.equal((await f.request('rooms/create',{body:create,headers:scope(guest)})).status,401);
  assert.equal((await f.request('rooms/join',{body:{code:a.code,...joiner}})).status,409);
  assert.equal((await f.call(a,hello(),{cookie:undefined})).status,403);
  assert.equal((await f.call(a,hello(),{cookie:await f.login()})).status,403);
  assert.equal((await f.call(a,hello(),{headers:{}})).status,403);
  assert.equal((await f.call({...guest,code:b.code},hello())).status,403);
  assert.equal((await f.call({...guest,code:b.code})).status,403);
  assert.equal((await f.call(guest,hello(),{headers:{...scope(guest),origin:'https://foreign.test'}})).status,403);
  assert.equal((await f.call(guest,undefined,{headers:{...scope(guest),'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await f.call(guest,hello())).status,200);
  assert.equal((await f.leave(guest)).status,200);
  assert.equal((await f.call(guest,hello())).status,403);
  assert.equal((await f.leave(a)).status,200);
  assert.equal((await f.request('rooms/join',{body:{code:a.code,...joiner}})).status,404);
});

test('active legacy session cookies still bind their owner to a room',async t => {
  const f = await fixture(t);
  const payload = Buffer.from(JSON.stringify({sub:'zuild-test',name:'Test',actor:'local',exp:Date.now()/1000 + 500})).toString('base64url');
  const signature = createHmac('sha256',f.env.SESSION_SECRET).update(payload).digest('base64url');
  const legacy = '__Host-imkon_session=' + payload + '.' + signature;
  const host = await f.open({},legacy);
  assert.equal((await f.call(host,hello())).status,200);
  assert.equal((await f.call(host,hello(),{cookie:f.cookie})).status,403);
});

test('stream snapshots, aliases, server authorship, retry deduplication and leave',async t => {
  const f = await fixture(t), host = await f.open();
  const first = await f.listen(host);
  assert.deepEqual(await read(first),{type:'snapshot',members:[host.self],messages:[]});
  const guest = await f.join(host);
  assert.deepEqual(await read(first),{type:'members',members:[host.self,guest.self]});
  const second = await f.listen(guest);
  assert.deepEqual(await read(second),{type:'snapshot',members:[host.self,guest.self],messages:[]});
  const bad = {...hello('voice'),author:host.self};
  assert.equal((await f.call(guest,bad)).status,400);
  const item = {...hello('sign','  Rahmat!  '),author:host.self,time:1};
  const {message} = await json(await f.call(guest,item));
  assert.deepEqual(message.author,guest.self);
  assert.equal(message.text,'Rahmat!');
  assert.ok(message.time > 1);
  assert.deepEqual(await read(first),{type:'message',message});
  assert.deepEqual(await read(second),{type:'message',message});
  assert.deepEqual(await json(await f.call(guest,item)),{message});
  assert.equal((await f.call(guest,{...item,text:'Boshqa'})).status,409);
  assert.equal((await f.call(host,{...item,kind:'text'})).status,409);
  await f.leave(guest);
  assert.equal((await second.read()).done,true);
  assert.deepEqual(await read(first),{type:'members',members:[host.self]});
  const replacement = await f.join(host,{name:'Olim'});
  assert.deepEqual(replacement.messages,[message]);
});

test('concurrent joins cap a group at eight; SDP is private and queued until the target listens',async t => {
  const f = await fixture(t), host = await f.open({capacity:8});
  const guests = await Promise.all(Array.from({length:7},() => f.join(host)));
  assert.equal(new Set(guests.map(p => p.self.name)).size,7);
  assert.equal((await f.request('rooms/join',{body:{...joiner,code:host.code}})).status,409);
  const a = guests[0], b = guests[1], c = guests[2], signal = offer();
  const observer = await f.listen(c);
  assert.equal((await read(observer)).members.length,8);
  assert.equal((await f.call(a,{type:'signal',to:b.self.id,from:c.self.id,signal})).status,200);
  const target = await f.listen(b);
  assert.equal((await read(target)).type,'snapshot');
  assert.deepEqual(await read(target),{type:'signal',from:a.self.id,signal});
  assert.equal((await f.call(a,{type:'signal',to:b.self.id,signal:{type:'restart'}})).status,200);
  assert.deepEqual(await read(target),{type:'signal',from:a.self.id,signal:{type:'restart'}});
  await f.call(a,hello());
  assert.equal((await read(observer)).type,'message');
  for (const value of [null,'sdp',{type:'voice',data:'fake'},{...signal,sdp:'s'.repeat(32769)}]) {
    assert.equal((await f.call(a,{type:'signal',to:b.self.id,signal:value})).status,400);
  }
  assert.equal((await f.call(a,{type:'signal',to:a.self.id,signal})).status,400);
  assert.equal((await f.call(a,{type:'signal',to:crypto.randomUUID(),signal})).status,400);
});

test('stream replacement ignores late aborts, sends heartbeat and releases seats after grace',async t => {
  t.mock.timers.enable({apis:['Date','setInterval'],now:Date.now()});
  const f = await fixture(t), host = await f.open(), guest = await f.join(host);
  const first = new AbortController(), second = new AbortController();
  const old = await f.listen(host,first.signal), next = await f.listen(host,second.signal);
  await read(old);
  assert.equal((await old.read()).done,true);
  await read(next);
  first.abort();
  t.mock.timers.tick(12_000);
  assert.equal(await read(next),null);
  const visitor = await f.listen(guest);
  await read(visitor);
  await visitor.cancel();
  t.mock.timers.tick(29_000);
  const resumed = await f.listen(guest);
  assert.equal((await read(resumed)).members.length,2);
  await resumed.cancel();
  t.mock.timers.tick(31_000);
  assert.equal((await f.call(guest,hello())).status,403);
  assert.equal((await f.join(host)).members.length,2);
  second.abort();
  t.mock.timers.tick(42_000);
  assert.equal((await f.request('rooms/join',{body:{...joiner,code:host.code}})).status,404);
});

test('scoped speech checks membership, quotas and CSRF before reaching the provider',async t => {
  const f = await fixture(t,{ELEVENLABS_API_KEY:'test-fixture'}), host = await f.open(), guest = await f.join(host);
  const fetch = t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(options.headers['xi-api-key'],'test-fixture');
    assert.ok(!JSON.stringify(options.headers).includes(guest.token));
    return url.includes('speech-to-text') ? Response.json({text:'Rahmat'}) : new Response('audio');
  });
  const speech = (headers = scope(guest)) => f.request('speech',{headers,body:{text:'Salom'}});
  assert.equal((await speech({authorization:scope(guest).authorization})).status,401);
  assert.equal((await speech({...scope(guest),origin:'https://foreign.test'})).status,403);
  assert.equal((await speech({...scope(guest),authorization:'Bearer ' + crypto.randomUUID()})).status,403);
  assert.equal((await speech({...scope(guest),'x-imkon-room':(await f.open()).code})).status,403);
  assert.equal(fetch.mock.callCount(),0);
  for (let i=0;i<40;i++) assert.equal((await speech()).status,200);
  const denied = await speech();
  assert.equal(denied.status,429);
  assert.ok(Number(denied.headers.get('retry-after')) > 0);
  const form = new FormData();
  form.set('audio',new Blob([new Uint8Array(150)],{type:'audio/webm'}),'clip.webm');
  const transcribe = () => f.request('transcribe',{headers:scope(guest),body:form});
  assert.deepEqual(await json(await transcribe()),{text:'Rahmat'});
  await f.leave(guest);
  assert.equal((await speech()).status,403);
  assert.equal((await transcribe()).status,403);
  assert.equal(fetch.mock.callCount(),41);
});

test('input limits, message rate and finite room history',async t => {
  const f = await fixture(t);
  const opening = body => f.request('rooms/create',{cookie:f.cookie,body});
  for (const input of [{name:' '},{name:'x'.repeat(41)},{name:'A\u202eB'},{mode:'admin'},{capacity:9}]) {
    assert.equal((await opening({...create,...input})).status,400);
  }
  assert.equal((await opening({...create,name:'x'.repeat(1500)})).status,413);
  const host = await f.open();
  for (const item of [{...hello(),id:'bad'},hello('text',' '),hello('text','a'.repeat(1001))]) {
    assert.equal((await f.call(host,item)).status,400);
  }
  const original = hello('voice','0');
  const originalReply = await json(await f.call(host,original));
  for (let i=1;i<60;i++) assert.equal((await f.call(host,hello('voice',String(i)))).status,200);
  assert.deepEqual(await json(await f.call(host,original)),originalReply);
  assert.equal((await f.call(host,hello())).status,429);
  const guest = await f.join(host);
  assert.equal(guest.messages.length,50);
  assert.equal(guest.messages[0].text,'10');
  assert.equal(guest.messages.at(-1).text,'59');
  for (let i=0;i<39;i++) await f.request('rooms/join',{body:{code:'bad',...joiner}});
  assert.equal((await f.request('rooms/join',{body:{code:'bad',...joiner}})).status,429);
});

test('production fails closed without the binding and routes by code across Worker requests',async t => {
  const objects = new Map(), ops = [];
  const f = await fixture(t,{LOCAL_ROOMS:false,ELEVENLABS_API_KEY:'test-fixture'});
  assert.equal((await f.request('rooms/create',{cookie:f.cookie,body:create})).status,503);
  f.env.ROOMS = {
    idFromName:name => name,
    get(code) {
      if (!objects.has(code)) objects.set(code,new ConversationRoom());
      return {async fetch(request) {
        assert.equal(request.headers.get('cookie'),null);
        const input = await request.clone().json();
        assert.equal(input.code,code);
        ops.push(input.op);
        if (input.op === 'speech') {
          assert.deepEqual(input.data,{});
          assert.equal(input.weight,3);
          assert.equal(JSON.stringify(input).includes('Salom'),false);
        }
        return objects.get(code).fetch(request);
      }};
    }
  };
  const host = await f.open(), guest = await f.join(host);
  const stream = await f.listen(guest);
  assert.equal((await read(stream)).members.length,2);
  await f.call(host,hello());
  assert.equal((await read(stream)).type,'message');
  t.mock.method(globalThis,'fetch',async () => new Response('audio'));
  assert.equal((await f.request('speech',{headers:{...scope(guest),'content-length':'16'},body:{text:'Salom'}})).status,200);
  assert.equal(objects.size,1);
  assert.deepEqual(ops,['create','join','events','action','speech']);
});

test('room-wide speech quotas survive seat changes and the owner session bounds guest access',async t => {
  const f = await fixture(t,{ELEVENLABS_API_KEY:'test-fixture'});
  const host = await f.open({capacity:8});
  const a = await f.join(host), b = await f.join(host);
  const provider = t.mock.method(globalThis,'fetch',async () => new Response('audio'));
  const speak = member => f.request('speech',{headers:scope(member),body:{text:'A'.repeat(1000)}});
  for (const member of [a,b]) {
    for (let i=0;i<12;i++) assert.equal((await speak(member)).status,200);
    await f.leave(member);
  }
  const guest = await f.join(host);
  const reader = await f.listen(guest);
  assert.equal((await read(reader)).type,'snapshot');
  assert.equal((await speak(guest)).status,429);
  const now = Date.now();
  t.mock.method(Date,'now',() => now + 4*60*60*1000);
  assert.equal((await speak(guest)).status,404);
  assert.equal((await reader.read()).done,true);
  assert.equal((await f.call(guest,hello())).status,404);
  assert.equal(provider.mock.callCount(),24);
});

test('guest upload limits cannot be bypassed by omitting Content-Length',async t => {
  const f = await fixture(t,{ELEVENLABS_API_KEY:'test-fixture'}), guest = await f.join(await f.open());
  const provider = t.mock.method(globalThis,'fetch',async () => new Response('unexpected'));
  assert.equal((await f.request('speech',{headers:scope(guest),body:{text:'x'.repeat(10001)}})).status,413);
  const upload = new Request(origin+'/api/transcribe',{
    method:'POST',headers:{origin,...scope(guest),'content-type':'multipart/form-data; boundary=test'},
    body:new Uint8Array(8 * 1024 * 1024 + 1)
  });
  assert.equal(upload.headers.has('content-length'),false);
  assert.equal((await worker.fetch(upload,f.env)).status,413);
  assert.equal(provider.mock.callCount(),0);
});

test('temporary relay credentials stay private to each admitted voice participant',async t => {
  const secret = crypto.randomUUID();
  const urls = ['turn:relay.test:3478?transport=udp','turn:relay.test:3478?transport=tcp'];
  const f = await fixture(t,{TURN_SECRET:secret,TURN_URLS:urls.join(', ')});
  const response = await f.request('rooms/create',{cookie:f.cookie,body:{...create,capacity:8}});
  assert.match(response.headers.get('cache-control'),/no-store/);
  const host = {...await json(response),cookie:f.cookie};
  t.after(() => f.leave(host));
  const events = await f.listen(host);
  const snapshot = await read(events);
  const now = Date.now();
  t.mock.method(Date,'now',() => now + 90_000);
  const guest = await f.join(host,{mode:'voice'}), signer = await f.join(host);
  const expires = JSON.parse(Buffer.from(f.cookie.split('=')[1].split('.')[0],'base64url')).exp;
  for (const seat of [host,guest]) {
    const username = expires + ':' + seat.self.id;
    const credential = createHmac('sha1',secret).update(username).digest('base64');
    assert.deepEqual(seat.iceServers,[{urls,username,credential}]);
    assert.ok(!JSON.stringify(seat).includes(secret));
  }
  assert.equal(signer.iceServers,undefined);
  const firstRoster = await read(events), secondRoster = await read(events);
  const denied = await f.request('rooms/join',{body:{code:'not-valid',...create}});
  assert.equal(denied.status,400);
  const publicData = JSON.stringify([snapshot,firstRoster,secondRoster,signer,await denied.json()]);
  for (const privateValue of [secret,'iceServers',host.iceServers[0].credential,guest.iceServers[0].credential]) {
    assert.ok(!publicData.includes(privateValue));
  }
});

test('relay configuration supports JSON and a single fallback, otherwise keeps direct WebRTC',async t => {
  const url = 'turns:relay.test:5349?transport=tcp';
  const f = await fixture(t,{TURN_SECRET:'fixture',TURN_URLS:JSON.stringify([url,url,'https://invalid'])});
  assert.deepEqual((await f.open()).iceServers[0].urls,[url]);
  f.env.TURN_URLS='turn:user:pass@relay.test:3478';
  assert.equal((await f.open()).iceServers,undefined);
  f.env.TURN_URL=url;
  assert.deepEqual((await f.open()).iceServers[0].urls,[url]);
  delete f.env.TURN_SECRET;
  assert.equal((await f.open()).iceServers,undefined);
});

test('only voice listeners acknowledge recent signs and only their author sees the best playback state',async t=>{
  const f=await fixture(t), a=await f.open({capacity:8}), b=await f.join(a), c=await f.join(a,{mode:'voice'});
  const listener=await f.listen(b);
  await read(listener);
  const sign=hello('sign');
  await json(await f.call(b,sign));await read(listener);
  const state=(peer,status,order,id=sign.id)=>f.call(peer,{type:'playback',id,order,status});
  assert.equal((await state(b,'played',1)).status,400);
  assert.equal((await state(a,'forged',1)).status,400);
  assert.equal((await state(a,'playing',1,crypto.randomUUID())).status,400);
  await json(await state(a,'muted',1));
  assert.deepEqual(await read(listener),{type:'playback',id:sign.id,status:'muted'});
  await json(await state(c,'playing',2));
  assert.equal((await read(listener)).status,'playing');
  await json(await state(c,'queued',1));
  await json(await state(c,'played',3));
  assert.equal((await read(listener)).status,'played');
  await json(await state(a,'failed',2));
  const replay=await f.listen(b);
  assert.equal((await read(replay)).type,'snapshot');
  assert.deepEqual(await read(replay),{type:'playback',id:sign.id,status:'played'});
  assert.equal((await f.join(a)).messages[0].status,undefined);
});

test('size-based quotas enforce the same mixed budget across short and large room turns',async t=>{
  const f=await fixture(t,{ELEVENLABS_API_KEY:'test-fixture'});
  const room=await f.open({capacity:8}), a=await f.join(room), b=await f.join(room);
  const provider=t.mock.method(globalThis,'fetch',async url=>url.includes('speech-to-text')
    ?Response.json({text:'Rahmat'}):new Response('audio'));
  const speak=(member,n)=>f.request('speech',{headers:{...scope(member),'content-length':String(n+11)},body:{text:'a'.repeat(n)}});
  const transcribe=(member,n)=>{
    const body=new FormData();
    body.set('audio',new Blob([new Uint8Array(n)],{type:'audio/webm'}),'turn.webm');
    return f.request('transcribe',{headers:scope(member),body});
  };
  for(const member of [a,b]){
    for(let i=0;i<20;i++)assert.equal((await speak(member,5)).status,200);
    for(let i=0;i<6;i++)assert.equal((await speak(member,1000)).status,200);
    assert.equal((await speak(member,5)).status,429);
    for(let i=0;i<15;i++)assert.equal((await transcribe(member,14000)).status,200);
    for(let i=0;i<4;i++)assert.equal((await transcribe(member,65000)).status,200);
    assert.equal((await transcribe(member,14000)).status,429);
    await f.leave(member);
  }
  const next=await f.join(room);
  for(const result of [await speak(next,5),await transcribe(next,14000)]){
    assert.equal(result.status,429);
    assert.ok(Number(result.headers.get('Retry-After'))>0);
  }
  assert.equal(provider.mock.callCount(),90);
});
test('a short declared upload cannot pass a long payload; missing sizes are checked after authentication',async t=>{
  const f=await fixture(t,{ELEVENLABS_API_KEY:'test-fixture'}),guest=await f.join(await f.open());
  const provider=t.mock.method(globalThis,'fetch',async()=>new Response('unexpected'));
  const headers={...scope(guest),'content-length':'20'};
  assert.equal((await f.request('speech',{headers,body:{text:'a'.repeat(1000)}})).status,413);
  const upload=credentials=>worker.fetch(new Request(origin+'/api/transcribe',{
    method:'POST',headers:{origin,...credentials,'content-type':'multipart/form-data; boundary=test'},
    body:new Uint8Array(65536)
  }),f.env);
  assert.equal((await upload(headers)).status,413);
  assert.equal((await upload({...scope(guest),authorization:'Bearer '+crypto.randomUUID()})).status,403);
  assert.equal(provider.mock.callCount(),0);
});
