import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {setImmediate as tick} from 'node:timers/promises';
import {pcmRecorder,mono16k,preparePcm} from './voice-pcm.js';
import {loadRecognizer,uzbekText,levelVoice} from './tinyasr-engine.js';
import {base,relaxed} from './tinyasr-model.js';

// Select the same client path as a browser before any module caches its provider.
globalThis.document={};
const {createRecognizer,decodeTurn}=await import('./tinyasr.js');
delete globalThis.document;

test('Uzbek Latin text retains punctuation, suffixes and apostrophes for the sign dictionary',()=>{
  const words=[{text:'Özbek'},{text:'ça',join:true},{text:'gapiring'},{text:','},
    {text:'iltimos.'},{text:'Ğişt'},{text:"o'zim"},{text:'gʻalaba!'}];
  assert.equal(uzbekText(words),'O‘zbekcha gapiring, iltimos. G‘isht o‘zim g‘alaba!');
  assert.equal(uzbekText([]),'');
});

test('browser audio is resampled at 16 kHz and mixed down without mutating source channels',async t=>{
  const channels=[new Float32Array([1,.5]),new Float32Array([-1,.25])];
  globalThis.window={OfflineAudioContext:class {
    constructor(...args){assert.deepEqual(args,[1,1,16000]);}
    async decodeAudioData(bytes){
      assert.equal(bytes.byteLength,2);
      return {sampleRate:16000,length:2,numberOfChannels:2,getChannelData:i=>channels[i]};
    }
  }};
  t.after(()=>{delete globalThis.window;});
  assert.deepEqual([...await decodeTurn(new Blob(['ab']))],[0,.375]);
  assert.equal(channels[0][0],1);
  await assert.rejects(decodeTurn(new Blob()),/o‘qib bo‘lmadi/);
});

function fixture() {
  const workers=[];
  const client=createRecognizer(()=>{
    const w={
      terminate(){this.closed=true;},
      postMessage(pcm,transfer){assert.equal(transfer[0],pcm.buffer);this.calls++;},
      send(data){this.onmessage({data});},calls:0
    };
    workers.push(w);
    return w;
  },async()=>new Float32Array(1600));
  return {client,workers};
}

test('the first turn can arrive during warm-up and consecutive utterances reuse one model',async()=>{
  const {client,workers}=fixture();
  const warm=client.prepare();
  assert.equal(warm,client.prepare());
  const first=client.transcribe();
  workers[0].send({ready:true});
  await tick();
  workers[0].send({text:'Bozor.'});
  assert.equal(await first,'Bozor.');
  const silence=client.transcribe();
  await tick();
  workers[0].send({text:''});
  assert.equal(await silence,'');
  assert.equal(workers.length,1);
  assert.equal(workers[0].calls,2);
  client.close();
  assert.equal(workers[0].closed,true);
});

test('abort discards a late result and a new conversation starts with a fresh worker',async()=>{
  const {client,workers}=fixture();
  const controller=new AbortController();
  const first=client.transcribe(null,controller.signal);
  workers[0].send({ready:true});
  await tick();
  controller.abort();
  await assert.rejects(first,{name:'AbortError'});
  assert.equal(workers[0].closed,true);
  const next=client.transcribe();
  workers[1].send({ready:true});
  await tick();
  workers[0].send({text:'Oldingi xabar'});
  workers[1].send({text:'Yangi xabar'});
  assert.equal(await next,'Yangi xabar');
  client.close();
});

test('missing model, failed recognition and timeout release the next turn',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {client,workers}=fixture();
  const failed=client.prepare();
  workers[0].send({error:true});
  await assert.rejects(failed,/TinyASR/);
  const second=client.transcribe();
  workers[1].send({ready:true});
  await tick();
  workers[1].send({error:true});
  await assert.rejects(second,/tanib bo‘lmadi/);
  const third=client.prepare();
  t.mock.timers.tick(45001);
  await assert.rejects(third,/yuklanmadi/);
  assert.ok(workers.every(w=>w.closed));
  assert.equal(client.isLoading(),false);
});

test('a browser without a working local recognizer does not upload a room recording',async t=>{
  globalThis.document={};
  globalThis.window={};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  const requests=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected network request');});
  const {transcribe}=await import('./backend.js');
  await assert.rejects(transcribe(new Blob(['private']),null,{token:'room',code:'code'}),/TinyASR|brauzer/);
  assert.equal(requests.mock.callCount(),0);
});

