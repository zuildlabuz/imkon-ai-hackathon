import test from 'node:test';
import assert from 'node:assert/strict';
import {speak, stopSpeech, transcribe, prepareSpeech, releaseSpeech, resumeSpeech} from './backend.js';
import {listenForTurns, openMicrophone, recordOneTurn} from './live-voice.js';

function replace(t, target, key, value) {
  const previous=Object.getOwnPropertyDescriptor(target,key);
  Object.defineProperty(target,key,{configurable:true,value});
  t.after(()=>{
    if (previous) Object.defineProperty(target,key,previous);
    else delete target[key];
  });
}

test('late microphone permission after timeout releases the device', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let grant, stopped=0;
  replace(t,globalThis,'window',{MediaRecorder:class {}});
  replace(t,navigator,'mediaDevices',{getUserMedia:()=>new Promise(resolve=>{grant=resolve;})});
  const pending=openMicrophone(new AbortController().signal);
  t.mock.timers.tick(20001);
  await assert.rejects(pending,/Mikrofon ochilmadi/);
  grant({getTracks:()=>[{stop(){stopped++;}}]});
  await Promise.resolve();
  assert.equal(stopped,1);
});

test('suspended Web Audio resumes in the initiating gesture and cancels cleanly', async t => {
  let resumed=false, stopped=0, closed=0;
  class Context {
    resume(){resumed=true;return new Promise(()=>{});}
    async close(){closed++;}
  }
  replace(t,globalThis,'window',{AudioContext:Context,MediaRecorder:class {}});
  const stream={getTracks:()=>[{stop(){stopped++;}}]};
  replace(t,navigator,'mediaDevices',{getUserMedia:async()=>stream});
  const controller=new AbortController();
  const pending=listenForTurns({signal:controller.signal});
  assert.ok(resumed,'resume is requested synchronously, before permission resolves');
  await Promise.resolve();
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(stopped,1);
  assert.equal(closed,1);
});

test('a stalled response body cannot hold the speech queue open', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let aborted=false;
  t.mock.method(globalThis,'fetch',async(_path,{signal})=>{
    signal.addEventListener('abort',()=>{aborted=true;});
    return {ok:true,json:()=>new Promise(()=>{})};
  });
  const pending=transcribe(new Blob([new Uint8Array(130)],{type:'audio/webm'}));
  await Promise.resolve();
  t.mock.timers.tick(60001);
  await assert.rejects(pending,/javob kechikdi/);
  assert.ok(aborted);
});

test('only audible playback gates the microphone and a pause releases speech',async t=>{
  let started=0, current, ready;
  const created=new Promise(resolve=>{ready=resolve;});
  class Audio {
    constructor(){current=this;this.ended=false;this.currentTime=0;}
    play(){ready();return Promise.resolve();}
    pause(){}
  }
  replace(t,globalThis,'Audio',Audio);
  t.mock.method(globalThis,'fetch',async()=>new Response(new Uint8Array(800)));
  const pending=speak('Bozor',()=>{started++;});
  await created;
  assert.equal(started,0);
  current.onplaying();
  assert.equal(started,1);
  current.onpause();
  await assert.rejects(pending,/Ovoz ijrosi uzildi/);
  assert.equal(current.onplaying,null);
});

test('room playback keeps a spoken turn, rejects pre-roll and reports a live mic during caption backlog',async t=>{
  let tick, busy=false, level=148, status='', uploads=0;
  const captions=[];
  const track={enabled:true,addEventListener(){},stop(){}};
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
  class Context {
    async resume(){}
    async close(){}
    createMediaStreamSource(){return {connect(){}};}
    createAnalyser(){return {getByteTimeDomainData:samples=>samples.fill(level)};}
  }
  class Recorder {
    start(){this.state='recording';}
    stop(){
      this.state='inactive';
      this.ondataavailable({data:new Blob([new Uint8Array(160)])});
      this.onstop();
    }
  }
  replace(t,globalThis,'window',{MediaRecorder:Recorder,AudioContext:Context});
  replace(t,globalThis,'MediaRecorder',Recorder);
  replace(t,navigator,'mediaDevices',{getUserMedia:async()=>stream});
  t.mock.method(globalThis,'setInterval',fn=>{tick=fn;return 0;});
  t.mock.method(globalThis,'fetch',async()=>{
    if (++uploads===1) return Response.json({text:'Salom'});
    return new Promise(()=>{}); // The next caption stalls while direct audio continues.
  });
  const controller=new AbortController();
  t.after(()=>controller.abort());
  await listenForTurns({signal:controller.signal,room:{code:'EXAMPLE123',token:'fixture'},
    speakerBusy:()=>busy,onStream(){},onStatus:value=>{status=value;},
    onText:text=>captions.push(text),onError:assert.fail});
  tick(); // A single loud sample is not a spoken turn.
  busy=true;tick();
  assert.equal(uploads,0);

  function interruptedTurn(){
    busy=false;level=148;tick();tick();
    level=128;tick(); // Less than 850 ms of trailing silence.
    busy=true;tick();tick();
  }
  interruptedTurn();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(captions,['Salom']);
  assert.equal(uploads,1);
  assert.equal(track.enabled,false);

  for (let i=0;i<5;i++) interruptedTurn();
  busy=false;tick();
  assert.equal(track.enabled,true);
  assert.equal(uploads,2);
  assert.match(status,/Jonli ovoz uzatilmoqda/);
  controller.abort();
  assert.deepEqual(captions,['Salom']);
});

