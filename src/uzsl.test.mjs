import test from 'node:test';
import assert from 'node:assert/strict';
import {preprocessSequence,selectPoints,decodePrediction,createSignCollector,SIGN_LABELS} from './uzsl.js';
const point={x:.5,y:.6,z:0};
const result=()=>({faceLandmarks:Array.from({length:468},()=>point),leftHandLandmarks:Array.from({length:21},()=>point),rightHandLandmarks:Array.from({length:21},()=>point)});
test('training input uses the expected point order and rejects malformed sequences',()=>{
 const r=result();r.leftHandLandmarks[0]={x:.2,y:.3};r.rightHandLandmarks[0]={x:.7,y:.8};
 const f=selectPoints(r);assert.equal(f.length,236);assert.ok(Math.abs(f[80]-.2)<1e-6);assert.ok(Math.abs(f[122]-.7)<1e-6);
 assert.throws(()=>preprocessSequence([f]));
 const output=preprocessSequence(Array.from({length:32},()=>f));assert.equal(output.length,32*708);assert.ok(output.every(Number.isFinite));
 for(let t=0;t<32;t++)assert.ok(output.slice(t*708+236,(t+1)*708).every(x=>x===0));
});
test('uncertain, tied and non-finite predictions produce no translated word',()=>{
 assert.equal(decodePrediction(new Float32Array(50)),null);
 const logits=new Float32Array(50);logits[0]=9;assert.equal(decodePrediction(logits).label,SIGN_LABELS[0]);
 logits[1]=9;assert.equal(decodePrediction(logits),null);logits[0]=NaN;assert.equal(decodePrediction(logits),null);
});
function signing(t, jitter = false) {
  const frame = result();
  frame.faceLandmarks[33] = {x:.42,y:.45};
  frame.faceLandmarks[263] = {x:.58,y:.45};
  frame.leftHandLandmarks = frame.leftHandLandmarks.map((p,i) => ({
    x:.3 + i*.002 + (jitter ? .001 : .12)*Math.sin(t/320), y:.65 + i*.001
  }));
  delete frame.rightHandLandmarks;
  return frame;
}
function rest() {
  const frame = signing(0); delete frame.leftHandLandmarks; return frame;
}
test('a fast, one-handed sign survives brief tracking loss and uses its full time span', () => {
  const collector = createSignCollector();
  const times = [0,45,90,135,180,225,270,360,430,530,610,710];
  for (const t of times) {
    if (t === 270) collector.push(rest(), 250);
    collector.push(signing(t), t);
  }
  collector.push(rest(), 770);
  const clip = collector.push(rest(), 1120);
  assert.equal(clip.sequence.length, 32);
  assert.deepEqual(clip.sequence[0], selectPoints(signing(0)));
  assert.deepEqual(clip.sequence.at(-1), selectPoints(signing(710)));
  assert.ok(preprocessSequence(clip.sequence).every(Number.isFinite));
  assert.equal(collector.push(signing(1200), 1200).phase, 'capturing');
});
test('a held pose, a short glimpse, loss of face or a long camera gap cannot produce a word', () => {
  const collector = createSignCollector();
  for (let t=0;t<1900;t+=80) collector.push(signing(t,true),t);
  collector.push(rest(), 1940);
  assert.equal(collector.push(rest(),2300).phase,'still');
  collector.push(signing(0),2400); collector.push(rest(),2500);
  assert.equal(collector.push(rest(),2840).phase,'short');
  for (let t=3000;t<3600;t+=60) collector.push(signing(t),t);
  collector.push({},3600); collector.push({},4000);
  assert.equal(collector.push(signing(0),4050).elapsed,0);
  assert.equal(collector.push(signing(0),4650).elapsed,0);
});
test('a long sign emits once, review can wait, and a new sign requires release', () => {
  const collector = createSignCollector();
  let output;
  for (let t=0;t<=2400;t+=80) output = collector.push(signing(t),t);
  assert.equal(output.sequence.length,32);
  assert.equal(collector.push(signing(2500),2500).phase,'release');
  collector.push({},2600); collector.push({},3000);
  assert.equal(collector.push(signing(3100),3100).phase,'release');
  collector.push(rest(),3200,true); collector.push(rest(),3560,true);
  assert.equal(collector.push(signing(3600),3600,true).phase,'release');
  assert.equal(collector.push(signing(3650),3650).elapsed,0);
});

test('live signers can separate two words by holding their hands in view', () => {
  const c=createSignCollector(), detections=[];
  function observe(at, pose) {
    const value=c.push(signing(pose),at,false,true);
    if (value.sequence) detections.push(value);
  }
  for(let t=0;t<640;t+=40) observe(t,0);
  assert.equal(detections.length,0);
  for(let t=640;t<1560;t+=40) observe(t,t-640);
  for(let t=1560;t<2440;t+=40) observe(t,920);
  assert.equal(detections.length,1);
  for(let t=2440;t<3400;t+=40) observe(t,920+t-2440);
  for(let t=3400;t<4600;t+=40) observe(t,1880);
  assert.equal(detections.length,2);
  assert.ok(detections[1].start>detections[0].end);
  assert.ok(detections.every(clip=>clip.sequence.length===32));
});

