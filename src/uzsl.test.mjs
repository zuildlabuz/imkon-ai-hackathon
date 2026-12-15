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

test('slow inference retains a bounded burst in media time and drops stale or hidden frames',async t=>{
  const {cameraFrames}=await import('./camera-frames.js');
  const previous=globalThis.document;
  const seen=[];
  globalThis.document={createElement:()=>({getContext:()=>({drawImage(...args){seen.push(args.slice(3));}})})};
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document;});
  const input=cameraFrames(),video={videoWidth:1280,videoHeight:720,currentTime:0};
  const sample=(ms,busy,buffer=true)=>{video.currentTime=ms/1000;return input.next(video,busy,buffer);};
  assert.equal(sample(0,false).frame,video);
  for(let i=1;i<=12;i++)assert.equal(sample(i*250,true),undefined);
  assert.equal(seen.length,12,'stale samples are continually replaced even when the tracker is busy');
  assert.deepEqual(seen[0],[512,288]);
  assert.equal(sample(3100,false).time,2750);
  assert.equal(sample(3200,false).time,3000);
  assert.equal(sample(6000,false).time,6000);
  sample(6300,true);input.clear();
  assert.equal(sample(6400,false).frame,video);
  sample(6700,true);
  assert.equal(sample(6900,false,false).time,6900);
  assert.equal(sample(6910,false,false),undefined);
  assert.equal(sample(0,false,false).time,0);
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

test('sentence endpoint uses camera time, not the speed of inference',async()=>{
  const {createSignTurn}=await import('./sign-turn.js');
  const shown=[],spoken=[];
  const turn=createSignTurn(text=>shown.push(text),text=>spoken.push(text));
  turn.verified('kitob',{start:0,end:1000},1);
  turn.observe('rest',1580,1);
  turn.verified('ochish',{start:1690,end:2600},1);
  assert.equal(shown.at(-1),'kitob ochish');
  turn.observe('capturing',3400,1);
  turn.observe('rest',3500,1);
  assert.deepEqual(spoken,[]);
  turn.observe('rest',3570,1);
  turn.observe('ready',3880,1);
  assert.deepEqual(spoken,['kitob ochish']);
  turn.verified('metro',{start:4800,end:7000},1);
  turn.verified('metro',{start:6740,end:7900},1);
  assert.equal(shown.at(-1),'metro');
  turn.observe('ready',9500,2);
  assert.equal(shown.at(-1),'');
  turn.observe('ready',10500,2);
  assert.equal(spoken.length,1);
});

test('fast hand tracking keeps anatomical sides on an unmirrored stream and does not reuse absent hands',async()=>{
  const {attachHands}=await import('./hand-tracking.js');
  const left=[{x:.8,y:.3}],right=[{x:.2,y:.3}],anchor={faceLandmarks:[{}],leftHandLandmarks:left,rightHandLandmarks:right};
  const names=['Left','Right'].map(categoryName=>[{categoryName,score:.99}]);
  const f=attachHands(anchor,{landmarks:[right,left],handedness:names});
  assert.equal(f.leftHandLandmarks,left);
  assert.equal(f.rightHandLandmarks,right);
  const next=attachHands(anchor,{landmarks:[left]},f);
  assert.equal(next.leftHandLandmarks,left);
  assert.equal(next.rightHandLandmarks,undefined);
  assert.equal(attachHands(anchor,{},f).leftHandLandmarks,undefined);
});