test('intentional speech holds keep their cursor, suspend the watchdog and respect cancellation',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let audio,hold,plays=0,unsubscribed=0;
  class Audio {
    constructor(){audio=this;this.currentTime=0;this.paused=true;}
    play(){plays++;this.paused=false;this.onplaying?.();return Promise.resolve();}
    pause(){this.paused=true;this.onpause?.();}
  }
  replace(t,globalThis,'Audio',Audio);
  t.mock.method(globalThis,'fetch',async()=>new Response(new Uint8Array(400)));
  const pending=speak('Salom',()=>{},null,listen=>{
    hold=listen;hold(true);return ()=>{unsubscribed++;};
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(plays,0);
  hold(false);
  audio.currentTime=1.25;
  hold(true);
  assert.ok(audio.paused);
  t.mock.timers.tick(20000);
  await Promise.resolve();
  hold(false);
  assert.equal(plays,2);
  assert.equal(audio.currentTime,1.25);
  hold(true);
  stopSpeech();
  hold(false);
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(plays,2);
  assert.equal(unsubscribed,1);
});

async function captureLongTurn(t,room,rate=32000,spectrum) {
  let current;
  const sizes=[];
  let time=0,level=150,tick,uploads=0,fail=false;
  const text=[],errors=[],activity=[],status=[];
  class Context {
    sampleRate=48000;
    async resume(){}
    async close(){}
    createMediaStreamSource(){return {connect(){}};}
    createAnalyser(){
      if (!spectrum) return {getByteTimeDomainData:samples=>samples.fill(level)};
      return {
        get frequencyBinCount(){return this.fftSize/2;},
        getFloatTimeDomainData:samples=>samples.fill((level-128)/128),
        getFloatFrequencyData(bins){
          bins.fill(-Infinity);
          bins[Math.round(spectrum.hz*this.fftSize/48000)]=-30;
        }
      };
    }
  }
  class Recorder {
    constructor(stream,options){
      assert.equal(options.audioBitsPerSecond,32000);
      this.audioBitsPerSecond=rate;
      current=this;
    }
    start(interval){assert.equal(interval,500);this.state='recording';}
    stop(){
      this.state='inactive';
      this.ondataavailable({data:new Blob([new Uint8Array(160)])});
      this.onstop();
    }
  }
  replace(t,globalThis,'window',{MediaRecorder:Recorder,AudioContext:Context});
  replace(t,globalThis,'MediaRecorder',Recorder);
  replace(t,navigator,'mediaDevices',{getUserMedia:async()=>({getTracks:()=>[]})});
  t.mock.method(performance,'now',()=>time);
  t.mock.method(globalThis,'setInterval',fn=>{tick=fn;return 0;});
  t.mock.method(globalThis,'fetch',async(_url,{body})=>{
    sizes.push(body.get('audio').size);
    uploads++;
    return fail?Response.json({error:'sinov'},{status:503}):Response.json({text:'qism'+uploads});
  });
  const controller=new AbortController();
  t.after(()=>controller.abort());
  const holdForTurn=await listenForTurns({signal:controller.signal,room,speakerBusy:()=>false,
    onStatus:v=>status.push(v),onActivity:v=>activity.push(v),onText:v=>text.push(v),
    onTranscriptionError:e=>errors.push(e),onError:assert.fail});
  return {text,errors,activity,status,sizes,holdForTurn,
    async emit(size) {
      current.ondataavailable({data:new Blob([new Uint8Array(size)])});
      await new Promise(resolve=>setImmediate(resolve));
    },
    fail:()=>{fail=true;},get uploads(){return uploads;},
    async sample(ms,loud=true) {
      time=ms;level=typeof loud==='number'?loud:loud?150:128;tick();
      await new Promise(resolve=>setImmediate(resolve));
    }
  };
}

test('the live detector rejects loud rumble and hiss and keeps a quiet word ending',async t=>{
  const spectrum={hz:60};
  const live=await captureLongTurn(t,undefined,32000,spectrum);
  for (let ms=0;ms<1600;ms+=80) {
    spectrum.hz=ms<800 ? 60 : 9500;
    await live.sample(ms,155);
  }
  assert.equal(live.uploads,0);
  assert.deepEqual(live.activity,[]);
  spectrum.hz=900;
  await live.sample(1600);
  await live.sample(1680);
  await live.sample(2080,128.8);
  await live.sample(2480,false);
  assert.equal(live.uploads,0,'don’t clip the final low-amplitude syllable');
  await live.sample(2640,false);
  assert.deepEqual(live.text,['qism1'],'short clean speech needs only a short quiet pause');
});

test('a stalled short transcription unblocks the next turn and reports exactly one error',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const live=await captureLongTurn(t);
  let aborted=false, calls=0;
  globalThis.fetch.mock.mockImplementation(async(_url,{signal})=>{
    if (++calls>1) return Response.json({text:'Keyingi gap'});
    signal.addEventListener('abort',()=>{aborted=true;});
    return new Promise(()=>{});
  });
  for (const start of [0,1000]) {
    await live.sample(start);
    await live.sample(start+80);
    await live.sample(start+700,false);
  }
  assert.equal(calls,1);
  t.mock.timers.tick(13000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(aborted,true);
  assert.equal(live.errors.length,1);
  assert.match(live.errors[0].message,/javob bermadi/);
  assert.deepEqual(live.text,['Keyingi gap']);
});

test('shared device holds a prepared sign until the spoken turn ends and never blocks the next sign',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const live=await captureLongTurn(t);
  const states=[];
  const change=held=>states.push(held);
  assert.equal(live.holdForTurn(change),undefined,'silence does not delay playback');
  await live.sample(0);
  await live.sample(80);
  const clear=live.holdForTurn(change);
  await live.sample(480,false);
  assert.deepEqual(states,[true]);
  await live.sample(1000,false);
  assert.deepEqual(states,[true,false]);
  assert.deepEqual(live.text,['qism1']);
  clear();
  await live.sample(1100);
  await live.sample(1200);
  const cancel=live.holdForTurn(change);
  cancel();
  t.mock.timers.tick(2500);
  assert.deepEqual(states,[true,false,true]);
  assert.equal(live.uploads,1,'cancelled playback cannot stop the next recording');
});