test('slow live cameras preserve aspect ratio, file analysis and smaller frames stay native',async t=>{
  const {captureBitmap}=await import('./uzsl-runtime.js');
  const previous=Object.getOwnPropertyDescriptor(globalThis,'createImageBitmap');
  t.after(()=>{
    if(previous)Object.defineProperty(globalThis,'createImageBitmap',previous);
    else delete globalThis.createImageBitmap;
  });
  globalThis.createImageBitmap=async (frame,options)=>options||frame;
  const camera={videoWidth:640,videoHeight:360},small={videoWidth:320,videoHeight:240};
  assert.equal(await captureBitmap(camera),camera);
  assert.equal(await captureBitmap(small,true),small);
  assert.deepEqual(await captureBitmap(camera,true),{resizeWidth:448,resizeHeight:252,resizeQuality:'low'});
  assert.deepEqual(await captureBitmap({videoWidth:480,videoHeight:640},true),{resizeWidth:336,resizeHeight:448,resizeQuality:'low'});
  globalThis.createImageBitmap=async (frame,options)=>{
    if(options)throw new TypeError('Unsupported resize');
    return frame;
  };
  assert.equal(await captureBitmap(camera,true),camera);
});

test('a slow camera can finish on its eighth observation without repeating the sign', () => {
  for (const step of [400,450,500]) {
    const c=createSignCollector();
    for (let i=0;i<7;i++) assert.equal(c.push(signing(step*i),step*i,false,true).phase,'capturing');
    const clip=c.push(signing(step*7),step*7,false,true);
    assert.equal(clip.elapsed,step*7);
    assert.equal(clip.sequence.length,32);
    assert.deepEqual(clip.sequence.at(-1),selectPoints(signing(step*7)));
    assert.equal(c.push(signing(step*8),step*8,false,true).phase,'release');
  }
  const short=createSignCollector();
  for (let i=0;i<7;i++) short.push(signing(i*120),400*i);
  short.push(rest(),2800);
  assert.equal(short.push(rest(),3200).phase,'short');
});

test('a visible pause keeps just enough real observations without turning a held pose into a word', () => {
  const c=createSignCollector(), detected=[];
  for(let i=0;i<=14;i++) {
    const it=c.push(signing(Math.min(4,i)*90),i*100,false,true);
    if(it.sequence)detected.push(it);
  }
  assert.equal(detected.length,1);
  assert.equal(detected[0].end,700);
  assert.deepEqual(detected[0].sequence.at(-1),selectPoints(signing(360)));
  c.reset();
  for(let i=0;i<20;i++) assert.equal(c.push(signing(i*90,true),i*100,false,true).sequence,undefined);
});

test('camera uses media timestamps and skips duplicate presentations, including on fallback',async()=>{
  const {cameraFrames}=await import('./camera-frames.js');
  const frames=cameraFrames(),video={currentTime:2};
  assert.equal(frames.next(video,{mediaTime:1,presentedFrames:1}).time,1000);
  assert.equal(frames.next(video,{mediaTime:1.05,presentedFrames:1}),undefined);
  assert.equal(frames.next(video,{mediaTime:1,presentedFrames:2}),undefined);
  assert.equal(frames.next(video,{mediaTime:.9,presentedFrames:3}),undefined);
  assert.equal(frames.next(video,{mediaTime:1.1,presentedFrames:4}).time,1100);
  frames.clear();
  assert.equal(frames.next(video).time,2000);
  assert.equal(frames.next(video),undefined);
  video.currentTime=2.034;
  assert.equal(frames.next(video).frame,video);
});

test('video callbacks keep just the latest presentation while one analysis is in flight',async t=>{
  const {watchFrames}=await import('./camera-frames.js');
  let cb,resolve,id=0,cancelled,active=true;
  const video={readyState:4,requestVideoFrameCallback(fn){cb=fn;return ++id;},
    cancelVideoFrameCallback(n){cancelled=n;}};
  const times=[];
  const watcher=watchFrames(video,({time})=>{
    times.push(time);return new Promise(r=>{resolve=r;});
  },()=>active,()=>assert.fail('unexpected stall'));
  t.after(()=>watcher.stop());
  const tick=n=>cb(0,{mediaTime:n*.05,presentedFrames:n});
  tick(1);tick(2);tick(3);tick(4);
  assert.deepEqual(times,[50]);
  resolve();await Promise.resolve();
  assert.deepEqual(times,[50,200]);
  tick(5);watcher.clear();resolve();await Promise.resolve();
  active=false;tick(6);
  assert.deepEqual(times,[50,200]);
  watcher.stop();
  assert.equal(cancelled,id);
});

