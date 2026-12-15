// Developer-only. Run after npm run build, with playwright-core and Chrome available.
// node scripts/audit-hand-tracking.mjs [--classify] [--count=32] [--width=448] [--fraction=1] [--complexity=0] clip1.mp4 ...
// No logins, physical camera or server. Browser requests are fulfilled from dist/client.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { attachHands } from '../src/hand-tracking.js';

import { selectPoints,decodePrediction,SIGN_LABELS } from '../src/uzsl.js';
import { bodyPoints } from '../src/uzsl-wide.js';
import { classifyClip } from '../src/uzsl-inference.js';
import { cameraDictionary, cameraEvidence, uzslrCameraVerifier } from '../src/camera-dictionary.js';
import { confirmForConversation } from '../src/sign-playback.js';

const classify=process.argv.includes('--classify');
const args=process.argv.slice(2).filter(arg=>arg!=='--classify');
const files=args.filter(x=>!x.startsWith('--'));
const settings={count:32,width:448,fraction:1,complexity:0};
for(const arg of args.filter(x=>x.startsWith('--'))){
  const [key,n]=arg.slice(2).split('=');
  if(!Object.hasOwn(settings,key)||!Number.isFinite(+n))throw Error('Invalid option: '+arg);
  settings[key]=+n;
}
if(!files.length||!Number.isInteger(settings.count)||settings.count<2||settings.count>128||
   ![0,1].includes(settings.complexity)||settings.width<128||settings.width>1920||
   settings.fraction<=0||settings.fraction>1)throw Error('Check clip files and options.');
if(classify&&settings.count!==32)throw Error('Classification requires 32 frames.');
const root=fileURLToPath(new URL('../dist/client/',import.meta.url));
const manifest=await readFile(resolve(root,'index.html'),'utf8');
const entry=manifest.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1];
if(!entry)throw Error('Run npm run build first.');
const app=await readFile(root+entry,'utf8');
const workerPath=app.match(/\/assets\/hand-track\.worker-[\w-]+\.js/)?.[0];
if(!workerPath)throw Error('Could not identify the active HandLandmarker worker.');
const origin='http://127.0.0.1:4178';
const browser=await chromium.launch({channel:'chrome',headless:true,args:process.platform==='darwin'?['--use-gl=angle','--use-angle=metal']:[]});
let evaluate;
try {
  if(classify)evaluate=await classifier();
  const page=await browser.newPage({serviceWorkers:'block'});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><input type=file id=clip>'});
    if((url.pathname.startsWith('/vision/')||url.pathname===workerPath)&&/^\/[\w./-]+$/.test(url.pathname)&&!url.pathname.includes('..'))
      return route.fulfill({path:root+url.pathname});
    return route.abort();
  });
  await page.goto(origin);
  for(const file of files){
    await page.locator('#clip').setInputFiles(resolve(file));
    const sample=await page.evaluate(async ({settings,workerPath,classify})=>{
      const video=document.createElement('video');
      video.muted=true;video.playsInline=true;
      const source=document.querySelector('#clip').files[0];
      const local=URL.createObjectURL(source);
      function wait(event) {
        return new Promise((resolve,reject)=>{
          const timeout=setTimeout(()=>reject(Error('Local video read timeout.')),20000);
          video.addEventListener(event,()=>{clearTimeout(timeout);resolve();},{once:true});
          video.onerror=()=>{clearTimeout(timeout);reject(Error('Cannot decode clip.'));};
        });
      }
      const full=new Worker('/vision/holistic/track-worker.js');
      const fast=new Worker(workerPath,{type:'module'});
      function invoke(worker,data) {
        return new Promise((resolve,reject)=>{
          const start=performance.now();
          const timer=setTimeout(()=>reject(Error('Tracker timed out.')),40000);
          worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
          worker.onmessage=({data})=>{
            clearTimeout(timer);
            if(data.error)reject(Error(data.error));
            else resolve({value:data.value,ms:performance.now()-start});
          };
          worker.postMessage(data,data.image?[data.image]:[]);
        });
      }
      try {
        const loaded=wait('loadeddata');video.src=local;await loaded;
        const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{alpha:false});
        canvas.width=Math.min(video.videoWidth,settings.width);
        canvas.height=Math.round(canvas.width*video.videoHeight/video.videoWidth);
        const options={modelComplexity:settings.complexity,smoothLandmarks:true,enableSegmentation:false,
          refineFaceLandmarks:false,minDetectionConfidence:.5,minTrackingConfidence:.5};
        const bodyReady=await invoke(full,{options}),handsReady=await invoke(fast,{});
        const frames=[];
        const bodyKeys=['leftHandLandmarks','rightHandLandmarks'];
        const pack=hand=>hand?.map(({x,y,z,visibility})=>({x,y,z,visibility}));
        for(let i=0;i<settings.count;i++) {
          const time=(i+.5)*video.duration*settings.fraction/settings.count;
          const ready=wait('seeked');video.currentTime=time;await ready;
          ctx.drawImage(video,0,0,canvas.width,canvas.height);
          // Freeze once, create independent transferable handles for the exact same pixels.
          // Sequential inference avoids charging the cost of the other worker to each sample.
          const a=await createImageBitmap(canvas), b=await createImageBitmap(canvas);
          const h=await invoke(full,{image:a}), t=await invoke(fast,{image:b});
          const pose=h.value.poseLandmarks;
          frames.push({source:classify?h.value:null,holistic:bodyKeys.map(k=>pack(h.value[k])),wrists:[pose?.[15],pose?.[16]],
            face:h.value.faceLandmarks?.length||0,hands:t.value.landmarks.map(pack),
            names:t.value.handedness.map(l=>l[0]),time,ms:[h.ms,t.ms]});
        }
        return {width:canvas.width,height:canvas.height,durationSec:video.duration,initMs:[bodyReady.ms,handsReady.ms],frames};
      } finally {
        full.terminate();fast.terminate();video.removeAttribute('src');video.load();URL.revokeObjectURL(local);
      }
    },{settings,workerPath,classify});
    const {frames,...info}=sample;
    const sha256=createHash('sha256').update(await readFile(resolve(file))).digest('hex');
    const recognition=classify?await evaluate(frames,info.width/info.height):undefined;
    console.log(JSON.stringify({recognition,file:basename(file),sha256,chrome:browser.version(),workerPath,settings,...info,...metrics(frames,info)}));
  }
} finally {
  await browser.close();
  await evaluate?.close();
}

