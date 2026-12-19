import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {makeLexicon,planSigns} from './sign-playback.js';
import {chooseSign,bodyPoints,wideInput} from './uzsl-wide.js';
import {videoWindows} from './sign-video.js';

test('the complete playback dictionary and its demonstration files can be read locally',async()=>{
  const base=new URL('../public/vision/sign-motion/',import.meta.url);
  const data=JSON.parse(await readFile(new URL('index.json',base)));
  assert.equal(Object.keys(data).length,1456);
  const sizes=new Map();
  for(const [part,start,count,duration] of Object.values(data)){
    if(!sizes.has(part))sizes.set(part,(await stat(new URL(part+'.bin',base))).size);
    assert.ok((start+count*65*3)*2<=sizes.get(part));assert.ok(count>1 && duration>0);
  }
  const lex=makeLexicon(data);
  for(const entry of lex.words.values())if(entry.video)assert.ok((await stat(new URL('../public'+decodeURIComponent(entry.video),import.meta.url))).size>500);
  const terms=planSigns('Assalomu alaykum, BAHOR! YangiBank',lex);
  assert.deepEqual(terms.slice(0,2).map(x=>x.kind),['word','word']);
  assert.deepEqual(terms.slice(2).map(x=>[x.kind,x.text]),[['text','YangiBank']]);
  assert.deepEqual(planSigns('e’zoz',lex).filter(e=>e.kind==='text').map(e=>e.text),["e’zoz"]);
  assert.equal(planSigns('Dildan suhbat.',lex).length,1);
});
test('broad model preprocessing follows shoulder centering and interpolation across missing points',()=>{
  const pose=Array.from({length:33},()=>({x:.5,y:.5,z:0,visibility:.9}));
  pose[11]={x:.4,y:.5,z:0,visibility:1};pose[12]={x:.6,y:.5,z:0,visibility:1};
  const first=bodyPoints({poseLandmarks:pose,leftHandLandmarks:[{x:.4,y:.5,z:0}]});
  const missing=bodyPoints({poseLandmarks:pose});
  const last=bodyPoints({poseLandmarks:pose,leftHandLandmarks:[{x:.6,y:.5,z:0}]});
  const model=wideInput([first,missing,last]);
  assert.equal(model.length,60*600);assert.ok(model.every(Number.isFinite));
  assert.ok(Math.abs(model[132]+.5)<1e-5 && Math.abs(model[59*600+132]-.5)<1e-5);
  assert.ok(Math.abs(model[600+432]-3/59)<1e-5);assert.equal(model[195],0);
});
test('confidence from a single model cannot authorize automatic speech',()=>{
  const a={text:'o‘simlik yog‘i',score:.98},b={text:"O'simlik yog'i",score:.99};
  assert.equal(chooseSign(a,null).agreed,undefined);assert.equal(chooseSign(a,b).agreed,true);
  assert.equal(chooseSign(a,{text:'qor',score:.99}),null);
  assert.equal(chooseSign(a,{text:'qor',score:.86}).agreed,undefined);
});
function frame(t) {
  const face=Array.from({length:468},()=>({x:.5,y:.4,z:0}));
  face[33].x=.42;face[263].x=.58;
  return {faceLandmarks:face,leftHandLandmarks:Array.from({length:21},(_,i)=>({x:.4+.09*Math.sin(t/230),y:.65+i*.003,z:0}))};
}
test('the long-video window follows the full timeline, merges repeated detections and ignores gaps',async()=>{
  const found=[];let calls=0;
  const scan=videoWindows(async(s,b)=>{calls++;assert.equal(s.length,32);assert.equal(b.length,32);return {label:'kitob',text:'kitob'};},(m,merge)=>{if(merge)found[found.length-1]=m;else found.push(m);});
  for(let t=0;t<=600_000;t+=100) {
    const local=t%60_000;
    await scan.push(local>=1000&&local<=4300?frame(t):{},t);
  }
  await scan.finish();assert.equal(found.length,10);assert.ok(found[9].start>540000);
  assert.ok(calls>=20);
});