test('camera dictionary retains alternate movements and refuses to speak a template guess on its own',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {cameraDictionary,reconcileCameraWord}=await import('./camera-dictionary.js');
  const {confirmForConversation}=await import('./sign-playback.js');
  const labels=JSON.parse(await readFile(new URL('../public/vision/uzsl-bigru-labels.json',import.meta.url)));
  const bytes=await readFile(new URL('../public/vision/sign-motion/camera-v1.bin',import.meta.url));
  const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  const refs=new Int16Array(data),ids=[];
  const width=1+24*24;
  assert.equal(refs.length,width*1556);
  for(let p=0;p<refs.length;p+=width)ids.push(refs[p]);
  assert.equal(new Set(ids).size,1456);
  const search=cameraDictionary(data,labels);
  assert.equal(search([new Float32Array(300).fill(NaN)]),null);
  assert.equal(search([new Float32Array(300)]),null);
  const bazaar=labels.indexOf('Bozor');
  assert.notEqual(ids.indexOf(bazaar),ids.lastIndexOf(bazaar));
  for(const row of [ids.indexOf(bazaar),ids.lastIndexOf(bazaar)]){
    const xy=new Int16Array(24);
    const body=Array.from({length:24},(_,t)=>{
      const frame=new Float32Array(300).fill(NaN);
      for(let i=0;i<24;i++){
        xy[i]+=refs[width*row+1+t*24+i];
        const joint=Math.floor(i/12)*21+4*Math.floor((i%12)/2);
        frame[132+3*joint+i%2]=xy[i]/1024;
      }
      return frame;
    });
    assert.equal(search(body)?.text,'Bozor');
  }
  const ref={text:'Bozor',distance:.06};
  assert.equal(reconcileCameraWord(null,ref).reviewOnly,true);
  assert.equal(reconcileCameraWord(null,{...ref,distance:.1}),null);
  const conflicting=reconcileCameraWord({text:'Metro',score:.999,agreed:true},ref);
  const clip={body:Array(32),sequence:Array(32)};
  const signal=new AbortController().signal;
  assert.equal(await confirmForConversation(async()=>conflicting,conflicting,clip,signal),false);
  const correct=reconcileCameraWord({text:'bozor',score:.99},ref);
  assert.equal(await confirmForConversation(async()=>correct,correct,clip,signal),true);
  assert.equal(await confirmForConversation(async()=>conflicting,correct,clip,signal),false);
});

test('portrait, 4:3 and cropped cameras give the same shoulder-relative motion as 16:9',async t=>{
  const {bodyPoints}=await import('./uzsl-wide.js');
  const {liveFraming}=await import('./uzsl-runtime.js');
  const previous=globalThis.document;
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document;});
  globalThis.document={createElement:()=>({getContext:()=>({
    canvas:{},drawImage(){},getImageData:()=>({data:[128,128,128,255]})
  })})};
  // Project a fixed subject with slightly tilted shoulders, keeping pixel
  // distances constant while the camera rotates or crops the field of view.
  function project(width,height,box={x:0,y:0,w:width,h:height}) {
    const joint=(x,y)=>({x:(width/2+x-box.x)/box.w,y:(height/2+y-box.y)/box.h,z:12/box.w,visibility:.9});
    const poseLandmarks=Array.from({length:33},()=>joint(0,15));
    poseLandmarks[11]=joint(-55,-7);poseLandmarks[12]=joint(55,7);
    return {poseLandmarks,faceLandmarks:Array.from({length:468},()=>joint(0,-78)),
      leftHandLandmarks:Array.from({length:21},(_,i)=>joint(-44+i,-32-i)),
      rightHandLandmarks:Array.from({length:21},(_,i)=>joint(40-i,62+i))};
  }
  const reference=bodyPoints(project(1280,720));
  for(const frameAspect of [0,NaN,Infinity,-1]){
    assert.deepEqual(bodyPoints({...project(1280,720),frameAspect}),reference);
  }
  const camera=liveFraming();
  for(const [width,height] of [[1280,720],[960,720],[720,1280]]) {
    for(let i=0;i<3;i++) {
      camera.prepare({videoWidth:width,videoHeight:height},i===2);
      if(i===2)assert.ok(camera.region);
      const result=camera.complete(project(width,height,camera.region??undefined));
      assert.equal(result.frameAspect,width/height);
      const preview=selectPoints(result);
      const input=bodyPoints(result);
      assert.deepEqual(selectPoints(result),preview);
      assert.ok(input.every((v,i)=>Math.abs(v-reference[i])<1e-6));
    }
  }
});

