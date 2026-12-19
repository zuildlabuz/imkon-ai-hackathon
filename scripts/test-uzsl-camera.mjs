import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {JSDOM,VirtualConsole} from 'jsdom';
import assert from 'node:assert/strict';
import {cameraRegion,liveFraming,remapLandmarks} from '../src/uzsl-runtime.js';

function testCameraFraming() {
  const person=()=>{
    const poseLandmarks=Array.from({length:33},()=>({x:.5,y:.45,z:.03,visibility:.9}));
    poseLandmarks[11].x=.43;poseLandmarks[12].x=.57;
    return {poseLandmarks,faceLandmarks:[{x:.5,y:.32},{x:.5,y:.33}]};
  };
  const width=1280,height=720;
  const box=cameraRegion(person(),width,height);
  assert.ok(box.w<width*.65 && box.h<=height && box.y+box.h<=height);
  assert.equal(cameraRegion({},width,height),null);
  const close=person(); close.poseLandmarks[11].x=.26;
  assert.equal(cameraRegion(close,width,height),null);
  const joints={};
  for(const key of ['poseLandmarks','faceLandmarks','leftHandLandmarks','rightHandLandmarks']) {
    joints[key]=[{x:.2,y:.3,z:-.1,visibility:.9}];
  }
  remapLandmarks(joints,box,width,height);
  for(const [p] of Object.values(joints)){
    assert.equal(p.x,(box.x+.2*box.w)/width);
    assert.equal(p.y,(box.y+.3*box.h)/height);
    assert.ok(Math.abs(p.z+.1*box.w/width)<1e-7);
    assert.equal(p.visibility,.9);
  }

  const old=globalThis.document;
  try {
    let level=20;
    globalThis.document={createElement:()=>({getContext:()=>({
      canvas:{},drawImage(){},getImageData:()=>({data:[level,level,level,255]})
    })})};
    const frame={videoWidth:width,videoHeight:height};
    const camera=liveFraming();
    assert.equal(camera.prepare(frame,false).width,768);
    assert.equal(camera.complete(person()).cameraIssue,'dark');
    assert.equal(camera.region,null,'one noisy frame cannot change the crop');
    camera.prepare(frame,false);camera.complete(person());
    assert.deepEqual(camera.region,box);
    assert.equal(camera.prepare(frame,true).width,448);
    const exiting=person();exiting.leftHandLandmarks=[{x:.99,y:.4}];
    camera.complete(exiting);
    assert.equal(camera.region,null,'raise the field of view as a hand approaches the crop boundary');
    level=128;
    const search=liveFraming();
    search.prepare(frame,false);
    for(let i=0;i<4;i++)search.complete({});
    assert.ok(search.region,'search the centre after sustained loss');
    for(let i=0;i<3;i++)search.complete({});
    assert.equal(search.region,null,'return to a full-frame search');
    const distant=liveFraming();
    distant.prepare(frame,false);
    assert.equal(distant.complete(person()).cameraIssue,'far');
    assert.equal(distant.complete(close).cameraIssue,'focus');
  } finally {
    if (old) globalThis.document=old;
    else delete globalThis.document;
  }
}
testCameraFraming();
const mock=`export async function createUzslEngine(callback,signal,live){
  window.__liveCapture=live;
  window.__engines++;
  return {
    async track(frame,reduced,slow){window.__slow=slow;callback(window.__frame)},
    async predict(s,b,times){window.__predictions++;return window.__predict ? window.__predict(s,b,times) : window.__prediction},
    async close(){window.__closed++}
  };
}`;
const output=await build({stdin:{contents:`
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import Camera from './src/UzbekSignCamera.jsx';
  window.__root=createRoot(document.getElementById('root'));
  window.__show=(live,props={})=>window.__root.render(<Camera live={live} {...props}
    onPhrase={(text,voice,queue)=>window.__events.push({text,voice,queue})}/>);
  window.__show(false);
`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,format:'iife',platform:'browser',loader:{'.css':'empty'},jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'uzsl-engine-fixture',setup(b){b.onResolve({filter:/uzsl-runtime$/},()=>({path:'runtime',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:mock,loader:'js'}));}}],logLevel:'silent'});
const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));
const dom=new JSDOM('<div id="root"></div>',{url:'https://imkon.test',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});const w=dom.window;
w.__engines=0;w.__predictions=0;w.__closed=0;w.__events=[];w.__prediction={label:'kitob',text:'kitob',score:.96};
const point={x:.5,y:.6,z:0};w.__frame={faceLandmarks:Array.from({length:468},()=>point),leftHandLandmarks:Array.from({length:21},()=>point),rightHandLandmarks:Array.from({length:21},()=>point)};
let clock=0,permission=0,stopped=0,nextId=0;const callbacks=new Map();w.performance.now=()=>clock;
w.requestAnimationFrame=cb=>{callbacks.set(++nextId,cb);return nextId};w.cancelAnimationFrame=id=>callbacks.delete(id);
let request,automatic;
const mockTrack={
  addEventListener(){},stop(){stopped++},
  getCapabilities:()=>({focusMode:['continuous','single-shot'],exposureMode:['manual']}),
  applyConstraints:async constraints=>{automatic=constraints;}
};
w.navigator.mediaDevices={getUserMedia:async constraints=>{
  permission++;request=constraints;
  return {getTracks:()=>[mockTrack],getVideoTracks:()=>[mockTrack]};
}};
w.HTMLMediaElement.prototype.play=async()=>{};Object.defineProperty(w.HTMLMediaElement.prototype,'readyState',{get:()=>4});Object.defineProperty(w.HTMLMediaElement.prototype,'currentTime',{get:()=>clock/1000});w.HTMLCanvasElement.prototype.getContext=()=>null;
const wait=()=>new Promise(r=>setTimeout(r,10));w.eval(output.outputFiles[0].text);await wait();await wait();
async function frames(count,visible=true,interval=80){
 for(let i=0;i<count;i++){
  clock+=interval;
  if(visible!=='hold')w.__frame.leftHandLandmarks=visible?Array.from({length:21},(_,j)=>({x:.4+.1*Math.sin(clock/320)+j*.002,y:.6})):null;
  w.__frame.rightHandLandmarks=null;
  const scheduled=[...callbacks.values()];callbacks.clear();for(const cb of scheduled)cb(clock);await wait();
 }
}
const clickText=async(text)=>{const el=[...w.document.querySelectorAll('button')].find(e=>e.textContent.trim()===text);assert.ok(el,text);el.click();await wait();};
const setHidden=async hidden=>{
  Object.defineProperty(w.document,'hidden',{configurable:true,value:hidden});
  w.document.dispatchEvent(new w.Event('visibilitychange'));
  await wait();
};
const gesture=async()=>{await frames(14);await frames(7,false);};
const lastEvent=()=>JSON.parse(JSON.stringify(w.__events.at(-1)));
const samples=[];
const onSample=word=>samples.push(word);
const dictionary=JSON.parse(await readFile('public/vision/sign-motion/index.json','utf8'));
w.fetch=async url=>{
  assert.equal(url,'/vision/sign-motion/index.json');
  return {ok:true,json:async()=>dictionary};
};
w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
w.HTMLDialogElement.prototype.close=function(){this.open=false};
const search=async value=>{
  const input=w.document.querySelector('#uzsl-sample');
  Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(input,value);
  input.dispatchEvent(new w.Event('input',{bubbles:true}));await wait();
};
w.__show(false,{onSample});await wait();
await clickText('Ishora namunalari');await wait();
assert.match(w.document.querySelector('.sign-samples [role=status]').textContent,/1\d{3} ta namuna/);
await search('бундайишорайўқ');
assert.equal(w.document.querySelector('.sign-preview'),null);
for(const query of ['КЎПРИК','koʻprik',"ko'prik","koprik"]){
  await search(query);
  assert.match(w.document.querySelector('.sign-preview').textContent,/ko‘prik/i);
}
await search('РАҲМАТ');
w.document.querySelector('.sign-preview').click();await wait();
assert.deepEqual(samples,['rahmat']);
assert.equal(w.__events.length,0);
await clickText('Ishora namunalari');
assert.equal(permission,0);await clickText('Kamerani yoqish');assert.equal(permission,1);assert.equal(w.__engines,1);
assert.equal(w.__liveCapture,true);
assert.equal(request.video.width.ideal,640);
assert.equal(request.video.height.ideal,480);
assert.equal(request.audio,false);
assert.equal(automatic.advanced[0].focusMode,'continuous');
assert.equal(automatic.advanced[0].exposureMode,undefined);
w.__frame.cameraIssue='dark';
await frames(25,false);
assert.match(w.document.querySelector('.camera-model-status').textContent,/yorug‘lik/);
w.__frame.cameraIssue='far';
await frames(3,false);
assert.match(w.document.querySelector('.camera-model-status').textContent,/yaqinroq/);
delete w.__frame.cameraIssue;
await frames(20,false);
assert.match(w.document.querySelector('.camera-model-status').textContent,/balandligiga/);
await frames(34);
assert.equal(w.__predictions,1);assert.equal(w.__events.length,0);
assert.match(w.document.querySelector('.uzsl-candidate').textContent,/kitob/);
await frames(7,false);await frames(34);
assert.equal(w.__predictions,1,'a pending word must remain available for review');
await clickText('Gapga qo‘shish');assert.equal(w.document.querySelector('#sign-phrase').value,'kitob');
assert.equal(w.__events.length,0);
w.__prediction={label:'ochish',text:'ochish',score:.99};
await frames(7,false);await frames(14);await frames(7,false);await clickText('Gapga qo‘shish');
assert.equal(w.document.querySelector('#sign-phrase').value,'kitob ochish');
await clickText('Gapni ovozda aytish');
assert.deepEqual(JSON.parse(JSON.stringify(w.__events)),[{text:'kitob ochish',voice:true,queue:true}]);
await frames(13);await frames(7,false);await clickText('Qayta ko‘rsatish');
assert.equal(w.__events.length,1);
await frames(13);await frames(7,false);await clickText('So‘zni aytish');
assert.deepEqual(lastEvent(),{text:'ochish',voice:true,queue:true});
w.document.querySelector('[aria-label="Kamerani o‘chirish"]').click();await wait();assert.equal(callbacks.size,0);assert.ok(stopped);assert.equal(w.__closed,1);
assert.equal(w.document.querySelector('.uzsl-candidate'),null);assert.deepEqual(errors,[]);
w.__show(true);await wait();await wait();
w.__prediction={label:'kitob',text:'kitob',score:.99,agreed:true};
assert.equal(w.document.querySelector('[role=switch]').getAttribute('aria-checked'),'false');
await gesture();
assert.equal(w.__events.length,2,'a new conversation starts with manual review even for a strong score');
await clickText('Qayta ko‘rsatish');
w.__prediction={label:'bir',text:'bir',reviewOnly:true,choices:['bir','ikki','uch']};
await gesture();
assert.equal(w.document.querySelectorAll('.sign-choices button').length,3);
await clickText('ikki');
assert.equal(w.__events.length,2,'choosing an option must not publish it');
await clickText('Gapga qo‘shish');
const input=w.document.querySelector('#sign-phrase');
assert.equal(input.value,'ikki');
assert.ok(w.document.querySelector('[role=switch]').disabled);
Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype,'value').set.call(input,'');
input.dispatchEvent(new w.Event('input',{bubbles:true}));await wait();
await clickText('Avtomatik ovoz');
w.__prediction={label:'kitob',text:'kitob',score:.99,agreed:true};
await frames(31);await frames(14,false);
assert.equal(w.__events.length,3,'a corroborated gesture goes to speech once');
assert.deepEqual(JSON.parse(JSON.stringify(w.__events[2])),{text:'kitob',voice:true,queue:true});
await frames(7,false);
w.__prediction={label:'ochish',text:'ochish',score:.88};
await frames(14);await frames(7,false);
assert.equal(w.__events.length,3,'an uncertain word waits for the signer');
assert.match(w.document.querySelector('.uzsl-candidate').textContent,/ochish/);
await setHidden(true);await setHidden(false);
assert.match(w.document.querySelector('.uzsl-candidate').textContent,/ochish/,'tab change keeps a held review');
w.document.querySelector('[aria-label="Kamerani o‘chirish"]').click();await wait();
assert.equal(callbacks.size,0);
await clickText('Gapga qo‘shish');
await clickText('Kamerani yoqish');
w.__prediction=null;
await gesture();
assert.match(w.document.querySelector('.camera-model-status').textContent,/tanilmadi/);
assert.equal(w.document.querySelector('#sign-phrase').value,'ochish','a rejected sign keeps the draft');
w.__prediction={label:'kitob',text:'kitob',score:.99,agreed:true};
await gesture();
assert.equal(w.__events.length,3,'a high-confidence word must not speak over a partial phrase');
await clickText('Gapga qo‘shish');
w.__show(true,{speaking:true});await wait();
await clickText('Gapni navbatga qo‘shish');
assert.deepEqual(lastEvent(),{text:'ochish kitob',voice:true,queue:true});
assert.equal(w.document.querySelector('#sign-phrase').value,'');