const folder=new URL('../public'+base,import.meta.url);
test('real Uzbek model and fallback SIMD runtime accept silence without hallucinating',
  {skip:!existsSync(folder)},async()=>{
    const recognize=await loadRecognizer(async name=>{
      if (name===relaxed) return new Uint8Array();
      return readFile(new URL(name,folder));
    });
    assert.equal(recognize(new Float32Array(24000)),'');
    assert.throws(()=>recognize(new Float32Array(16000*61)),/audio/);
  });

test('quiet audio is lifted without amplifying silence or clipping normal speech',()=>{
  const quiet=new Float32Array([.007,-.008,0]);
  levelVoice(quiet);
  assert.ok(Math.abs(quiet[0]-.224)<1e-6);
  assert.ok(Math.abs(quiet[1]+.256)<1e-6);
  for (const peak of [0,.00001,.4,1]) {
    const samples=new Float32Array([peak,0,-peak]);
    const copy=samples.slice();
    levelVoice(samples);
    assert.deepEqual(samples,copy);
  }
});

test('lossless recorder keeps a sliding 400 ms lead-in and the entire accepted turn',async()=>{
  const recorder=pcmRecorder(16000);
  let stopped=0;
  recorder.onstop=()=>stopped++;
  const packet=n=>new Float32Array(1600).fill(n);
  recorder.start();
  for (let i=0;i<25;i++) {
    recorder.push(packet(i));
    recorder.keepLeadIn();
  }
  for (let i=25;i<80;i++) recorder.push(packet(i));
  recorder.stop();
  recorder.stop();
  recorder.push(packet(80));
  const audio=recorder.pcm();
  assert.equal(audio.sampleRate,16000);
  assert.equal(audio.samples.length,59*1600);
  assert.equal(audio.samples[0],21);
  assert.equal(audio.samples.at(-1),79);
  assert.equal(stopped,1);
  assert.equal(await mono16k(audio),audio.samples);
  assert.equal(await preparePcm({},new AbortController().signal),false);
});

test('a stalled event loop cannot grow the microphone buffer indefinitely',()=>{
  const recorder=pcmRecorder(16000);
  let errors=0;
  recorder.onerror=()=>errors++;
  recorder.start();
  for (let i=0;i<55;i++) recorder.push(new Float32Array(16000));
  assert.equal(errors,1);
  assert.equal(recorder.state,'inactive');
});

test('only well-supported Uzbek greetings are repaired after a complete local turn',async()=>{
  const {finalizeTranscript}=await import('./backend.js');
  const cases=[
    ['Nimag‘oq tuzuvmisiz.','Nima gap, tuzukmisiz?'],
    ['Salom, tuzuvmisiz?','Salom, tuzukmisiz?'],
    ['Nima gap tuzuvmisan','Nima gap, tuzukmisan?'],
    ['Xo‘sh, nimagʻoq, yaxshimisiz? Ishlar qalay?','Xo‘sh, nima gap, yaxshimisiz? Ishlar qalay?'],
    ['Nimagap yaxshimisizlar?','Nima gap, yaxshimisizlar?'],
    ["Nima g'oq tuzukmisiz?","Nima gap, tuzukmisiz?"],
    ['NIMAGOQ TUZUVMISIZ.','NIMA GAP, TUZUKMISIZ?']
  ];
  for(const [raw,expected] of cases) {
    assert.equal(finalizeTranscript(raw),expected);
    assert.equal(finalizeTranscript(expected),expected);
  }
  for(const text of ['Nimag‘oq ko‘chasi','Nimaga tuzuvmisiz?', 'Matn tuzuvchimisiz?',
    'Nima gapni aytdingiz?', 'Nima gap tizimsiz?', 'Nimag‘oq tuzuvmisizlarim', 'Tuzuvmisiz?',
    'Salom, tuzuvchi sizmisiz?', 'Soat 8:30 da', 'https://local/nimagap yaxshimisiz?',
    'Assalomu alaykum, ishlar yaxshimi?', 'Nima gap, tuzukmisiz?']) {
    assert.equal(finalizeTranscript(text),text);
  }
});

