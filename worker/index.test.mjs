import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from './index.js';
import {gestureLabels,createGestureGate} from '../src/gestures.js';
const origin='https://imkon.test';
const env={ACCOUNT_USERNAME:'Tester',ACCOUNT_PASSWORD_SHA256:createHash('sha256').update('valid-test-password').digest('hex'),SESSION_SECRET:'unit-test-secret-that-is-not-a-live-credential',ELEVENLABS_API_KEY:'unit-test-key',ELEVENLABS_MODEL_ID:'eleven_v4',ELEVENLABS_VOICE_ID:'agoC45V78njTIxYzwmSb',ASSETS:{fetch:async()=>new Response('static asset')}};
const req=(path,{body,method=body?'POST':'GET',cookie,actor='test-owner',headers={}}={})=>new Request(origin+path,{method,headers:{origin,'oai-authenticated-user-id':actor,...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{}),...(cookie?{cookie}:{}),...headers},body:body?(body instanceof FormData?body:JSON.stringify(body)):undefined});
async function auth(actor='test-owner'){const response=await worker.fetch(req('/api/login',{body:{username:'Tester',password:'valid-test-password'},actor}),env);assert.equal(response.status,200);return response.headers.get('set-cookie').split(';')[0];}
test('no anonymous API access; static assets still served',async()=>{assert.equal((await worker.fetch(req('/api/session'),env)).status,401);assert.equal((await worker.fetch(req('/api/speech',{body:{text:'Salom'}}),env)).status,401);assert.equal(await(await worker.fetch(req('/'),env)).text(),'static asset');});
test('server validates credentials, signs secure cookies, rejects forged and other-actor sessions',async()=>{const denied=await worker.fetch(req('/api/login',{body:{username:'Tester',password:'wrong'}}),env);assert.equal(denied.status,401);const cookie=await auth();const session=await worker.fetch(req('/api/session',{cookie}),env);assert.equal((await session.json()).user.name,'Tester');assert.equal((await worker.fetch(req('/api/session',{cookie:cookie+'tampered'}),env)).status,401);assert.equal((await worker.fetch(req('/api/session',{cookie,actor:'someone-else'}),env)).status,401);const login=await worker.fetch(req('/api/login',{body:{username:'Tester',password:'valid-test-password'},actor:'cookie-check'}),env);assert.match(login.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);assert.doesNotMatch(await login.text(),/unit-test-key|valid-test-password/);});
test('cross-site posts are rejected; logout expires the cookie',async()=>{assert.equal((await worker.fetch(req('/api/login',{body:{username:'Tester',password:'valid-test-password'},headers:{origin:'https://evil.test'}}),env)).status,403);const response=await worker.fetch(req('/api/logout',{method:'POST'}),env);assert.match(response.headers.get('set-cookie'),/Max-Age=0/);});
test('login is rate limited',async()=>{for(let i=0;i<8;i++)assert.equal((await worker.fetch(req('/api/login',{body:{username:'x',password:'y'},actor:'rate-test'}),env)).status,401);assert.equal((await worker.fetch(req('/api/login',{body:{username:'x',password:'y'},actor:'rate-test'}),env)).status,429);});
test('TTS uses Davronbek, v4 and Uzbek; provider secrets stay server-side',async t=>{const cookie=await auth('tts');t.mock.method(globalThis,'fetch',async(url,options)=>{assert.match(url,/agoC45V78njTIxYzwmSb/);const body=JSON.parse(options.body);assert.equal(body.model_id,'eleven_v4');assert.equal(body.language_code,'uz');assert.equal(body.text,'Salom');assert.equal(options.headers['xi-api-key'],'unit-test-key');return new Response(new Uint8Array([73,68,51]),{headers:{'Content-Type':'audio/mpeg'}});});const r=await worker.fetch(req('/api/speech',{body:{text:'Salom'},cookie,actor:'tts'}),env);assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/audio/);assert.equal((await r.arrayBuffer()).byteLength,3);assert.equal((await worker.fetch(req('/api/speech',{body:{text:'a'.repeat(1001)},cookie,actor:'tts'}),env)).status,400);});
test('TTS forwards raw MP3 chunks before completion and disconnect cancels the provider', async t=>{
 const actor='tts-live',cookie=await auth(actor);
 let closed=false;
 const provider=t.mock.method(globalThis,'fetch',async url=>{
  assert.match(url,/\/text-to-speech\/agoC45V78njTIxYzwmSb\/stream\?output_format=mp3_44100_128$/);
  return new Response(new ReadableStream({
   start(writer){writer.enqueue(Uint8Array.of(73,68,51));},
   cancel(){closed=true;}
  }),{headers:{'content-type':'audio/mpeg'}});
 });
 const response=await worker.fetch(req('/api/speech',{actor,cookie,body:{text:'Metro'}}),env);
 assert.equal(response.status,200);
 assert.match(response.headers.get('cache-control'),/no-store/);
 const reader=response.body.getReader();
 assert.deepEqual((await reader.read()).value,Uint8Array.of(73,68,51));
 await reader.cancel();
 assert.equal(closed,true);
 assert.equal(provider.mock.callCount(),1);
});
test('STT validates audio, requests Uzbek and returns only transcript',async t=>{const cookie=await auth('stt');t.mock.method(globalThis,'fetch',async(url,options)=>{assert.match(url,/speech-to-text$/);assert.equal(options.body.get('language_code'),'uzb');return Response.json({text:'Assalomu alaykum',words:[],private_debug:'not returned'});});const form=new FormData();form.append('audio',new Blob([new Uint8Array(300)],{type:'audio/webm'}),'clip.webm');const r=await worker.fetch(req('/api/transcribe',{body:form,cookie,actor:'stt'}),env);assert.deepEqual(await r.json(),{text:'Assalomu alaykum'});});
test('gesture labels and stability gate suppress uncertain and repeated speech',()=>{assert.equal(Object.keys(gestureLabels).length,8);const gate=createGestureGate();assert.equal(gate('Open_Palm',.95,100),null);assert.equal(gate('Open_Palm',.95,1300),'Ochiq kaft.');assert.equal(gate('Open_Palm',.95,20000),null);assert.equal(gate('None',.9,21000),null);assert.equal(gate('None',.9,24000),null);assert.equal(gate('Closed_Fist',.6,25000),null);assert.equal(gate('Closed_Fist',.95,26000),null);assert.equal(gate('Closed_Fist',.95,27200),'Musht.');});