// Run the same assignment with the label convention toggled but all
// pixels, wrist coordinates, label scores and reference points held fixed.
function labelsFor(f,reverse) {
  return f.names.map(n=>[reverse?{...n,categoryName:n.categoryName==='Left'?'Right':'Left'}:n]);
}

function metrics(frames,{width,height}) {
  const dist=(a,b)=>Math.hypot((a.x-b.x)*width,(a.y-b.y)*height);
  const complete=h=>h?.length===21 && h.every(p=>[p.x,p.y,p.z].every(Number.isFinite));
  const sides=['leftHandLandmarks','rightHandLandmarks'];
  const assign=(f,reverse)=>{
    const anchor={poseLandmarks:{15:f.wrists[0],16:f.wrists[1]},leftHandLandmarks:f.holistic[0],rightHandLandmarks:f.holistic[1]};
    const handedness=labelsFor(f,reverse);
    const result=attachHands(anchor,{landmarks:f.hands,handedness});
    return sides.map(k=>result[k]);
  };
  function stats(a){
    if(!a.length)return {n:0};
    a.sort((a,b)=>a-b);
    const r=n=>+n.toFixed(4);
    return {n:a.length,mean:r(a.reduce((s,v)=>s+v,0)/a.length),p50:r(a[Math.ceil(a.length*.5)-1]),p95:r(a[Math.ceil(a.length*.95)-1])};
  }
  function track(pairs){
    const all=pairs.flat().filter(Boolean);
    const points=all.flat();
    const velocity=[],jitter=[];
    let flips=0;
    for(let i=1;i<pairs.length;i++)for(let j=0;j<2;j++) {
      const a=pairs[i][j],b=pairs[i-1][j],c=pairs[i-2]?.[j];
      if(!!a!==!!b)flips++;
      if(complete(a)&&complete(b)){
        velocity.push(dist(a[0],b[0]));
        if(complete(c))jitter.push(dist(a[0],{x:2*b[0].x-c[0].x,y:2*b[0].y-c[0].y}));
      }
    }
    return {left:pairs.filter(p=>complete(p[0])).length,right:pairs.filter(p=>complete(p[1])).length,
      both:pairs.filter(p=>p.every(complete)).length,none:pairs.filter(p=>!p.some(complete)).length,
      observed:all.length,complete21XYZ:all.filter(complete).length,missingHandSlots:2*pairs.length-all.length,
      finiteVisibility:points.filter(p=>Number.isFinite(p.visibility)).length,
      visibility:stats(points.map(p=>p.visibility).filter(Number.isFinite)),
      invalidXYZ:points.filter(p=>![p.x,p.y,p.z].every(Number.isFinite)).length,
      sidePresenceTransitions:flips,wristStepPx:stats(velocity),wristSecondDifferencePx:stats(jitter)};
  }
  const body=frames.map(f=>f.holistic);
  function agreement(pairs){
    const wrist=[],xy=[],z=[],tip=[],pose=[];
    let swapped=0,aligned=0,tie=0,sideMatches=0,sameCount=0;
    for(let i=0;i<pairs.length;i++){
      const a=pairs[i],b=body[i];
      if(a.filter(complete).length===b.filter(complete).length)sameCount++;
      for(let j=0;j<2;j++) {
        if(!!complete(a[j])===!!complete(b[j]))sideMatches++;
        const p=frames[i].wrists[j];
        if(complete(a[j])&&p&&p.visibility>.7)pose.push(dist(a[j][0],p));
        if(!complete(a[j])||!complete(b[j]))continue;
        wrist.push(dist(a[j][0],b[j][0]));
        for(let k=0;k<21;k++){
          xy.push(dist(a[j][k],b[j][k]));z.push(Math.abs(a[j][k].z-b[j][k].z));
          if(k>0&&k%4===0)tip.push(dist(a[j][k],b[j][k]));
        }
      }
      if(a.every(complete)&&b.every(complete)){
        const same=dist(a[0][0],b[0][0])+dist(a[1][0],b[1][0]);
        const cross=dist(a[0][0],b[1][0])+dist(a[1][0],b[0][0]);
        if(Math.abs(same-cross)<.02*width)tie++;
        else if(cross<same)swapped++;
        else aligned++;
      }
    }
    return {aligned,swapped,tie,sideMatches,sameCount,
      wristPx:stats(wrist),allPointsPx:stats(xy),fingerTipsPx:stats(tip),absZ:stats(z),visiblePoseWristPx:stats(pose)};
  }
  // This metric tests the assignment in isolation, without a prior wrist history.
  const current=frames.map(f=>assign(f,false)),reverse=frames.map(f=>assign(f,true));
  const probe=Array.from({length:21},()=>({x:.5,y:.5,z:0}));
  const test=attachHands({},{landmarks:[probe],handedness:[[{categoryName:'Left',score:1}]]});
  return {frames:frames.length,face468:frames.filter(f=>f.face===468).length,
    holistic:{...track(body),warmMs:stats(frames.slice(1).map(f=>f.ms[0]))},
    fast:{warmMs:stats(frames.slice(1).map(f=>f.ms[1])),confidence:stats(frames.flatMap(f=>f.names.map(n=>n.score)))},
    currentLeftCategoryGoesTo:test.leftHandLandmarks?'Left':'Right',
    current:{...track(current),...agreement(current)},reverseLabel:{...track(reverse),...agreement(reverse)}};
}