test('UzSLR references only corroborate a matching confident model on both windows',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {uzslrMotion}=await import('./uzslr-motion.js');
  const {signText}=await import('./uzsl.js');
  const {uzslrCameraVerifier,cameraEvidence}=await import('./camera-dictionary.js');
  const {confirmForConversation}=await import('./sign-playback.js');
  const bytes=await readFile(new URL('../public/vision/sign-motion/uzslr-camera.bin',import.meta.url));
  const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  const raw=new Int16Array(data),labels=Object.keys(uzslrMotion);
  assert.equal(labels.length,38);
  assert.equal(raw.length,38*24*24);
  assert.throws(()=>uzslrCameraVerifier(data.slice(2)));
  assert.throws(()=>uzslrCameraVerifier(new ArrayBuffer(data.byteLength)));
  const verify=uzslrCameraVerifier(data),noMatch=()=>null;
  const signal=new AbortController().signal;
  function clip(id){
    const body=Array.from({length:32},(_,t)=>{
      const frame=new Float32Array(300).fill(NaN);
      const start=(id*24+Math.round(t*23/31))*24;
      for(let i=0;i<24;i++){
        const joint=Math.floor(i/12)*21+4*Math.floor((i%12)/2);
        frame[132+3*joint+i%2]=raw[start+i]/1024;
      }
      return frame;
    });
    return {body,sequence:Array(32)};
  }
  for(const [id,label] of labels.entries()){
    const word={label,text:signText(label),score:.99};
    const candidate={uzslr:word,combined:word,bigru:null};
    const input=clip(id);
    const predict=async(_,body)=>cameraEvidence(candidate,body,noMatch,verify);
    const first=await predict(null,input.body);
    assert.equal(first.reference,true,label);
    assert.equal(await confirmForConversation(predict,first,input,signal),true,label);
  }
  const input=clip(0),word={label:labels[0],text:signText(labels[0]),score:.99};
  const candidate={combined:word,uzslr:word,bigru:null};
  assert.equal(verify(word,clip(1).body),false);
  assert.equal(verify(word,Array(32).fill(new Float32Array(300).fill(NaN))),false);
  assert.equal(cameraEvidence({combined:null},input.body,noMatch,verify),null);
  assert.equal(cameraEvidence(candidate,input.body,undefined,verify).reference,undefined);
  assert.equal(cameraEvidence(candidate,input.body,noMatch,undefined).reference,undefined);
  const conflicting={text:'Bozor',score:.90};
  assert.equal(cameraEvidence({...candidate,bigru:conflicting},input.body,noMatch,verify).reference,undefined);
  const conflict=cameraEvidence(candidate,input.body,()=>conflicting,verify);
  assert.equal(conflict.reviewOnly,true);
  assert.equal(conflict.reference,undefined);
  const first=cameraEvidence(candidate,input.body,noMatch,verify);
  for(const change of [{score:.94},{score:NaN},{reviewOnly:true},{text:'Bozor'}]){
    const weak={...word,...change};
    const second=cameraEvidence({combined:weak,uzslr:weak},input.body,noMatch,verify);
    assert.equal(second.reference,undefined);
    assert.equal(await confirmForConversation(async()=>second,first,input,signal),false);
  }
});

test('continuous camera never locks on an uninterrupted stream and skips false rest starts',()=>{
  const c=createSignCollector({continuous:true}),clips=[];
  for(let t=0;t<7200;t+=80) {
    const frame=signing(t);
    // A circle, not a one-axis reversal with a stationary turning point.
    for(const joint of frame.leftHandLandmarks)joint.y+=.12*Math.cos(t/320);
    const clip=c.push(frame,t,false,true);
    if(clip.sequence)clips.push(clip);
    assert.notEqual(clip.phase,'release');
  }
  assert.ok(clips.length>=3);
  assert.ok(clips[1].start<clips[0].end);
  assert.ok(clips[1].start>=clips[0].end-300);
});

test('confirmed signs go directly to the queue, suppressing only the same movement',async()=>{
  const {createSignTurn}=await import('./sign-turn.js');
  const spoken=[];
  const turn=createSignTurn(text=>spoken.push(text));
  assert.equal(turn.verified('kitob',{start:0,end:1000,movement:1},1),true);
  assert.deepEqual(spoken,['kitob']);
  assert.equal(turn.verified('kitob',{start:800,end:1700,movement:1},1),false);
  assert.equal(turn.verified('Kitob',{start:2300,end:4000,movement:1},1),false);
  assert.equal(turn.verified('kitob',{start:4300,end:5100,movement:2},1),true);
  assert.equal(turn.verified('ochish',{start:5000,end:6100,movement:2},1),true);
  assert.equal(turn.verified('metro',{start:2400,end:5100,movement:1},1),false);
  turn.reset();
  assert.deepEqual(spoken,['kitob','kitob','ochish']);
});

test('only consistent growing early windows can start automatic confirmation',async()=>{
  const {createSignTurn}=await import('./sign-turn.js');
  const turn=createSignTurn(assert.fail);
  const stable=(label,end,score=.98,epoch=1)=>turn.stable({label,score},{probe:true,start:0,end},epoch);
  assert.equal(stable('a',400),false);
  assert.equal(stable('b',700),false);
  assert.equal(stable('b',700),false);
  assert.equal(stable('b',1000,.92),false);
  assert.equal(stable('b',1300),false);
  assert.equal(stable('b',1600),true);
  assert.equal(stable('b',1900,.99,2),false);
});