test('only the local speech window offers a retry time without making another provider call',async t=>{
 let now=Date.now()+61_000;
 t.mock.method(Date,'now',()=>now);
 const actor='speech-window', cookie=await auth(actor), form=new FormData();
 form.append('audio',new Blob([new Uint8Array(240)],{type:'audio/webm'}),'turn.webm');
 const provider=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:429}));
 const attempt=()=>worker.fetch(req('/api/transcribe',{body:form,cookie,actor}),env);
 const initial=await attempt();
 assert.equal(initial.status,429);
 assert.equal(initial.headers.has('Retry-After'),false);
 let result=initial;
 for(let i=0;i<30 && !result.headers.has('Retry-After');i++)result=await attempt();
 assert.equal(result.status,429);
 const remaining=Number(result.headers.get('Retry-After'));
 assert.ok(remaining>=1 && remaining<=60);
 const previousCalls=provider.mock.callCount();
 assert.equal(previousCalls,30);
 await attempt();
 assert.equal(provider.mock.callCount(),previousCalls);
});

test('shared Wi-Fi login counts failed attempts independently of successful sign-ins',async()=>{
 const actor='shared-wifi';
 const wrong=()=>worker.fetch(req('/api/login',{body:{username:'Tester',password:'incorrect'},actor}),env);
 for(let i=0;i<7;i++)assert.equal((await wrong()).status,401);
 for(let i=0;i<12;i++)await auth(actor);
 assert.equal((await wrong()).status,401);
 const blocked=await wrong();
 assert.equal(blocked.status,429);
 assert.ok(Number(blocked.headers.get('Retry-After'))>0);
});
test('successful sign-ins still have a burst limit',async()=>{
 const actor='burst-limited';
 for(let i=0;i<30;i++)await auth(actor);
 const result=await worker.fetch(req('/api/login',{body:{username:'Tester',password:'valid-test-password'},actor}),env);
 assert.equal(result.status,429);
 assert.ok(Number(result.headers.get('Retry-After'))<=60);
});

test('solo short turns keep independent, bounded TTS and STT budgets and reset on the minute',async t=>{
 let now=Date.now()+180_000;
 t.mock.method(Date,'now',()=>now);
 const actor='short-turns',cookie=await auth(actor);
 const provider=t.mock.method(globalThis,'fetch',async url=>url.includes('speech-to-text')
   ?Response.json({text:'Salom'}):new Response('audio'));
 const text=(n=5)=>worker.fetch(req('/api/speech',{body:{text:'a'.repeat(n)},cookie,actor,
   headers:{'content-length':String(n+11)}}),env);
 const audio=size=>{
  const form=new FormData();
  form.append('audio',new Blob([new Uint8Array(size)],{type:'audio/webm'}),'clip.webm');
  return worker.fetch(req('/api/transcribe',{body:form,cookie,actor}),env);
 };
 for(let i=0;i<40;i++)assert.equal((await text()).status,200);
 for(let i=0;i<30;i++)assert.equal((await audio(18000)).status,200);
 now+=17_500;
 for(const blocked of [await text(),await audio(18000)]){
  assert.equal(blocked.status,429);
  assert.equal(blocked.headers.get('Retry-After'),'43');
 }
 assert.equal(provider.mock.callCount(),70);
 now+=42_500;
 for(let i=0;i<12;i++)assert.equal((await text(1000)).status,200);
 for(let i=0;i<8;i++)assert.equal((await audio(40000)).status,200);
 for(const blocked of [await text(),await audio(18000)])assert.equal(blocked.status,429);
 assert.equal(provider.mock.callCount(),90);
});
