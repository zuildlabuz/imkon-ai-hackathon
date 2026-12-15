import {prepareClip, selectPoints, trackedHand} from './uzsl.js';
import {bodyPoints} from './uzsl-wide.js';
import {withDeadline} from './with-deadline.js';

const WINDOW = 1450, STRIDE = 580;

// Each moving window lives only until its successor advances. A continuous hit must
// recur in adjacent windows; a short segment can also end at a visible hand release.
export function videoWindows(predict, onMark) {
  let samples=[], lastPrediction=-Infinity, previous=null, lastMark=null, windowed=false;
  function mark(value,start,end) {
    if(lastMark?.label===value.label && start<=lastMark.end+400) {
      lastMark={...lastMark,end:Math.max(end,lastMark.end)};onMark(lastMark,true);
    } else {
      lastMark={label:value.label,text:value.text,start,end};onMark(lastMark,false);
    }
  }
  async function detect(complete) {
    const clip=prepareClip(samples);
    const value=clip.sequence?await predict(clip.sequence,clip.body):null;
    if(value && complete && !windowed)mark(value,clip.start,clip.end);
    else if(value && value.label===previous?.label)mark(value,previous.start,clip.end);
    previous=value?{label:value.label,start:clip.start}:null;
  }
  async function finish() {
    if(samples.length)await detect(true);
    samples=[];previous=null;windowed=false;lastPrediction=-Infinity;
  }
  return {
    async push(result,time) {
      const present=result?.faceLandmarks?.[17] && (trackedHand(result.leftHandLandmarks)||trackedHand(result.rightHandLandmarks));
      if(samples.length && time-samples.at(-1).time>320)await finish();
      if(!present)return;
      samples.push({time,points:selectPoints(result),body:bodyPoints(result)});
      if(time-samples[0].time>=WINDOW && time-lastPrediction>=STRIDE) {
        await detect(false);lastPrediction=time;windowed=true;
        samples=samples.filter(f=>f.time>time-WINDOW+STRIDE);
      }
    }, finish
  };
}

function mediaEvent(video,name,signal,start) {
  return withDeadline(active => new Promise((resolve,reject) => {
    function cleanup() {
      video.removeEventListener(name,ready);
      video.removeEventListener('error',failed);
      active.removeEventListener('abort',cleanup);
    }
    function ready() { cleanup(); resolve(); }
    function failed() {
      cleanup();
      reject(Error('Bu videoni brauzer o‘qiy olmadi. MP4 yoki WebM faylini tanlang.'));
    }
    video.addEventListener(name,ready,{once:true});
    video.addEventListener('error',failed,{once:true});
    active.addEventListener('abort',cleanup,{once:true});
    try { start(); } catch { failed(); }
  }), signal, 15000, 'Videoni o‘qish to‘xtadi. Faylni tekshiring va qayta urinib ko‘ring.');
}

export async function analyzeSignFile(url,createEngine,signal,onProgress,onMark,region = 'full') {
  const video=document.createElement('video');
  video.muted=true;video.playsInline=true;video.preload='auto';
  let engine,result;
  try {
    await mediaEvent(video,'loadeddata',signal,()=>{video.src=url;});
    const duration=video.duration;
    if(!Number.isFinite(duration)||duration<=0)throw Error('Video davomiyligini o‘qib bo‘lmadi.');
    onProgress(0,duration);
    engine=await createEngine(frame=>{result=frame;}, signal);
    signal.throwIfAborted();
    const window=videoWindows(engine.predict,(...args)=>{signal.throwIfAborted();onMark(...args);});
    const crop = region==='full'?null:document.createElement('canvas');
    if(crop){crop.width=Math.max(1,Math.round(video.videoWidth*.38));crop.height=Math.max(1,Math.round(video.videoHeight*.6));}
    const ctx=crop?.getContext('2d');
    if(crop&&!ctx)throw Error('Video qismini ajratib bo‘lmadi.');
    const interval=.1, count=Math.ceil(duration/interval);
    for(let i=0;i<count;i++){
      signal.throwIfAborted();
      const time=Math.min(i*interval,Math.max(0,duration-.002));
      if(Math.abs(video.currentTime-time)>.001)await mediaEvent(video,'seeked',signal,()=>{video.currentTime=time;});
      result=null;
      if(ctx)ctx.drawImage(video,region==='right'?video.videoWidth-crop.width:0,video.videoHeight-crop.height,crop.width,crop.height,0,0,crop.width,crop.height);
      await withDeadline(()=>engine.track(crop||video),signal,15000,'Video kadri tahlil qilinmadi. Qayta urinib ko‘ring.');
      signal.throwIfAborted();
      await window.push(result,time*1000);
      signal.throwIfAborted();
      if(i%5===0)onProgress(time,duration);
    }
    await window.finish();signal.throwIfAborted();onProgress(duration,duration);
  } finally {
    video.removeAttribute('src');
    video.load();
    if (engine) {
      await withDeadline(()=>engine.close(),undefined,4000,'Videoni yopish kechikdi.').catch(()=>{});
    }
  }
}