test('manual speech is repaired and raw segments stay available for live assembly',async t=>{
  const {tinyAsr}=await import('./tinyasr.js');
  const {transcribe,transcribeSegment,finalizeTranscript}=await import('./backend.js');
  const original='Nimag‘oq tuzuvmisiz.';
  t.mock.method(tinyAsr,'transcribe',async audio=>audio.text);
  assert.equal(await transcribe({text:original}),'Nima gap, tuzukmisiz?');
  const segments=await Promise.all(original.split(' ').map(text=>transcribeSegment({text})));
  assert.equal(segments.join(' '),original);
  assert.equal(finalizeTranscript(segments.join(' ')),'Nima gap, tuzukmisiz?');
});

test('Silero reads the bundled model at microphone rates without modifying the ASR input',
  {skip:!existsSync(folder)},async()=>{
    const {createSilero}=await import('./voice-silero.js');
    const {vad}=await import('./tinyasr-model.js');
    const model=await createSilero(await readFile(new URL(vad,folder)));
    for (const rate of [16000,44100,48000,96000]) {
      const silence=new Float32Array(2*Math.round(rate*.016));
      assert.ok(await model.score(silence,rate)<.1);
      const quiet=silence.map((_,i)=>.002*Math.sin(800*i/rate));
      const copy=quiet.slice();
      const p=await model.score(quiet,rate);
      assert.ok(p>=0 && p<=1);
      assert.deepEqual(quiet,copy);
      model.reset();
    }
  });

test('a late detector cannot replay discarded audio or lose pending speech on failure',async t=>{
  const {voiceGate}=await import('./voice-gate.js');
  t.mock.timers.enable({apis:['setTimeout']});
  const frames=[];
  const worker={postMessage(){},terminate(){}};
  const gate=voiceGate(16000,(s,p)=>frames.push([s[0],p]),()=>worker);
  function push(n) {for(let i=0;i<2;i++)gate.push(new Float32Array(256).fill(n));}
  push(1);
  gate.reset();
  push(2);push(3);
  for(const id of [1,2]) worker.onmessage({data:{id,probability:.8}});
  assert.deepEqual(frames,[[2,.8]]);
  t.mock.timers.tick(2500);
  worker.onmessage({data:{id:3,probability:.99}});
  push(4);
  gate.push(new Float32Array(256).fill(5));
  gate.close(true);
  gate.close(true);
  assert.deepEqual(frames,[[2,.8],[3,null],[4,null],[5,null]]);
});

// Feed the actual AudioWorklet path without relying on wall-clock intervals.
// Only probabilities and the final ASR service are simulated.
async function localMic(t,{rate=48000,failed=false}={}) {
  const {listenForTurns}=await import('./live-voice.js');
  const {tinyAsr}=await import('./tinyasr.js');
  const {frameLevel}=await import('./voice-gate.js');
  let port,probability=0,busy=false;
  const turns=[],texts=[],activity=[],ctrl=new AbortController();
  function replace(obj,key,value) {
    const old=Object.getOwnPropertyDescriptor(obj,key);
    Object.defineProperty(obj,key,{configurable:true,value});
    t.after(()=>old?Object.defineProperty(obj,key,old):delete obj[key]);
  }
  class AudioWorkletNode {
    constructor(){port=this.port={close(){}};}
    connect(){}
    disconnect(){}
  }
  class AudioContext {
    sampleRate=rate;
    audioWorklet={async addModule(){}};
    async resume(){}
    async close(){}
    createMediaStreamSource(){return {connect(){},disconnect(){}};}
  }
  class Worker {
    constructor(){if(failed)throw Error('no VAD worker');}
    terminate(){}
    postMessage({id,reset}) {if(!reset)this.onmessage({data:{id,probability}});}
  }
  replace(globalThis,'AudioWorkletNode',AudioWorkletNode);
  replace(globalThis,'window',{AudioContext,AudioWorkletNode,MediaRecorder:class{}});
  replace(globalThis,'Worker',Worker);
  replace(navigator,'mediaDevices',{getUserMedia:async()=>({getTracks:()=>[]})});
  t.mock.method(tinyAsr,'prepare',async()=>{});
  t.mock.method(tinyAsr,'transcribe',async audio=>{turns.push(audio);return 'qism'+turns.length;});
  t.after(()=>ctrl.abort());
  const live=await listenForTurns({signal:ctrl.signal,speakerBusy:()=>busy,onText:text=>texts.push(text),
    onActivity:value=>activity.push(value),onStatus(){},onError:assert.fail});
  const size=Math.round(rate*.016);
  function inject(frames,p,amp) {
    probability=p;
    const data=Float32Array.from({length:size},(_,i)=>amp*Math.sin(i*.08));
    for(let i=0;i<frames*2;i++)port.onmessage({data});
  }
  return {live,turns,texts,inject,activity,frameLevel,setBusy:v=>{busy=v;}};
}

