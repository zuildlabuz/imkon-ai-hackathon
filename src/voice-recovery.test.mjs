import {speechParts} from './speech-text.js';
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

async function captureLongTurn(t,room,rate=32000,spectrum,deferStop=false) {
  let current,stops=0,finishRecording;
  const sizes=[];
  let time=0,level=150,tick,uploads=0,fail=false;
  const text=[],errors=[],activity=[],status=[];
  class Context {
    sampleRate=spectrum?.rate??48000;
    async resume(){}
    async close(){}
    createMediaStreamSource(){return {connect(){}};}
    createAnalyser(){
      if (!spectrum) return {getByteTimeDomainData:samples=>samples.fill(level)};
      return {
        get frequencyBinCount(){return this.fftSize/2;},
        getFloatTimeDomainData:samples=>spectrum.fill ? spectrum.fill(samples,time) : samples.fill((level-128)/128),
        getFloatFrequencyData(bins){
          bins.fill(-Infinity);
          bins[Math.round(spectrum.hz*this.fftSize/(spectrum.rate??48000))]=-30;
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
      finishRecording=()=>{
        this.ondataavailable({data:new Blob([new Uint8Array(160)])});
        this.onstop();
      };
      if(!deferStop)finishRecording();
    }
  }
  replace(t,globalThis,'window',{MediaRecorder:Recorder,AudioContext:Context});
  replace(t,globalThis,'MediaRecorder',Recorder);
  replace(t,navigator,'mediaDevices',{getUserMedia:async()=>({getTracks:()=>[{stop(){stops++;}}]})});
  t.mock.method(performance,'now',()=>time);
  t.mock.method(globalThis,'setInterval',fn=>{tick=fn;return 0;});
  t.mock.method(globalThis,'fetch',async(_url,{body})=>{
    sizes.push(body.get('audio').size);
    uploads++;
    return fail?Response.json({error:'sinov'},{status:503}):Response.json({text:'qism'+uploads});
  });
  const controller=new AbortController();
  t.after(()=>controller.abort());
  const {holdForTurn,finish}=await listenForTurns({signal:controller.signal,room,speakerBusy:()=>false,
    onStatus:v=>status.push(v),onActivity:v=>activity.push(v),onText:v=>text.push(v),
    onTranscriptionError:e=>errors.push(e),onError:assert.fail});
  return {text,errors,activity,status,sizes,holdForTurn,finish,
    get stops(){return stops;},finishRecording:()=>finishRecording(),abort:()=>controller.abort(),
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

test('a short word beginning on the quiet recorder rotation is retained',async t=>{
  const live=await captureLongTurn(t);
  for(let ms=0;ms<=2480;ms+=80) await live.sample(ms,ms===1520||ms===1600);
  assert.deepEqual(live.text,['qism1']);
  assert.deepEqual(live.activity,[true,false]);
});

test('mic off stops tracks immediately and accepts a delayed final data event exactly once',async t=>{
  const live=await captureLongTurn(t,undefined,32000,undefined,true);
  await live.sample(0);
  await live.sample(80);
  const finished=live.finish();
  assert.equal(live.stops,1);
  assert.equal(live.finish(),finished);
  assert.deepEqual(live.activity,[true,false]);
  assert.equal(live.uploads,0);
  live.finishRecording();
  await finished;
  assert.deepEqual(live.text,['qism1']);
  await live.sample(1000);await live.sample(1080);await live.sample(1900,false);
  assert.equal(live.uploads,1);
});

test('room mic off drains the running, queued and final speech in order',async t=>{
  const live=await captureLongTurn(t,{code:'EXAMPLE123',token:'fixture'});
  let release,requests=0;
  globalThis.fetch.mock.mockImplementation(async()=>{
    if(++requests===1)await new Promise(resolve=>{release=resolve;});
    return Response.json({text:'gap'+requests});
  });
  for(const start of [0,1000,2000]){
    await live.sample(start);await live.sample(start+80);
    if(start<2000)await live.sample(start+730,false);
  }
  const finished=live.finish();
  assert.equal(live.stops,1);
  assert.equal(requests,1);
  release();
  await finished;
  assert.deepEqual(live.text,['gap1','gap2','gap3']);
});

test('aborting a final transcription suppresses late captions and queued recordings',async t=>{
  const live=await captureLongTurn(t);
  let release;
  globalThis.fetch.mock.mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
  await live.sample(0);await live.sample(80);await live.sample(730,false);
  await live.sample(1000);await live.sample(1080);
  const finished=live.finish();
  live.abort();
  await finished;
  release(Response.json({text:'stale'}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(globalThis.fetch.mock.callCount(),1);
  assert.deepEqual(live.text,[]);
  assert.deepEqual(live.errors,[]);
  assert.equal(live.stops,1);
});

for (const rate of [16000,44100,48000,96000]) {
  test('clicks do not open a turn or suppress a quiet word at '+rate+' Hz',async t=>{
    const spectrum={hz:900,rate,fill(samples,ms){
      // A 3 ms click just before the first poll appears in two overlapping
      // analyser windows. A pair of very short impulses follows later.
      const start=Math.round(ms*rate/1000)-samples.length;
      for (let i=0;i<samples.length;i++) {
        const at=(start+i)*1000/rate;
        samples[i]=(at>=76 && at<79 || at>=300 && at<300.2 || at>=380 && at<380.2)
          ? .75 : at>=1200 && at<1360 ? .009 : 0;
      }
    }};
    const live=await captureLongTurn(t,undefined,32000,spectrum);
    for (let ms=80;ms<=1200;ms+=80)await live.sample(ms);
    assert.deepEqual(live.activity,[]);
    assert.equal(live.uploads,0);
    for (let ms=1280;ms<=2240;ms+=80)await live.sample(ms);
    assert.deepEqual(live.text,['qism1']);
  });
}

test('a rejected click cannot make the following steady fan sound like speech',async t=>{
  const live=await captureLongTurn(t);
  let ms=0;
  for (const level of [175,128,...Array(28).fill(131),...Array(8).fill(128)]) {
    await live.sample(ms+=80,level);
  }
  assert.equal(live.uploads,0);
  assert.equal(live.activity.at(-1),false);
});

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

test('a blocked silent prime can be retried at camera start without another provider request',async t=>{
  let primed=0,played=0;
  class Audio {
    async play(){
      if(this.src.startsWith('data:')) {
        if(!primed++)throw new DOMException('blocked','NotAllowedError');
      } else {
        played++;
        this.onplaying(); this.onended();
      }
    }
    pause(){}
  }
  replace(t,globalThis,'Audio',Audio);
  const requests=t.mock.method(globalThis,'fetch',async()=>new Response(new Uint8Array(400)));
  t.after(releaseSpeech);
  prepareSpeech();
  await Promise.resolve();
  prepareSpeech();
  await speak('Toshkent');
  assert.equal(primed,2);
  assert.equal(played,1);
  assert.equal(requests.mock.callCount(),1);
});

function streamingFixture(t,{unsupported=false}={}) {
  const state={appends:[],plays:0,requests:0,cancels:0,metrics:[]};
  class Audio {
    constructor(){state.audio=this;this.currentTime=0;}
    play(){state.plays++;return Promise.resolve();}
    pause(){}
  }
  class Buffer extends EventTarget {
    appendBuffer(bytes){
      assert.ok(!this.updating,'append in progress');
      this.updating=true;
      state.appends.push(...bytes);
      queueMicrotask(()=>{
        this.updating=false;
        this.dispatchEvent(new Event('updateend'));
      });
    }
  }
  class MediaSource extends EventTarget {
    static isTypeSupported(type){return type==='audio/mpeg';}
    constructor(){
      super();
      queueMicrotask(()=>this.dispatchEvent(new Event('sourceopen')));
    }
    addSourceBuffer(){
      if(unsupported)throw new DOMException('codec not available','NotSupportedError');
      return new Buffer();
    }
    endOfStream(){state.complete=true;}
  }
  replace(t,globalThis,'Audio',Audio);
  replace(t,globalThis,'MediaSource',MediaSource);
  t.mock.method(URL,'createObjectURL',source=>{
    state.source=source;
    return 'blob:fixture';
  });
  t.mock.method(globalThis,'fetch',async()=>{
    state.requests++;
    return new Response(new ReadableStream({
      start(writer){state.writer=writer;writer.enqueue(Uint8Array.of(1,2));},
      cancel(){state.cancels++;}
    }),{headers:{'Content-Type':'audio/mpeg'}});
  });
  t.after(releaseSpeech);
  return state;
}
const flushVoice=()=>new Promise(resolve=>setImmediate(resolve));

test('stream starts on the first MP3 chunk, appends in order and caches only after playback',async t=>{
  const state=streamingFixture(t);
  let started=0;
  const pending=speak('Metro',()=>started++,null,null,null,m=>state.metrics.push(m));
  await flushVoice();
  assert.equal(state.plays,1);
  assert.deepEqual(state.appends,[1,2]);
  state.audio.onplaying();
  state.audio.onplaying(); // buffering can cause an extra event, not another word
  assert.equal(started,1);
  assert.equal(state.complete,undefined);
  const first=state.metrics.at(-1);
  assert.equal(first.streaming,true);
  assert.ok(first.requestMs<=first.firstByteMs && first.firstByteMs<=first.firstAudioMs);
  state.writer.enqueue(Uint8Array.of(3));
  state.writer.enqueue(Uint8Array.of(4,5));
  state.writer.close();
  await flushVoice();
  assert.deepEqual(state.appends,[1,2,3,4,5]);
  assert.equal(state.complete,true);
  state.audio.onended();
  await pending;
  assert.ok(state.metrics.at(-1).completeMs>=first.firstAudioMs);
  const replay=speak('Metro',null,null);
  assert.equal(state.requests,1);
  assert.equal(state.plays,2);
  assert.equal(state.source.size,5);
  state.audio.onended();
  await replay;
});

test('unsupported MP3 MediaSource retains all bytes and uses the same response',async t=>{
  const state=streamingFixture(t,{unsupported:true});
  const pending=speak('Salom');
  await flushVoice();
  assert.equal(state.plays,0);
  state.writer.enqueue(Uint8Array.of(3));
  state.writer.close();
  await flushVoice();
  assert.equal(state.requests,1);
  assert.equal(state.plays,1);
  assert.equal(state.source.size,3);
  state.audio.onended();
  await pending;
});

test('a network failure after playing does not repeat the word or cache a partial clip',async t=>{
  const state=streamingFixture(t);
  const pending=speak('Dunyo');
  await flushVoice();
  state.audio.onplaying();
  state.writer.error(new Error('connection lost'));
  await assert.rejects(pending,/Ovoz uzatish uzildi/);
  assert.equal(state.plays,1);
  assert.equal(state.requests,1);
  assert.equal(state.audio.onplaying,null);
  const next=speak('Dunyo');
  await flushVoice();
  assert.equal(state.requests,2);
  stopSpeech();
  await assert.rejects(next,{name:'AbortError'});
  assert.equal(state.cancels,1,'cancels the outstanding stream read');
});

test('the next request succeeds after a failed provider response without resending the failure',async t=>{
  const state=streamingFixture(t);
  globalThis.fetch.mock.mockImplementationOnce(async()=>Response.json({error:'sinov'},{status:503}));
  await assert.rejects(speak('Bozor'),{status:503});
  const next=speak('Kitob');
  await flushVoice();
  state.writer.close();
  await flushVoice();
  state.audio.onplaying();
  state.audio.onended();
  await next;
  assert.equal(globalThis.fetch.mock.callCount(),2);
  assert.equal(state.plays,1);
});

test('long captions keep sentences, words and emoji intact within the voice limit',()=>{
  const sentence='Salom '.repeat(119)+'gap.';
  const text=sentence+' '+'O‘zbekiston '.repeat(145).trim();
  const parts=speechParts(text);
  assert.equal(parts[0],sentence);
  assert.equal(parts.join(' '),text);
  assert.ok(parts.every(s=>s.length<=1000));
  const word='a'.repeat(999)+'😀';
  assert.deepEqual(speechParts(word),['a'.repeat(999),'😀']);
  assert.deepEqual(speechParts('  '),[]);
});

test('speech diagnostics require a loopback opt-in and emit only aggregate turn metrics',async t=>{
  const info=t.mock.method(console,'info',()=>{});
  replace(t,globalThis,'location',new URL('https://example.org/'));
  for (const [id,url] of [
    ['remote','https://example.org/?speechDebug=1'],
    ['off','http://127.0.0.1:4178/?speechDebug=0'],
    ['off2','http://localhost/'],
    ['camera','http://localhost/?cameraDebug=1'],
    ['speech','http://127.0.0.1:4178/?speechDebug=1']
  ]) {
    globalThis.location.href=url;
    const {speechTrace}=await import('./speech-diagnostics.js?'+id);
    assert.equal(!!speechTrace,id==='speech'||id==='camera');
    speechTrace?.end({peak:.2,lastVoice:600,started:50,continued:false,group:{text:['private']}},
      {samples:new Float32Array([0,.10563,-1,1]),sampleRate:16000},.003,1200,0,false);
  }
  assert.equal(info.mock.callCount(),2);
  const [tag,event,json]=info.mock.calls[0].arguments;
  assert.equal(tag,'[Imkon speech]');
  assert.equal(event,'end');
  assert.doesNotMatch(json,/private|10563/);
  assert.equal(JSON.parse(json).nearClipSamples,2);
  assert.equal(JSON.parse(json).pauseMs,600);
});

test('live speech checks align missing, extra and changed words without changing the transcript',async()=>{
  const {compareWords}=await import('./speech-alignment.js');
  assert.deepEqual(compareWords('O‘zbekiston go‘zal.',"o'zbekiston goʻzal!"),[]);
  assert.deepEqual(compareWords('Nima gap tuzukmisiz?','Nima gap tizimsiz?'),[['tuzukmisiz','tizimsiz']]);
  assert.deepEqual(compareWords('Bugun soat sakkiz yarimda','Bugun sakkiz yarimda ham'),[['soat',null],[null,'ham']]);
});

test('spoken half hours preserve the hour and Uzbek case suffixes',async()=>{
  const {expandSpokenClock}=await import('./uzbek-clock.js');
  assert.equal(expandSpokenClock('Bugun soat 8:30 da bozorga boraman.'),'Bugun soat sakkiz yarimda bozorga boraman.');
  assert.equal(expandSpokenClock('Soat 08:30, soat 11:30-dan yoki soat 23:30ga?'),'Soat sakkiz yarim, soat o‘n bir yarimdan yoki soat yigirma uch yarimga?');
  assert.equal(expandSpokenClock('soat 00:30-da va soat 20:30 daftarga yozildi'),'soat nol yarimda va soat yigirma yarim daftarga yozildi');
  assert.equal(expandSpokenClock('soat 19:30 ga'),'soat o‘n to‘qqiz yarimga');
});

test('clock expansion leaves ambiguous or unsupported expressions untouched',async()=>{
  const {expandSpokenClock}=await import('./uzbek-clock.js');
  for(const text of ['Hisob 8:30','8:30 da','soat 24:30','soat 8:03','soat 8:31 da',
    'soat 8:30:15','soat 8:30.125','soat 8:30–9:30','soat 8:30 da - 9:30 da','soat 8:30 dan 9:30 gacha',
    'https://a.uz/soat 8:30','mingsoat 8:30','soat 8:30gacha','30 000 so‘m']){
    assert.equal(expandSpokenClock(text),text);
  }
});

test('diagnostics report fused words separately from a wrong consonant',async()=>{
  const {compareWords}=await import('./speech-alignment.js');
  assert.deepEqual(compareWords('Nima gap, tuzukmisiz?','Nimag‘oq tuzuvmisiz.'),
    [['Nima gap',"Nimag'oq"],['tuzukmisiz','tuzuvmisiz']]);
  assert.deepEqual(compareWords('Bugun men boraman','Bugun ketaman'),[['men',null],['boraman','ketaman']]);
  assert.deepEqual(compareWords('Nima gap, tuzukmisiz?','Nima gap, tuzukmisiz?'),[]);
});

test('diagnostics compare time by value and grammatical case without masking mistakes',async()=>{
  const {compareWords}=await import('./speech-alignment.js');
  const prompt='Bugun soat sakkiz yarimda bozorga boraman.';
  const numeric='Bugun soat 8:30 da bozorga boraman.';
  assert.deepEqual(compareWords(prompt,numeric),[]);
  assert.deepEqual(compareWords(numeric,prompt),[]);
  for(const wrong of ['9:30 da','8:03 da','8:30 dan','8:30','8:31 da']) {
    assert.notDeepEqual(compareWords(prompt,numeric.replace('8:30 da',wrong)),[]);
  }
  assert.deepEqual(compareWords(prompt,numeric.replace('bozorga','maktabga')),[['bozorga','maktabga']]);
});

test('alternative transcription providers return their original text',async t=>{
  const raw='Nimag‘oq tuzuvmisiz.';
  t.mock.method(globalThis,'fetch',async()=>Response.json({text:raw}));
  assert.equal(await transcribe(new Blob(['speech'],{type:'audio/webm'})),raw);
});