// Optional comparison on preselected isolated 32-frame intervals.
// All three branches see the same pose and face to isolate the hand mapping.
// No UI, TTS calls, continuous segmentation or human evaluation implied.
async function classifier() {
  const ort=await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads=1;
  const asset=path=>readFile(resolve(root,'vision',path));
  const bytes=async path=>Uint8Array.from(await asset(path)).buffer;
  const labels=JSON.parse(await asset('uzsl-bigru-labels.json'));
  const nearest=cameraDictionary(await bytes('sign-motion/camera-v1.bin'),labels);
  const reference=uzslrCameraVerifier(await bytes('sign-motion/uzslr-camera.bin'));
  const sessions=[];
  for (const path of ['uzslr-50.onnx','uzsl-bigru.onnx']) {
    sessions.push(await ort.InferenceSession.create(await asset(path),{executionProviders:['wasm']}));
  }
  const boxes=[SIGN_LABELS,labels],top=[];
  const traced=sessions.map((session,i)=>({async run(input){
    const result=await session.run(input);
    const winner=decodePrediction(result.logits.data,{labels:boxes[i],threshold:0,margin:0});
    top[i]=winner&&[winner.text,+winner.score.toFixed(4)];
    return result;
  }}));
  async function predict(sequence,body) {
    const score=await classifyClip(ort,traced,labels,sequence,body);
    return cameraEvidence(score,body,nearest,reference);
  }
  async function score(list) {
    const sequence=list.map(selectPoints),body=list.map(bodyPoints);
    const value=await predict(sequence,body);
    const [narrow,broad]=top;
    // Resolve the local clip geometry in confirmForConversation without a server.
    const saved=globalThis.fetch;
    globalThis.fetch=async path=>{
      if(!/^\/vision\/sign-motion\/[\w-]+\.(bin|json)$/.test(path))throw Error('Non-local request.');
      return new Response(await readFile(root+path));
    };
    let verified;
    try {
      verified=await confirmForConversation(predict,value,{sequence,body},new AbortController().signal);
    } finally {globalThis.fetch=saved;}
    return {narrow,broad,suggestion:value?.text??null,verified};
  }
  const evaluate=async(frames,frameAspect)=>{
    const full=frames.map(f=>({...f.source,frameAspect}));
    const out={holistic:await score(full)};
    // Previous wrist history is passed through here just as in the live tracker.
    for (const reverse of [false,true]) {
      let previous;
      const list=frames.map(f=>{
        const handedness=labelsFor(f,reverse);
        previous=attachHands(f.source,{landmarks:f.hands,handedness},previous);
        return {...previous,frameAspect};
      });
      out[reverse?'reverseLabel':'current']=await score(list);
    }
    return out;
  };
  evaluate.close=()=>Promise.all(sessions.map(session=>session.release()));
  return evaluate;
}