test('live probes retain real chronological inputs, no frame padding during a dropout',async()=>{
  const {normalizeTiming}=await import('./uzsl-inference.js');
  const {confirmForConversation}=await import('./sign-playback.js');
  const c=createSignCollector({continuous:true,live:true}), ranges=[];
  for(let i=0;i<26;i++) {
    const t=i*60;
    const clip=c.push(i===5?rest():signing(t),t,false,false,true);
    assert.ok(c.push(signing(t),t,false,false,true).ignored);
    if(clip.sequence)ranges.push(clip);
  }
  const clip=ranges[0];
  assert.ok(clip.probe && ranges.length>=3);
  assert.equal(clip.sequence.length,8);
  assert.deepEqual(clip.times,[0,60,120,180,240,360,420,480]);
  const input=normalizeTiming(clip.sequence,clip.body,clip.times);
  assert.equal(input.sequence.length,32);
  assert.deepEqual(input.sequence.at(-1),clip.sequence.at(-1));
  assert.equal(new Set(input.sequence).size,32);
  assert.ok(preprocessSequence(input.sequence).every(Number.isFinite));
  assert.throws(()=>normalizeTiming(clip.sequence,clip.body,clip.times.toReversed()));
  const value={text:'metro',score:.99,agreed:true};
  assert.ok(await confirmForConversation(async(s,b,times)=>{
    assert.deepEqual(times,clip.times.slice(1,-1));
    assert.deepEqual(s,clip.sequence.slice(1,-1));
    assert.deepEqual(b,clip.body.slice(1,-1));
    return value;
  },value,clip,new AbortController().signal));
  const series=Array.from({length:40},(_,i)=>i);
  const indexes=normalizeTiming(series,series,series.map(i=>i**2)).sequence;
  assert.equal(new Set(indexes).size,32);
  assert.equal(indexes[0],0);
  assert.equal(indexes.at(-1),39);
});

test('fast hand tracking keeps anatomical sides on an unmirrored stream and does not reuse absent hands',async()=>{
  const {attachHands}=await import('./hand-tracking.js');
  const left=Array(21).fill({x:.8,y:.3,z:0}),right=Array(21).fill({x:.2,y:.3,z:0}),anchor={faceLandmarks:[{}],leftHandLandmarks:left,rightHandLandmarks:right};
  const names=['Right','Left'].map(categoryName=>[{categoryName,score:.99}]);
  const f=attachHands(anchor,{landmarks:[right,left],handedness:names});
  assert.equal(f.leftHandLandmarks,left);
  assert.equal(f.rightHandLandmarks,right);
  // Crossing the centre line must not switch a confident anatomical label.
  const crossed=attachHands(anchor,{landmarks:[left,right],handedness:names},f);
  assert.equal(crossed.rightHandLandmarks,left);
  assert.equal(crossed.leftHandLandmarks,right);
  const next=attachHands(anchor,{landmarks:[left]},f);
  assert.equal(next.leftHandLandmarks,left);
  assert.equal(next.rightHandLandmarks,undefined);
  assert.equal(attachHands(anchor,{},f).leftHandLandmarks,undefined);
});

test('a hand-task wrist with visibility zero is still usable for a brief ambiguous label', async()=>{
  const {attachHands}=await import('./hand-tracking.js');
  const hand=x=>Array.from({length:21},(_,i)=>({x:x+i*.001,y:.4,z:-.05,visibility:0}));
  const previous={leftHandLandmarks:hand(.81),rightHandLandmarks:hand(.2)};
  const one=hand(.79);
  const fast=attachHands({},{landmarks:[one],handedness:[[{categoryName:'Right',score:.51}]]},previous);
  assert.equal(fast.leftHandLandmarks,one);
  assert.equal(fast.rightHandLandmarks,undefined);
  const observation={...fast,poseLandmarks:Array.from({length:33},()=>({x:.5,y:.5,z:0,visibility:.9}))};
  observation.poseLandmarks[11].x=.7;
  observation.poseLandmarks[12].x=.3;
  const {bodyPoints,wideInput}=await import('./uzsl-wide.js');
  const raw=bodyPoints(observation), faceHand=selectPoints(fast);
  assert.equal(faceHand[80],Math.fround(one[0].x));
  assert.equal(faceHand[122],0);
  assert.equal(raw[134],Math.fround(-.125));
  assert.ok(raw.slice(195,258).every(Number.isNaN));
  const input=wideInput([raw,raw]);
  assert.equal(input.length,60*600);
  assert.ok(input.every(Number.isFinite));
  assert.equal(input[195],0);
  assert.equal(input[600+300+132],0);
});