test('the second pass samples both tracks from the same 24 central frames', async () => {
  const {confirmForConversation} = await import('./sign-playback.js');
  const sequence = Array.from({length:32}, (_,index) => index);
  const body = sequence.map(index => ({index}));
  const candidate = {text:'likopcha',score:.99,agreed:true};
  const predict = async (frames, poses) => {
    assert.equal(frames.length,32);
    assert.deepEqual([...new Set(frames)],sequence.slice(4,28));
    assert.deepEqual(poses,frames.map(index => body[index]));
    return candidate;
  };
  assert.equal(await confirmForConversation(predict,candidate,{sequence,body},new AbortController().signal),true);
});

test('a second prediction and agreement or a matching signed example are required for speech',async()=>{
  const {confirmForConversation,matchesReference}=await import('./sign-playback.js');
  const clip={sequence:Array(32).fill(null),body:Array.from({length:32},()=>new Float32Array(300))};
  const candidate={text:'kitob',score:.98,agreed:true};
  const signal=new AbortController().signal;
  assert.equal(await confirmForConversation(async()=>candidate,candidate,clip,signal),true);
  assert.equal(await confirmForConversation(async()=>({...candidate,text:'Kitob'}),candidate,clip,signal),true);
  assert.equal(await confirmForConversation(async()=>({...candidate,text:'boshqa'}),candidate,clip,signal),false);
  const example={width:195,frames:32,points:new Int16Array(32*195)};
  assert.equal(matchesReference(clip.body,example),false);
  for(let i=0;i<32;i++)for(let j=0;j<21;j++){
    const x=.4+i*.01, y=.2+j*.004;
    example.points[i*195+27+j*3]=Math.round(x*1024);example.points[i*195+28+j*3]=Math.round(y*1024);
    clip.body[i][132+j*3]=x;clip.body[i][133+j*3]=y;
  }
  assert.equal(matchesReference(clip.body,example),true);
  for(const f of clip.body)for(let j=0;j<21;j++)f[132+j*3]+=.4;
  assert.equal(matchesReference(clip.body,example),false);
});

test('speech turns keep their order during a slow transcription and suppress loudspeaker echo', async t => {
  const {listenForTurns} = await import('./live-voice.js');
  const controller = new AbortController(), requests = [], heard = [], errors = [];
  let now = 0, volume = 128, tick, busy = false, trackStops = 0;
  class Recorder {
    static isTypeSupported() { return true; }
    state = 'inactive';
    mimeType = 'audio/webm';
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable({data:new Blob([new Uint8Array(200)])});
        this.onstop();
      });
    }
  }
  class AudioContext {
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createMediaStreamSource() { return {connect(){}}; }
    createAnalyser() { return {getByteTimeDomainData(samples){ samples.fill(volume); }}; }
  }
  function replace(target, key, value) {
    const original = Object.getOwnPropertyDescriptor(target,key);
    Object.defineProperty(target,key,{configurable:true,value});
    t.after(() => original ? Object.defineProperty(target,key,original) : delete target[key]);
  }
  replace(globalThis,'window',{AudioContext,MediaRecorder:Recorder});
  replace(globalThis,'MediaRecorder',Recorder);
  replace(navigator,'mediaDevices',{getUserMedia:async()=>({getTracks:()=>[{stop(){trackStops++;}}]})});
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setInterval',fn=>{tick=fn;return 0;});
  t.mock.method(globalThis,'fetch',()=>new Promise(resolve=>requests.push(resolve)));
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  async function advance(value, ticks) {
    volume=value;
    for(let i=0;i<ticks;i++){now+=80;tick();await settle();}
  }
  await listenForTurns({signal:controller.signal,speakerBusy:()=>busy,onText:text=>heard.push(text),onStatus(){},onError:e=>errors.push(e)});
  await advance(165,4);
  await advance(128,12);
  assert.equal(requests.length,1);
  await advance(165,4);
  await advance(128,12);
  assert.equal(requests.length,1,'the second upload waits for the first response');
  requests[0](Response.json({text:'Birinchi'}));
  await settle();
  assert.equal(requests.length,2);
  requests[1](Response.json({text:'Ikkinchi'}));
  await settle();
  assert.deepEqual(heard,['Birinchi','Ikkinchi']);
  await advance(165,2);
  busy=true;
  await advance(165,8);
  busy=false;
  await advance(128,21);
  controller.abort();
  await settle();
  assert.equal(requests.length,2);
  assert.equal(trackStops,1);
  assert.deepEqual(errors,[]);
});

