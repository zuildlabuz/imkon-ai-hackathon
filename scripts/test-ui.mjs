import {build} from 'esbuild';
import {JSDOM,VirtualConsole} from 'jsdom';
import assert from 'node:assert/strict';
const result=await build({entryPoints:['src/main.jsx'],bundle:true,write:false,format:'iife',platform:'browser',loader:{'.css':'empty'},define:{'import.meta.env':'{"VITE_STT_PROVIDER":"elevenlabs"}','process.env.NODE_ENV':'"production"'},jsx:'automatic',logLevel:'silent'});
const errors=[],requests=[],utterances=[];let signedIn=false,cameraRequests=0;const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('HTMLCanvasElement'))errors.push(e.message)});
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://imkon.test/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});const w=dom.window;
w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};w.HTMLCanvasElement.prototype.getContext=()=>null;w.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){}});
w.navigator.mediaDevices={getUserMedia:async()=>{cameraRequests++;throw Object.assign(new Error('denied'),{name:'NotAllowedError'});}};
w.fetch=async(path,options={})=>{requests.push(path);if(path==='/api/session')return Response.json(signedIn?{user:{id:'zuild-test',name:'FixtureUser'}}:{error:'login required'},{status:signedIn?200:401});if(path==='/api/login'){const {username,password}=JSON.parse(options.body);if(username==='FixtureUser'&&password==='FixtureUser'){signedIn=true;return Response.json({user:{id:'zuild-test',name:'FixtureUser'},elevenlabs:true});}return Response.json({error:'Login yoki parol noto‘g‘ri.'},{status:401});}if(path==='/api/logout'){signedIn=false;return Response.json({ok:true});}if(path==='/api/speech')utterances.push(JSON.parse(options.body).text);if(path==='/api/speech')return new Response(new Uint8Array([73,68,51]),{headers:{'Content-Type':'audio/mpeg'}});throw Error('Unexpected request '+path);};
w.URL.createObjectURL=()=> 'blob:voice';w.URL.revokeObjectURL=()=>{};w.Audio=class{async play(){w.__audio=this;}pause(){}};
w.addEventListener('error',e=>errors.push(e.message));w.eval(result.outputFiles[0].text);
const wait=(ms=40)=>new Promise(r=>setTimeout(r,ms));await wait(150);
const all=s=>[...w.document.querySelectorAll(s)],byText=(text,selector='button')=>all(selector).find(b=>b.textContent.includes(text));const click=async el=>{assert.ok(el,'Element exists');el.click();await wait();};
async function rendered(selector) {
  for (let attempt=0;attempt<100;attempt++) {
    const node=w.document.querySelector(selector);
    if(node)return node;
    await wait(25);
  }
  assert.fail('Timed out waiting for '+selector);
}
function input(el,value){const proto=el.tagName==='INPUT'?w.HTMLInputElement.prototype:w.HTMLTextAreaElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new w.Event('input',{bubbles:true}));el.dispatchEvent(new w.Event('change',{bubbles:true}));}
assert.equal(cameraRequests,0,'No camera before authentication');assert.doesNotMatch(w.document.body.textContent,/DEMO|Demo|demoni/i);
await click(byText('Kundalik suhbatda'));assert.match(w.document.querySelector('[role="tabpanel"]').textContent,/Oddiy suhbat/);
await click(byText('Suhbatni boshlash'));assert.ok(w.document.querySelector('#username'));assert.equal(w.document.querySelector('.workspace'),null,'No guest account bypass');
input(w.document.querySelector('#username'),'FixtureUser');input(w.document.querySelector('#password'),'wrong');await wait();
await click(w.document.querySelector('[aria-label="Parolni ko‘rsatish"]'));assert.equal(w.document.querySelector('#password').type,'text');
w.document.querySelector('.login-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait();assert.match(w.document.querySelector('[role="alert"]').textContent,/noto‘g‘ri/);assert.equal(cameraRequests,0);
input(w.document.querySelector('#password'),'FixtureUser');await wait();w.document.querySelector('.login-form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait(150);
assert.ok(w.document.querySelector('.room-lobby'));
assert.equal(cameraRequests,0,'Lobby must not capture media');
await click(byText('Kod bilan kirish'));
assert.ok(w.document.querySelector('#room-code'));
input(w.document.querySelector('#room-code'),'abcde-fgh23');
await wait();
await click(byText('Kod bilan kirish'));
assert.equal(w.document.querySelector('#room-code').value,'ABCDE-FGH23','reselecting join preserves the code');
const baseFetch=w.fetch;
const self={id:'self',name:'Sinov',mode:'sign'}, room={code:'ABCDEFGH23',token:'test-only',capacity:2,self,members:[self],messages:[]};
w.TextDecoder=TextDecoder;
w.fetch=async(path,options)=>{
  if(path==='/api/rooms/join')return Response.json(room);
  if(path==='/api/rooms/'+room.code+'/events')return new Response(new ReadableStream({start(s){
    s.enqueue(new TextEncoder().encode(JSON.stringify({type:'snapshot',members:[self],messages:[]})+'\n'));
  }}));
  if(path==='/api/rooms/'+room.code+'/action')return new Response(null,{status:204});
  return baseFetch(path,options);
};
input(w.document.querySelector('#participant-name'),self.name);
await click(w.document.querySelector('input[name="mode"][value="sign"]'));
await click(byText('Xonaga kirish'));
assert.equal(cameraRequests,0,'joining a signing room must not start capture');
await click(await rendered('.device-button:enabled'));
await rendered('.self-feedback [role=alert]');
assert.match(w.document.querySelector('.self-feedback').textContent,/ruxsat berilmadi/);
assert.equal(w.document.querySelector('.device-button').getAttribute('aria-pressed'),'false');
await click(await rendered('.self-start:enabled'));
await rendered('.self-feedback [role=alert]');
await click(await rendered('.device-button:enabled'));
await rendered('.self-feedback [role=alert]');
assert.equal(cameraRequests,3,'both compact retry controls make a new permission request');
w.dispatchEvent(new w.Event('pagehide'));
w.dispatchEvent(Object.assign(new w.Event('pageshow'),{persisted:true}));
await wait();
assert.equal(w.document.querySelector('#room-code').value,'ABCDE-FGH23','returning from the page cache keeps the invite');
assert.equal(w.location.search,'?room='+room.code);
w.fetch=baseFetch;
await click(byText('Yangi xona'));
await click(byText('Bir qurilmada suhbat'));
assert.ok(w.document.querySelector('.workspace'));assert.equal(cameraRequests,3,'Workspace opens before requesting camera permission');await click(byText('Kamerani yoqish'));assert.equal(cameraRequests,4,'Camera requested when the user starts it');assert.match(w.document.querySelector('.camera-error').textContent,/ruxsat berilmadi/);assert.match(w.document.querySelector('.voice-badge').textContent,/Davronbek.*Eleven v4/);
const text=w.document.querySelector('#message-input');input(text,'Salom, Imkon!');await wait();await click(w.document.querySelector('[aria-label="Xabarni yuborish"]'));assert.match(w.document.querySelector('[role="log"]').textContent,/Salom, Imkon!/);assert.equal(text.value,'');
await click(w.document.querySelector('[aria-label="Xabarni ovozda o‘qish"]'));assert.ok(requests.includes('/api/speech'));
assert.equal(w.document.querySelector('[aria-label="Xabarni ovozda o‘qish"]').disabled,true,'busy through playback');
w.__audio.onended();await wait();
input(text,'Oddiy xabar qoralamasi');await wait();
const phrase=w.document.querySelector('#sign-phrase');input(phrase,'Iltimos, kitobni oching.');await wait();
await click(byText('Gapni ovozda aytish'));
assert.equal(utterances.at(-1),'Iltimos, kitobni oching.');
assert.match(w.document.querySelector('[role="log"]').textContent,/Imo-ishora.*Iltimos, kitobni oching/);
assert.equal(text.value,'Oddiy xabar qoralamasi');
const firstCount=utterances.length;
for(const next of ['Metro','Ochish']){
  input(phrase,next);await wait();
  await click(byText('Gapni navbatga qo‘shish'));
}
assert.equal(utterances.length,firstCount,'no concurrent synthesis while the first word plays');
w.__audio.onended();await wait();
assert.deepEqual(utterances.slice(firstCount),['Metro']);
w.__audio.onended();await wait();
assert.deepEqual(utterances.slice(firstCount),['Metro','Ochish']);
w.__audio.onended();await wait();
input(phrase,'Faqat matn');await wait();const n=utterances.length;await click(byText('Matnni yuborish'));
assert.equal(utterances.length,n);assert.match(w.document.querySelector('[role="log"]').textContent,/Faqat matn/);

await click(byText('Iltimos, sekinroq gapiring.'));assert.match(w.document.querySelector('[role="log"]').textContent,/Iltimos/);
input(text,'<img src=x onerror=alert(1)>');await wait();text.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await wait();assert.equal(w.document.querySelector('[role="log"] img'),null);assert.match(w.document.querySelector('[role="log"]').textContent,/<img src=x/);
await click(w.document.querySelector('[aria-label="Sozlamalar"]'));await click(w.document.querySelectorAll('.setting-row input')[0]);assert.equal(w.document.documentElement.dataset.contrast,'true');await click(byText('Saqlash'));assert.equal(JSON.parse(w.localStorage.getItem('imkon-preferences')).contrast,true);
w.__audio.onended();await wait();

// A completed sign should wait for the shared microphone's current turn.
// A provider failure on that recording must leave the next turn available.
let tick,now=0,level=150,plays=0,captions=0;
const camera=w.navigator.mediaDevices.getUserMedia;
w.navigator.mediaDevices.getUserMedia=async options=>options.audio?{getTracks:()=>[]}:camera();
w.AudioContext=class{
  async resume(){}
  async close(){}
  createMediaStreamSource(){return {connect(){}};}
  createAnalyser(){return {getByteTimeDomainData:samples=>samples.fill(level)};}
};
w.MediaRecorder=class{
  start(){this.state='recording';}
  stop(){
    this.state='inactive';
    this.ondataavailable({data:new w.Blob([new Uint8Array(240)])});
    this.onstop();
  }
};
const interval=w.setInterval.bind(w);
w.setInterval=(fn,ms)=>ms===80?(tick=fn,0):interval(fn,ms);
w.performance.now=()=>now;
w.Audio.prototype.play=async function(){w.__audio=this;plays++;this.onplaying?.();};
w.fetch=async(path,options)=>path==='/api/transcribe'?
  Response.json({error:'Sinov '+(++captions)},{status:503}):baseFetch(path,options);
await click(w.document.querySelector('.meeting-start'));
assert.equal(tick,undefined,'starting the camera does not open a microphone');
await click(byText('Mikrofonni yoqish'));
function sample(at, loud=true){now=at;level=loud?150:128;tick();}
sample(0);sample(80);
input(phrase,'Rahmat');await wait();
await click(byText('Gapni ovozda aytish'));
assert.equal(utterances.at(-1),'Rahmat');
assert.equal(plays,0,'pending output must not overwrite the current speech');
sample(1000,false);await wait();
assert.equal(plays,1);
assert.match((await rendered('.toast')).textContent,/Sinov 1/);
w.__audio.onended();await wait();
sample(1100);sample(1180);sample(2100,false);await wait();
assert.equal(captions,2,'a failed caption must not stop the live microphone');
assert.equal(byText('Mikrofonni qayta yoqish'),undefined);
sample(2200);sample(2280);
input(phrase,'Bozor');await wait();
await click(byText('Gapni ovozda aytish'));
await click(w.document.querySelector('.meeting-start'));
assert.equal(plays,1,'stopping while the microphone is talking cannot release a queued sound');
await click(w.document.querySelector('[aria-label="Hisobdan chiqish"]'));assert.equal(w.document.querySelector('.workspace'),null);assert.equal(signedIn,false);assert.deepEqual(errors,[]);
console.log('PASS: no demo/guest bypass, login validation, password visibility, authenticated entry, camera permission after login, denied-camera fallback, Davronbek/v4 display, real TTS request, messages/Enter/phrases, HTML escaping, settings, logout.');w.close();