test('invalid or weak pose wrist does not displace a detected hand',async()=>{
  const {attachHands}=await import('./hand-tracking.js');
  const poseLandmarks=[];
  poseLandmarks[15]={x:.3,y:.3,visibility:.2};
  poseLandmarks[16]={x:NaN,y:.8,visibility:1};
  const hand=Array(21).fill({x:.3,y:.3,z:0});
  const frame=attachHands({poseLandmarks},{landmarks:[hand],handedness:[[{categoryName:'Left',score:.99}]]});
  assert.equal(frame.leftHandLandmarks,hand);
  assert.equal(frame.rightHandLandmarks,undefined);
});

test('a queued lower-resolution camera copy keeps the same physical crop as the preview',async t=>{
  const {liveFraming}=await import('./uzsl-runtime.js');
  const old=globalThis.document,calls=[];
  globalThis.document={createElement:()=>({getContext:()=>({
    canvas:{},drawImage(...args){calls.push(args);},getImageData:()=>({data:[200,200,200,255]})
  })})};
  t.after(()=>{if(old)globalThis.document=old;else delete globalThis.document;});
  const tracking=liveFraming();
  const original={videoWidth:1280,videoHeight:720};
  for(let i=0;i<2;i++){
    tracking.prepare(original,true);
    const poseLandmarks=[];
    poseLandmarks[11]={x:.56,y:.4};poseLandmarks[12]={x:.44,y:.4};
    tracking.complete({poseLandmarks,faceLandmarks:[{},{x:.5,y:.2}]});
  }
  const box=tracking.region;
  assert.ok(box);
  const frame={width:512,height:288,captureWidth:1280,captureHeight:720};
  tracking.prepare(frame,true);
  assert.equal(tracking.region,box);
  assert.deepEqual(calls.at(-1).slice(1,5),[box.x*.4,box.y*.4,box.w*.4,box.h*.4]);
  const point={x:.5,y:.5,z:.03};
  const r=tracking.complete({leftHandLandmarks:[point]});
  assert.equal(point.x,(box.x+.5*box.w)/1280);
  assert.equal(r.frameAspect,1280/720);
});

test('model diagnostics preserve the exact tensor contract, ranking and rejection',async()=>{
  const {classifyClip}=await import('./uzsl-inference.js');
  const {bodyPoints}=await import('./uzsl-wide.js');
  const source=Array.from({length:32},(_,i)=>signing(i*80));
  const frames=source.map(selectPoints),body=source.map(bodyPoints);
  class Tensor {
    constructor(type,data,dims) {
      assert.equal(type,'float32');
      assert.equal(data.length,dims.reduce((a,b)=>a*b,1));
      assert.ok(data.every(Number.isFinite));
      Object.assign(this,{data,dims});
    }
  }
  const sessions=['landmarks','body'].map((key,i)=>({async run(input){
    assert.deepEqual(Object.keys(input),[key]);
    assert.deepEqual(input[key].dims,i?[1,60,600]:[1,32,708]);
    const data=new Float32Array(i?1456:50);
    if(!i)data[16]=12;
    return {logits:{data,dims:[1,data.length]}};
  }}));
  const labels=Array.from({length:1456},(_,i)=>String(i));
  const diagnostic={narrow:{},broad:{}};
  const predict=debug=>classifyClip({Tensor},sessions,labels,frames,body,debug);
  const withDebug=await predict(diagnostic);
  assert.deepEqual(await predict(),withDebug);
  assert.equal(withDebug.combined.text,'kitob');
  assert.equal(diagnostic.narrow.top5.length,5);
  assert.equal(diagnostic.narrow.top5[0].logit,12);
  assert.equal(diagnostic.narrow.top5[0].index,16);
  assert.ok(Math.abs(diagnostic.narrow.top5[0].score-1/(1+49*Math.exp(-12)))<1e-7);
  assert.equal(diagnostic.broad.reason,'below-threshold');
  assert.deepEqual(diagnostic.broad.output,[1,1456]);
  assert.ok(diagnostic.narrow.finite&&diagnostic.broad.finite);
});

test('diagnostics count repeated video samples and record reset causes without changing decisions',()=>{
  const reports=[];
  const collector=createSignCollector({diagnose:(event,data)=>reports.push({event,data})});
  for(let i=0;i<10;i++)collector.push(signing(i*100),i*100);
  collector.push(rest(),1000);
  const clip=collector.push(rest(),1370);
  assert.equal(clip.sequence.length,32);
  const stats=reports.find(r=>r.event==='clip').data;
  assert.equal(stats.raw,10);assert.equal(stats.repeated,22);
  collector.push(signing(2000),2000);
  assert.ok(reports.some(r=>r.data.reset==='frame-gap'));
  assert.ok(!JSON.stringify(reports).includes('landmarks'));
});