let count=0;
let primaryStart;
w.__predict=(s,b,times)=>{
  primaryStart??=times[0];
  if(times[0]!==primaryStart){count++;throw Error('verification interrupted');}
  return w.__prediction;
};
await gesture();
assert.ok(count>=1,'centre verification was attempted');
assert.equal(w.__events.length,4,'failed verification never publishes automatically');
assert.ok(!w.document.querySelector('.camera-error'));
await clickText('Ovoz navbatiga qo‘shish');
assert.deepEqual(lastEvent(),{text:'kitob',voice:true,queue:true});
assert.equal(w.__events.length,5);

// If the tab goes into the background during verification, switch to review.
let resolveCheck;
count=0;
primaryStart=undefined;
w.__predict=(s,b,times)=>{
  primaryStart??=times[0];
  return times[0]===primaryStart?w.__prediction:new Promise(resolve=>{resolveCheck=resolve;});
};
await gesture();
await setHidden(true);resolveCheck(w.__prediction);await wait();await setHidden(false);
assert.equal(w.__events.length,5);
assert.ok(!w.document.querySelector('.uzsl-candidate'),'obsolete predictions never become a new review');
w.__predict=null;
w.__show(true,{compact:true,onSample});await wait();
w.__prediction=null;await gesture();
await clickText('Namuna');
const predictionsBeforeGuide=w.__predictions;
await gesture();
assert.equal(w.__predictions,predictionsBeforeGuide,'sample guide must not classify or send gestures');
await search('китоб');
w.document.querySelector('.sign-preview').click();await wait();
assert.deepEqual(samples,['rahmat','kitob']);
assert.equal(w.__events.length,5);
await gesture();await clickText('Namuna');
await setHidden(true);await setHidden(false);
assert.ok(w.document.querySelector('.sample-dialog[open]'),'guide remains open across camera status updates');
w.__show(true,{compact:true});await wait();
assert.equal(w.document.querySelector('.sample-dialog'),null,'peer playback closes the local guide');
w.__prediction={label:'ochish',text:'ochish',score:.88};
await gesture();
assert.match(w.document.querySelector('.self-confirm b').textContent,/ochish/);
w.__show(false,{compact:true,disabled:true});await wait();
assert.equal(w.document.querySelector('.self-accept').disabled,true);
w.__show(false,{compact:true});await wait();
await clickText('Ovozda yuborish');
assert.deepEqual(lastEvent(),{text:'ochish',voice:true,queue:true});
assert.equal(w.__events.length,6);
w.__show(true,{compact:true,voiceStatus:'Ovozda aytilmoqda…'});await wait();await wait();
assert.match(w.document.querySelector('.self-feedback').textContent,/Ovozda aytilmoqda/);
await frames(33);
assert.match(w.document.querySelector('.self-confirm b').textContent,/ochish/);
w.document.querySelector('[aria-label="Ishorani qayta ko‘rsatish"]').click();await wait();
w.__prediction={label:'kitob',text:'kitob',score:.92};
await frames(33);
assert.match(w.document.querySelector('.self-confirm b').textContent,/kitob/,'retry captures a fresh sign without requiring hands to disappear');
assert.equal(w.__events.length,6,'rejected and unconfirmed predictions stay silent');
assert.equal(w.__slow,false);
await frames(5,false,350);
assert.equal(w.__slow,true,'slow cameras request lighter pose tracking');
for(const compact of [true,false]) {
  w.__show(true,{compact});await wait();await wait();
  const before=w.__events.length;
  w.__prediction={label:'metro',text:'metro',score:.86};
  await frames(8,false); await gesture();
  const candidate=()=>w.document.querySelector(compact?'.self-confirm b':'.uzsl-candidate strong');
  assert.match(candidate().textContent,/metro/);
  await frames(6,false);
  assert.ok(candidate(),'review remains available while deciding');
  w.__prediction={label:'kitob',text:'kitob',score:.99,agreed:true};
  await gesture();
  assert.ok(!candidate(),'new sign supersedes the unconfirmed guess');
  assert.equal(w.__events.length,before+1,'confirmed words do not wait for another wall timer');
  assert.deepEqual(lastEvent(),{text:'kitob',voice:true,queue:true});
  await frames(7,false);
  assert.equal(w.__events.length,before+1,'a held sign is delivered only once');
  await gesture();
  w.__prediction={label:'ochish',text:'ochish',score:.99,agreed:true};
  await gesture();
  assert.equal(w.__events.length,before+3,'a new movement may intentionally repeat a word');
  assert.deepEqual(Array.from(w.__events.slice(-3),e=>e.text),['kitob','kitob','ochish']);
  await frames(8,false);
  await gesture();await setHidden(true);await setHidden(false);await frames(20,false);
  assert.equal(w.__events.length,before+4,'no stale output after tab switch');
  await gesture();w.__prediction=null;await gesture();await frames(20,false);
  assert.equal(w.__events.length,before+5,'an unknown sign cannot revoke a confirmed word');
}
const cameraActivity=[],beforeManual=w.__events.length;
w.__show(false,{autoVoice:true,onCameraActiveChange:active=>cameraActivity.push(active)});
await wait();await wait();
await clickText('Kamerani yoqish');await wait();
assert.equal(cameraActivity.at(-1),true,'manual camera also pauses the idle avatar');
assert.equal(request.audio,false);
w.__prediction={label:'kitob',text:'kitob',score:.99,agreed:true};
await frames(14);await frames(22,'hold');
assert.equal(w.__events.length,beforeManual+1,'a visible pause triggers speech once without a microphone');
assert.deepEqual(lastEvent(),{text:'kitob',voice:true,queue:true});
w.document.querySelector('[aria-label="Kamerani o‘chirish"]').click();await wait();await wait();
assert.equal(cameraActivity.at(-1),false,'turning off the camera releases the idle avatar');
assert.equal(w.__closed,w.__engines);assert.equal(callbacks.size,0);assert.deepEqual(errors,[]);
// Session examples have two deliberately separated captures. Neither
// training, a custom match, nor selecting it should publish to the room.
w.__show(true,{compact:true});await wait();await wait();
w.__frame.poseLandmarks=Array.from({length:33},(_,i)=>({x:i===11?.3:.7,y:.4,z:0,visibility:.98}));
const entering=w.__events.length;
await clickText('Ishora qo‘shish');
const word=w.document.querySelector('.sign-learn input');
Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(word,'Bulut');
word.dispatchEvent(new w.Event('input',{bubbles:true}));await wait();
async function example() {
  // Deterministic hand path with camera time still increasing.
  for(let i=0;i<14;i++) {
    w.__frame.leftHandLandmarks=Array.from({length:21},(_,j)=>({x:.4+i*.014+j*.002,y:.6,z:0}));
    await frames(1,'hold');
  }
  await frames(7,false);
}
await clickText('Birinchi namunani olish');await example();
await clickText('Ikkinchi namunani olish');await example();
assert.match(w.document.querySelector('.sign-learn').textContent,/qo‘shildi/);
await clickText('Davom etish');await example();
assert.match(w.document.querySelector('.self-confirm').textContent,/Bulut/);
assert.equal(w.__events.length,entering);
w.document.querySelector('[aria-label="Gapga qo‘shish"]').click();await wait();
assert.equal(w.document.querySelector('.room-phrase input').value,'Bulut');
await clickText('Gapni yuborish');
assert.deepEqual(lastEvent(),{text:'Bulut',voice:true,queue:true});
w.__show(false,{compact:true});await wait();
w.__show(true,{compact:true});await wait();await wait();
assert.doesNotMatch(w.document.querySelector('.sign-options').textContent,/\(1\)/,'camera-off clears personal examples');
w.__root.unmount();dom.window.close();console.log('PASS: Uzbek camera, speech queue, manual review, safe automatic speech, interrupted verification, compact room and cleanup.');