test('a continuous microphone cannot hold shared-device speech beyond 2.2 seconds',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const live=await captureLongTurn(t);
  await live.sample(0);
  await live.sample(80);
  const states=[];
  const clear=live.holdForTurn(held=>states.push(held));
  t.mock.timers.tick(2199);
  await live.sample(2279);
  assert.deepEqual(states,[true]);
  t.mock.timers.tick(1);
  assert.deepEqual(states,[true,false]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(live.text,['qism1'],'retain pre-playback speech');
  clear();
  await live.sample(3000);
  await live.sample(3080);
  await live.sample(4000,false);
  assert.deepEqual(live.text,['qism1','qism2']);
});

for (const mode of ['room','shared device']) {
  test(mode+' publishes long speech once after quiet, never at a recording boundary',async t=>{
    const live=await captureLongTurn(t,mode==='room'?{code:'EXAMPLE123',token:'fixture'}:undefined);
    for(const at of [0,80,15100,30000,45020,45200]) await live.sample(at);
    assert.equal(live.uploads,1);
    assert.deepEqual(live.text,[]);
    assert.deepEqual(live.activity,[true]);
    await live.sample(45800,false);
    assert.deepEqual(live.text,[]);
    await live.sample(46100,false);
    assert.deepEqual(live.text,['qism1 qism2']);
    assert.deepEqual(live.activity,[true,false]);
    assert.equal(live.errors.length,0);
  });
}

test('a failed final transcription never publishes just the earlier half of a sentence',async t=>{
  const live=await captureLongTurn(t,{code:'EXAMPLE123',token:'fixture'});
  for (const at of [0,80,45100,45200]) await live.sample(at);
  live.fail();
  await live.sample(46100,false);
  assert.deepEqual(live.text,[]);
  assert.equal(live.errors[0].status,503);
});

test('continuous speech over the safety limit warns, discards the incomplete turn and waits for quiet',async t=>{
  const live=await captureLongTurn(t,{code:'EXAMPLE123',token:'fixture'});
  for (const at of [0,80,45000,90000,135000,170000,180000,181000]) await live.sample(at);
  assert.ok(live.status.some(s=>s.includes('chegarasiga')));
  assert.equal(live.errors.length,1);
  assert.deepEqual(live.text,[]);
  await live.sample(182000,false);
  await live.sample(182100);await live.sample(182200);
  await live.sample(183100,false);
  assert.deepEqual(live.text,['qism4']);
});