test('a brief word ends once despite 44 seconds of repeated noise and strong peaks',async t=>{
  const {turns,texts,inject,activity,frameLevel}=await localMic(t);
  inject(70,.04,.02);
  inject(4,.05,.007); // quiet onset must be retained
  inject(55,.96,.09);
  for(let i=0;i<112;i++){
    inject(10,.02,.001);
    inject(2,.12,.16);
  }
  await tick();
  assert.deepEqual(activity,[true,false]);
  assert.deepEqual(texts,['qism1']);
  const {samples,sampleRate}=turns[0];
  assert.ok(samples.length/sampleRate<3.1);
  assert.ok(frameLevel(samples.slice(10*1536,11*1536))<.006);
});

test('PCM keeps a pause inside a sentence, separates a new sentence and drains on mic off',async t=>{
  const {turns,texts,inject,live}=await localMic(t,{rate:44100});
  inject(10,.92,.006);
  inject(15,.05,.05);
  inject(20,.98,.06);
  inject(28,.02,.08);
  inject(9,.91,.005);
  await live.finish();
  assert.deepEqual(texts,['qism1','qism2']);
  assert.equal(turns[0].sampleRate,44100);
  assert.ok(turns[0].samples.length>=45*1412);
});

test('PCM falls back to energy if Silero fails and ignores isolated bursts after a turn',async t=>{
  const {texts,inject}=await localMic(t,{failed:true});
  for(let i=0;i<55;i++) inject(1,0,i%2?.028:.08);
  for(let i=0;i<20;i++) {inject(10,0,.00006);inject(3,0,.001);}
  await tick();
  assert.deepEqual(texts,['qism1']);
});

test('shared speaker playback discards the microphone and speech resumes cleanly afterwards',async t=>{
  const {texts,inject,setBusy}=await localMic(t);
  inject(8,.99,.1);
  setBusy(true);
  inject(72,.99,.2);
  setBusy(false);
  inject(25,.01,.001);
  assert.deepEqual(texts,[]);
  inject(12,.95,.05);
  inject(27,.01,.001);
  await tick();
  assert.deepEqual(texts,['qism1']);
});

test('shared playback waits for the real end of a long Silero-confirmed sentence',async t=>{
  const {live,inject,texts}=await localMic(t);
  t.mock.timers.enable({apis:['setTimeout']});
  const held=[];
  inject(10,.94,.02);
  live.holdForTurn(value=>held.push(value));
  inject(70,.93,.05);
  t.mock.timers.tick(2201);
  assert.deepEqual(held,[true]);
  assert.deepEqual(texts,[]);
  inject(8,.72,.01);
  inject(28,.04,.001);
  await tick();
  assert.deepEqual(held,[true,false]);
  assert.deepEqual(texts,['qism1']);
});

test('stationary noise reduction bypasses clean pauses and preserves a changing signal',async()=>{
  const {reduceSteadyNoise}=await import('./voice-noise.js');
  const clean=new Float32Array(32000);
  for(let i=8000;i<24000;i++)clean[i]=.04*Math.sin(i*.12);
  assert.equal(reduceSteadyNoise(clean),clean);
  const short=clean.subarray(10000,18000);
  assert.equal(reduceSteadyNoise(short),short);
  let seed=25;
  const mixed=clean.map(x=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return x+.05*(seed/4294967296-.5);
  });
  const original=mixed.slice();
  const filtered=reduceSteadyNoise(mixed);
  assert.deepEqual(mixed,original);
  assert.equal(filtered.length,clean.length);
  assert.ok(filtered.every(Number.isFinite));
  const power=audio=>audio.slice(256,7680).reduce((sum,v)=>sum+v*v,0);
  const signal=audio=>audio.reduce((sum,v,i)=>sum+v*clean[i],0);
  assert.ok(power(filtered)<power(mixed)*.5);
  assert.ok(signal(filtered)>.75*signal(clean));
});