test('a server-timed speech retry preserves its audio, and stopping cancels the wait', async t => {
  const {transcribeTurn}=await import('./live-voice.js');
  const audio=new Blob([new Uint8Array(240)],{type:'audio/webm'}), signal=new AbortController();
  const limited=()=>Response.json({error:'Band'},{status:429,headers:{'Retry-After':'1'}});
  let calls=0, waiting=0;
  t.mock.method(globalThis,'fetch',async(_url,{body})=>{
    assert.equal(body.get('audio').size,audio.size);
    return ++calls===1?limited():Response.json({text:'Ikkinchi gap'});
  });
  assert.equal(await transcribeTurn(audio,signal.signal,()=>{waiting++;}),'Ikkinchi gap');
  assert.equal(calls,2);
  assert.equal(waiting,1);
  globalThis.fetch.mock.mockImplementation(async()=>limited());
  await assert.rejects(transcribeTurn(audio,signal.signal,()=>signal.abort()),err=>err.name==='AbortError');
});

test('automatic speech rejects incomplete clips, malformed confidence and cancellation on either pass',async()=>{
  const {confirmForConversation}=await import('./sign-playback.js');
  const clip={sequence:Array(32).fill(null),body:Array(32).fill(null)};
  const good={text:'kitob',score:.99,agreed:true};
  const controller=new AbortController(),signal=controller.signal;
  const unused=async()=>assert.fail('must not run the second pass');
  for(const invalid of [{score:NaN},{score:Infinity},{score:undefined},{score:'0.99'},{score:1.1},{score:.94},{text:' '}]){
    const bad={...good,...invalid};
    assert.equal(await confirmForConversation(unused,bad,clip,signal),false);
    assert.equal(await confirmForConversation(async()=>bad,good,clip,signal),false);
  }
  assert.equal(await confirmForConversation(unused,good,{...clip,body:[]},signal),false);
  assert.equal(await confirmForConversation(async()=>{controller.abort();return good;},good,clip,signal),false);
  assert.equal(await confirmForConversation(unused,good,clip,signal),false);
});

test('a long lead-in can be trimmed only with stable neural labels and two matching recorded windows',async()=>{
  const {confirmForConversation}=await import('./sign-playback.js');
  const sequence=Array.from({length:24},(_,i)=>i);
  const clip={sequence,body:sequence.map(i=>Float32Array.of(i)),elapsed:3450,times:sequence.map(i=>i*150)};
  const base={text:'sinov-ibora',score:.99}, strong={...base,reference:true};
  async function check(replies){
    const windows=[];
    const ok=await confirmForConversation(async(s,b,t)=>{
      assert.deepEqual(s,b.map(frame=>frame[0]));
      assert.deepEqual(s,t.map(time=>time/150));
      windows.push([s[0],s.at(-1)]);
      return replies.shift();
    },base,clip,new AbortController().signal);
    return {ok,windows};
  }
  assert.deepEqual(await check([base,strong,strong]),{ok:true,windows:[[3,20],[6,23],[8,21]]});
  for(const candidate of [null,base,{...strong,score:.94},{...strong,text:'boshqa'},{...strong,reviewOnly:true}]){
    assert.equal((await check([base,candidate,strong])).ok,false);
    assert.equal((await check([base,strong,candidate])).ok,false);
  }
  assert.equal((await check([{...strong,text:'boshqa'},strong,strong])).windows.length,1);
});

test('opening shape must be backed by three high-confidence reference matches if the centre is empty',async()=>{
  const {confirmForConversation}=await import('./sign-playback.js');
  const times=Array.from({length:15},(_,i)=>i*100);
  const clip={sequence:times,body:times,times,elapsed:1400};
  const good={score:.98,text:'kitob',reference:true};
  const verify=(...answers)=>confirmForConversation(async()=>answers.shift(),good,clip,new AbortController().signal);
  assert.equal(await verify(null,good,good),true);
  for(const invalid of [{...good,score:.91},{...good,text:'qish'},{...good,reviewOnly:true}]){
    assert.equal(await verify(invalid,good,good),false);
    assert.equal(await verify(null,invalid,good),false);
    assert.equal(await verify(null,good,invalid),false);
  }
  assert.equal(await verify(null,good,{...good,reference:false}),false);
});