test('inspector requires loopback and explicit opt-in, and never exports raw points',async t=>{
  const old=globalThis.location;
  t.after(()=>{if(old)globalThis.location=old;else delete globalThis.location;});
  for(const [url,enabled] of [['https://example.org/?cameraDebug=1',false],['http://127.0.0.1:4178/',false],
    ['http://localhost:4178/?cameraDebug=1',true]]){
    globalThis.location=new URL(url);
    const {cameraInspector,cameraDebug}=await import('./camera-diagnostics.js?test='+encodeURIComponent(url));
    assert.equal(cameraDebug,enabled);
    const el={},report=cameraInspector(el);
    if(!enabled){assert.equal(report,undefined);continue;}
    const frame=signing(370);
    frame.leftHandLandmarks=frame.leftHandLandmarks.map(p=>({...p,z:.1,visibility:0}));
    report('frame',{result:frame,time:0,lag:25,phase:'capturing'});
    report('checking',true);
    report('decision',{accepted:false,reason:'no-candidate'});
    const state=JSON.parse(el.textContent);
    assert.equal(state.camera.left.xyz,21);
    assert.equal(state.camera.left.visibility,null);
    assert.equal(state.counts.rejected,1);
    assert.equal(state.checking,false);
    assert.equal(state.counts.missingRight,1);
    assert.doesNotMatch(el.textContent,/Landmarks|token|api.key|session/i);
  }
});

test('recover a lost second hand only when fresh Holistic samples can keep pace',async()=>{
  const {recoverHands}=await import('./uzsl-runtime.js');
  const both=result(),one=signing(50);
  assert.equal(recoverHands(both,one,150),true);
  assert.equal(recoverHands(both,rest(),200),true);
  assert.equal(recoverHands(both,both,150),false);
  assert.equal(recoverHands(one,one,150),false);
  assert.equal(recoverHands(both,one,480),false);
});

test('automatic verification distinguishes weak center from a different center label',async()=>{
  const {confirmForConversation}=await import('./sign-playback.js');
  const clip={sequence:Array(32),body:Array(32)},value={score:.99,text:'metro',agreed:true};
  const signal=new AbortController().signal,reasons=[];
  for(const other of [{score:.8},{text:'kitob'}]){
    assert.equal(await confirmForConversation(async()=>({...value,...other}),value,clip,signal,
      reason=>reasons.push(reason)),false);
  }
  assert.deepEqual(reasons,['center-unconfirmed','label-mismatch']);
});

test('a slow startup uses Holistic Lite before starting a separate hand worker',async t=>{
  const {createUzslEngine}=await import('./uzsl-runtime.js');
  const workers=[],lite=[],samples=[];
  let time=0,latency=0;
  t.mock.method(performance,'now',()=>time);
  function stub(name,value){
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];});
  }
  stub('OffscreenCanvas',class {});
  stub('createImageBitmap',async()=>({close(){}}));
  stub('Worker',class {
    constructor(path){this.path=String(path);workers.push(this);}
    postMessage(data){
      let value=true;
      if(data.image){
        if(this.path.includes('holistic')){
          lite.push(data.useLite);
          time+=latency;
          value=result();
        } else value={landmarks:[],handedness:[]};
      }
      queueMicrotask(()=>this.onmessage({data:{value}}));
    }
    terminate(){this.closed=true;}
  });
  const engine=await createUzslEngine(frame=>samples.push(frame),new AbortController().signal,true);
  try {
    for(latency of [610,146,165,315,324,310])await engine.track({},true,false);
    assert.equal(workers.length,2);
    assert.deepEqual(lite,[true,false,false,false,false,false]);
    assert.equal(samples.length,6);
    latency=1300;
    await engine.track({},true,true);
    assert.equal(workers.length,3);
    assert.match(workers.at(-1).path,/hand-track/);
    // A completed 1.3 s body pass must not force another blocking pass.
    latency=160;
    await engine.track({},true,true);
    assert.equal(samples.length,8);
    assert.equal(samples.at(-1).leftHandLandmarks.length,21,'simultaneous Holistic wins over an empty hand pass');
    assert.equal(samples.at(-1).rightHandLandmarks.length,21);
    assert.equal(samples.at(-1).faceLandmarks.length,468);
    time+=100;
    await engine.track({},true,true);
    assert.equal(samples.length,9);
    assert.equal(samples.at(-1).faceLandmarks.length,468);
  } finally {await engine.close();}
  assert.ok(workers.every(worker=>worker.closed));
});

test('continuous capture keeps a single missed hand frame at 4 FPS but still resets after a stall',()=>{
  const c=createSignCollector({continuous:true});
  for(let i=0;i<5;i++)c.push(signing(i*90),i*240,false,true);
  c.push(rest(),1200,false,true);
  const next=c.push(signing(900),1440,false,true);
  assert.equal(next.phase,'capturing');
  assert.equal(next.elapsed,1440);
  c.push(signing(1050),1680,false,true);
  c.push(signing(1200),1920,false,true);
  c.push(rest(),2160,false,true);
  const clip=c.push(rest(),2400,false,true);
  assert.equal(clip.sequence.length,32);
  assert.equal(clip.start,0);
  assert.equal(clip.end,1920);
  c.push(signing(0),2600,false,true);
  assert.equal(c.push(signing(150),3150,false,true).elapsed,0);
});

