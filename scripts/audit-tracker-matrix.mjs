// Local diagnostic matrix. Run after npm run build with Chrome and playwright-core in a QA install.
// node scripts/audit-tracker-matrix.mjs video.mp4 > matrix.jsonl
// Same frame times, raw images letterboxed without stretching. No camera, server or network.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const [file]=process.argv.slice(2);
if(!file)throw Error('Pass one local clip.');
const sha256=createHash('sha256').update(await readFile(resolve(file))).digest('hex');
const root=fileURLToPath(new URL('../dist/client/',import.meta.url));
const manifest=await readFile(resolve(root,'index.html'),'utf8');
const entry=manifest.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1];
if(!entry)throw Error('Run npm run build first.');
const app=await readFile(root+entry,'utf8');
const workerPath=app.match(/\/assets\/hand-track\.worker-[\w-]+\.js/)?.[0];
if(!workerPath)throw Error('Could not identify the active HandLandmarker worker.');
const origin='http://127.0.0.1:4178';
const browser=await chromium.launch({channel:'chrome',headless:true,args:process.platform==='darwin'?['--use-gl=angle','--use-angle=metal']:[]});

try {
  const page=await browser.newPage({serviceWorkers:'block'});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><input type=file id=clip>'});
    if(url.pathname===workerPath)return route.fulfill({path:root+workerPath});
    if(url.pathname.startsWith('/vision/')&&/^\/[\w./-]+$/.test(url.pathname)&&!url.pathname.includes('..'))return route.fulfill({path:root+url.pathname});
    return route.abort();
  });
  await page.goto(origin);
  await page.locator('#clip').setInputFiles(resolve(file));
  await page.exposeFunction('report',row=>console.log(JSON.stringify({file:basename(file),sha256,chrome:browser.version(),workerPath,...row})));
  await page.evaluate(async workerPath=>{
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
    function invoke(worker,data) {
      return new Promise((resolve,reject)=>{
        const start=performance.now();
        const timer=setTimeout(()=>reject(Error('Tracker timed out.')),12000);
        worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
        worker.onmessage=({data})=>{
          clearTimeout(timer);
          if(data.error)reject(Error(data.error));
          else resolve({value:data.value,ms:performance.now()-start});
        };
        worker.postMessage(data,data.image?[data.image]:[]);
      });
    }

    const loaded=wait('loadeddata');video.src=local;await loaded;
    const count=10,fraction=.55;
    const options={modelComplexity:0,smoothLandmarks:true,enableSegmentation:false,
      refineFaceLandmarks:false,minDetectionConfidence:.5,minTrackingConfidence:.5};
    const frozen=[],timestamps=[];
    for(let i=0;i<count;i++){
      const ready=wait('seeked');video.currentTime=(i+.5)*video.duration*fraction/count;await ready;
      timestamps.push(video.currentTime*1000);
      frozen.push(await createImageBitmap(video));
    }
    const sourceSize=[video.videoWidth,video.videoHeight];
    video.removeAttribute('src');video.load();URL.revokeObjectURL(local);
    function timing(values){
      const sorted=values.slice().sort((a,b)=>a-b),n=sorted.length;
      const mean=values.reduce((a,b)=>a+b,0)/n;
      const round=x=>Math.round(x*100)/100;
      return {n,mean:round(mean),median:round((sorted[(n-1)>>1]+sorted[n>>1])/2),p95:round(sorted[Math.ceil(.95*n)-1]),fps:round(1000/mean)};
    }
    const modes=['handsCPU','handsGPU','holisticLiteCPU'];
    const sizes=[[1280,720],[640,480],[512,384]];
    for (const [i,[width,height]] of sizes.entries()) {
      const scratch=document.createElement('canvas');
      scratch.width=width;scratch.height=height;
      const ctx=scratch.getContext('2d',{alpha:false}), scale=Math.min(width/sourceSize[0],height/sourceSize[1]);
      const w=Math.round(sourceSize[0]*scale),h=Math.round(sourceSize[1]*scale);
      const pixels=[],prep=[];
      for(const frame of frozen){
        const start=performance.now();
        ctx.drawImage(frame,(width-w)/2,(height-h)/2,w,h);
        pixels.push(await createImageBitmap(scratch));
        prep.push(performance.now()-start);
      }
      for(let n=0;n<3;n++){
        const mode=modes[(n+i)%3],full=mode==='holisticLiteCPU';
        const worker=full?new Worker('/vision/holistic/track-worker.js'):new Worker(workerPath,{type:'module'});
        const info={sourceSize,width,height,imageSize:[w,h],mode,count,fraction,prepMs:timing(prep)};
        try {
          const delegate=mode==='handsGPU'?'GPU':'CPU';
          const init=await invoke(worker,full?{options}:{delegate,warmup:false});
          const times=[],scores=[];
          let left=0,right=0,both=0,any=0,detected=0,valid=0;
          for(const [index,pixel] of pixels.entries()) {
            const {value,ms}=await invoke(worker,{image:await createImageBitmap(pixel),timestampMs:timestamps[index]});
            times.push(ms);
            const hands=full?[value.leftHandLandmarks,value.rightHandLandmarks]:value.landmarks;
            const seen=hands.map(hand=>hand?.length===21&&hand.every(p=>[p.x,p.y,p.z].every(Number.isFinite)));
            const ids=seen.map((ok,j)=>ok&&(full?['Left','Right'][j]:value.handedness[j]?.[0]?.categoryName));
            if(!full)scores.push(...value.handedness.map(c=>c[0].score));
            detected+=hands.filter(h=>h?.length).length;
            valid+=seen.filter(Boolean).length;
            left+=Number(ids.includes('Left'));right+=Number(ids.includes('Right'));
            any+=Number(seen.some(Boolean));both+=Number(seen.filter(Boolean).length===2);
          }
          await window.report({...info,initMs:Math.round(init.ms),firstFrameMs:Math.round(times[0]),warmMs:timing(times.slice(1)),left,right,any,both,valid,detected,
            handednessMean:scores.length?scores.reduce((a,b)=>a+b)/scores.length:null});
        } catch(error){await window.report({...info,error:error.message.slice(0,140)});}
        finally{worker.terminate();}
      }
      pixels.forEach(b=>b.close());
    }
    frozen.forEach(b=>b.close());
  },workerPath);
} finally {await browser.close();}