test('speech reuses the primed element, replays locally and drops its cache on exit',async t=>{
  let count=0,requests=0;
  const played=[];
  class Audio {
    constructor(){count++;this.currentTime=0;}
    play(){
      played.push(this.src);
      this.onplaying?.();
      this.onended?.();
      return Promise.resolve();
    }
    pause(){}
  }
  replace(t,globalThis,'Audio',Audio);
  t.mock.method(globalThis,'fetch',async()=>{requests++;return new Response(new Uint8Array(501));});
  t.after(releaseSpeech);
  prepareSpeech();
  assert.match(played[0],/^data:audio\/wav/);
  await speak('Bozor');
  await speak('Bozor');
  assert.equal(count,1);
  assert.equal(requests,1);
  assert.equal(played.length,3);
  releaseSpeech();
  await speak('Bozor');
  assert.equal(requests,2);
});

test('a cancelled blocked sign cannot play after disconnect or resume',async t=>{
  let attempts=0,blocked=false;
  class Audio {
    constructor(){this.currentTime=0;}
    play(){attempts++;return Promise.reject(new DOMException('tap','NotAllowedError'));}
    pause(){}
  }
  replace(t,globalThis,'Audio',Audio);
  t.mock.method(globalThis,'fetch',async()=>new Response(new Uint8Array(501)));
  const pending=speak('Kitob',null,null,null,value=>{blocked=value;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(blocked,true);
  releaseSpeech();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(blocked,false);
  resumeSpeech();
  assert.equal(attempts,1);
});

test('actual byte counts rotate high-rate audio without capping a turn at four pieces',async t=>{
  const live=await captureLongTurn(t);
  await live.sample(0);
  await live.sample(80);
  for(let i=1;i<=5;i++){
    await live.sample(i*13000);
    await live.emit(265*1024);
    assert.deepEqual(live.text,[]);
  }
  assert.deepEqual(live.sizes,Array(5).fill(265*1024+160));
  await live.sample(65100);
  await live.sample(66100,false);
  assert.deepEqual(live.text,['qism1 qism2 qism3 qism4 qism5 qism6']);
  assert.deepEqual(live.errors,[]);
});

test('reported high bitrate limits the slice even without browser timeslice events',async t=>{
  const live=await captureLongTurn(t,undefined,128000);
  for (const at of [0,80,16500]) await live.sample(at);
  assert.equal(live.uploads,0);
  await live.sample(17000);
  assert.equal(live.uploads,1);
  await live.sample(17100);
  await live.emit(321*1024);
  assert.equal(live.uploads,1);
  assert.equal(live.errors.length,1);
  assert.deepEqual(live.text,[]);
});

test('manual capture falls back to native bitrate, stops before overflow and rejects oversized flushes',async t=>{
  const attempts=[];
  let current;
  class Recorder {
    static isTypeSupported(){return true;}
    constructor(stream,options) {
      attempts.push(options);
      if (options.audioBitsPerSecond) throw new DOMException('bitrate','NotSupportedError');
      current=this;
    }
    start(interval){assert.equal(interval,500);this.state='recording';}
    stop(){
      this.state='inactive';
      this.ondataavailable({data:new Blob([new Uint8Array(200)])});
      this.onstop();
    }
  }
  replace(t,globalThis,'window',{MediaRecorder:Recorder});
  replace(t,globalThis,'MediaRecorder',Recorder);
  replace(t,navigator,'mediaDevices',{getUserMedia:async()=>({getTracks:()=>[]})});
  const record=size=>recordOneTurn(new AbortController().signal,()=>{
    current.ondataavailable({data:new Blob([new Uint8Array(size)])});
  });
  assert.equal((await record(265*1024)).size,265*1024+200);
  assert.deepEqual(attempts,[{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:32000},{mimeType:'audio/webm;codecs=opus'}]);
  await assert.rejects(record(320*1024),/juda katta/);
});

test('steady headset noise neither uploads silence nor prevents ending an Uzbek turn',async t=>{
  const live=await captureLongTurn(t,{code:'EXAMPLE123',token:'fixture'});
  let time=0;
  async function background(count) {
    for (let i=0;i<count;i++) await live.sample(time+=80,131+i%2);
  }
  await background(28);
  assert.equal(live.uploads,0);
  assert.equal(live.activity.at(-1),false);
  for (const level of [144,151,142,135,153,145,150]) await live.sample(time+=80,level);
  assert.equal(live.activity.at(-1),true);
  await background(16);
  assert.deepEqual(live.text,['qism1']);
  assert.equal(live.activity.at(-1),false);
  await background(24);
  assert.equal(live.uploads,1);
  for (let i=0;i<20;i++) await live.sample(time+=80,false);
  for (const level of [131,132,130]) await live.sample(time+=80,level);
  await live.sample(time+=900,false);
  assert.deepEqual(live.text,['qism1','qism2']);
});