test('two similar frames during a slow reversal cannot finish a live sign',()=>{
  const c=createSignCollector({continuous:true});
  for(let i=0;i<5;i++)c.push(signing(i*220),i*350,false,true);
  assert.equal(c.push(signing(880),1750,false,true).phase,'capturing');
  assert.equal(c.push(signing(1150),2100,false,true).elapsed,2100);
});

test('six live samples can finish with two real end-pose frames, never synthetic padding',()=>{
  const c=createSignCollector({continuous:true});
  function pose(i) {
    const frame=signing(0);
    for (const joint of frame.leftHandLandmarks) joint.x+=Math.min(i,3)*.05;
    return frame;
  }
  for(let i=0;i<6;i++){
    const clip=c.push(pose(i),i*195,false,true);
    assert.equal(clip.phase,'capturing');
    assert.equal(clip.sequence,undefined);
  }
  assert.equal(c.push(pose(3),1170,false,true).phase,'capturing');
  const complete=c.push(pose(3),1365,false,true);
  assert.equal(complete.end,1365);
  assert.equal(complete.sequence.length,32);
  assert.equal(new Set(complete.sequence).size,8);
  assert.equal(c.push(pose(3),1560,false,true).phase,'rest');
  c.reset();
  for(let i=0;i<6;i++)c.push(pose(i),i*195,false,true);
  assert.equal(c.push(pose(0),1170,false,true).phase,'short');
  assert.equal(c.push(pose(1),1365,false,true).elapsed,195);
});

test('waking a suspended event loop allows fresh frames; a real camera stall still times out',async t=>{
  const {watchFrames}=await import('./camera-frames.js');
  let now=0,stalls=0,tick;
  t.mock.method(performance,'now',()=>now);
  t.mock.method(globalThis,'setInterval',fn=>{tick=fn;return 0;});
  const video={requestVideoFrameCallback(){return 0;},cancelVideoFrameCallback(){}};
  const watcher=watchFrames(video,assert.fail,()=>true,()=>stalls++);
  t.after(()=>watcher.stop());
  now=3600000;tick();
  assert.equal(stalls,0);
  for(let i=0;i<11;i++){now+=1000;tick();}
  assert.equal(stalls,1);
});

test('a long live movement keeps its prefix until confirmed then consumes only those observations',()=>{
  const c=createSignCollector({continuous:true,live:true});
  let rolling,expanded;
  for(let i=0;i<=34;i++){
    const value=c.push(signing(i*80),i*80,false,false,true);
    if(value.rolling)rolling=value;
    if(value.probe && value.end>2400)expanded=value;
  }
  assert.equal(rolling.start,0);
  assert.equal(expanded.start,0);
  assert.ok(expanded.end>rolling.end);
  c.advance(rolling);
  const next=c.push(signing(2800),2800,false,false,true);
  assert.equal(next.phase,'capturing');
  assert.equal(next.elapsed,480);
});

test('an early confirmation survives a brief turning point but a genuine rest allows repetition',()=>{
  function run(hold){
    const c=createSignCollector({continuous:true,live:true});
    const moving=step=>{
      const r=signing(step*90);
      for(const p of r.leftHandLandmarks)p.y+=.1*Math.cos(step*90/320);
      return r;
    };
    let first,last,endpoint;
    for(let i=0;i<18;i++){
      const clip=c.push(moving(i),i*100,false,true,true);
      if(!first && clip.probe){first=clip;c.advance(first);}
    }
    for(let i=0;i<hold;i++){
      const clip=c.push(moving(17),1800+i*100,false,true,true);
      if(clip.sequence&&!clip.probe)endpoint=clip;
    }
    for(let i=0;i<12;i++){
      const next=c.push(moving(18+i),1800+(hold+i)*100,false,true,true);
      if(next.probe)last=next;
    }
    assert.equal(endpoint.movement,first.movement);
    return first.movement===last.movement;
  }
  assert.equal(run(4),true);
  assert.equal(run(9),false);
});

test('rolling camera searches have a bounded recent view without erasing a slow prefix',()=>{
  const c=createSignCollector({continuous:true,live:true});
  const windows=[];
  for(let t=0;t<=4800;t+=80){
    const clip=c.push(signing(t),t,false,false,false);
    if(clip.rolling)windows.push(clip);
  }
  assert.deepEqual(windows.map(x=>x.end),[2400,3600,4800]);
  assert.equal(windows.at(-1).start,0);
  assert.equal(windows.at(-1).recent.start,2400);
  assert.equal(windows.at(-1).recent.end,4800);
  assert.equal(windows.at(-1).recent.sequence.length,31);
});
