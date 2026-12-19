import {attachHands,handRegion,restoreHandRegion} from './hand-tracking.js';
import {traceCamera} from './camera-diagnostics.js';
import {withDeadline} from './with-deadline.js';

const options = {
  modelComplexity:1, smoothLandmarks:true, enableSegmentation:false,
  refineFaceLandmarks:false, minDetectionConfidence:.5, minTrackingConfidence:.5
};

// Each pipeline has at most one outstanding job. Closing terminates the WASM
// runtime even if a download or an inference has stopped responding.
function channel(worker, signal, diagnose) {
  let pending = null, failure;
  function close(error = new DOMException('To‘xtatildi.', 'AbortError')) {
    if (failure) return;
    failure = error;
    worker.terminate();
    pending?.reject(error);
    pending = null;
    signal.removeEventListener('abort',abort);
  }
  const abort = () => close(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  worker.onerror = event => {
    event.preventDefault();
    close(Error(event.message || 'Modelni ishga tushirib bo‘lmadi.'));
  };
  worker.onmessageerror = () => close(Error('Model javobini o‘qib bo‘lmadi.'));
  worker.onmessage = ({data}) => {
    if (!pending) return;
    if (diagnose && data.diagnostic) diagnose('prediction',data.diagnostic);
    if (data.error) pending.reject(Error(data.error));
    else pending.resolve(data.value);
    pending = null;
  };
  function send(data,transfer=[],timeout=15000) {
    if (failure) return Promise.reject(failure);
    if (pending) return Promise.reject(Error('Avvalgi tahlil tugamadi.'));
    return withDeadline(active => new Promise((resolve,reject) => {
      active.addEventListener('abort',()=>close(active.reason),{once:true});
      pending = {resolve,reject};
      try { worker.postMessage(data,transfer); }
      catch (error) { pending = null; reject(error); }
    }), signal, timeout, 'Modeldan javob kechikdi. Qayta urinib ko‘ring.');
  }
  return {send,close};
}

let holisticScript;
async function browserTracker(onResults,signal) {
  if (!globalThis.Holistic) {
    holisticScript ??= new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = '/vision/holistic/holistic.js';
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        holisticScript = null;
        reject(Error('Kamera kutubxonasi yuklanmadi.'));
      };
      document.head.appendChild(script);
    });
    await holisticScript;
  }
  signal.throwIfAborted();
  const tracker = new globalThis.Holistic({locateFile:file=>'/vision/holistic/'+file});
  tracker.setOptions(options);
  tracker.onResults(result => {
    result.image?.close?.();
    if (!signal.aborted) onResults(result);
  });
  try {
    await tracker.initialize();
    signal.throwIfAborted();
  } catch (error) {
    await tracker.close();
    throw error;
  }
  return {
    track(frame,reduce,reset,useLite) {
      if (useLite) tracker.setOptions({modelComplexity:0});
      if (reset) tracker.reset();
      return tracker.send({image:frame});
    },
    close:()=>tracker.close()
  };
}

// Landmarks are normalized. Reduce only the worker's input copy after a
// sustained camera slowdown, preserving the preview and file analysis detail.
export async function captureBitmap(frame,reduce=false) {
  const w=frame.videoWidth??frame.width,h=frame.videoHeight??frame.height;
  if(reduce && w && h && Math.max(w,h)>448) {
    const scale=448/Math.max(w,h);
    try {
      return await createImageBitmap(frame,{
        resizeWidth:Math.max(1,Math.round(w*scale)),
        resizeHeight:Math.max(1,Math.round(h*scale)),resizeQuality:'low'
      });
    } catch (error) {
      if(!(error instanceof TypeError) && error.name!=='NotSupportedError')throw error;
    }
  }
  return createImageBitmap(frame);
}

// Camera tracking works on a local crop. Preserve the full preview and the
// original coordinate system expected by the collector and both classifiers.
export function cameraRegion(result, width, height) {
  const left=result.poseLandmarks?.[11], right=result.poseLandmarks?.[12];
  if (![left,right].every(p=>Number.isFinite(p?.x) && Number.isFinite(p.y) && (p.visibility??1)>.55)) return null;
  const span=Math.hypot((left.x-right.x)*width,(left.y-right.y)*height);
  if (span < Math.max(width,height)*.035) return null;
  const cx=(left.x+right.x)*width/2, cy=(left.y+right.y)*height/2;
  // Include raised hands, extended elbows and the area below the chest.
  const w=Math.min(width,Math.ceil(Math.max(width*.38,span*3.8)));
  const h=Math.min(height,Math.ceil(Math.max(height*.46,span*3.2)));
  if (w*h>width*height*.84) return null;
  const x=Math.max(0,Math.min(width-w,Math.round(cx-w*.5)));
  const y=Math.max(0,Math.min(height-h,Math.round(cy-h*.42)));
  return {x,y,w,h};
}

export function remapLandmarks(result, region, width, height) {
  if (!region) return result;
  const {x,y,w,h}=region;
  for (const key of ['poseLandmarks','faceLandmarks','leftHandLandmarks','rightHandLandmarks']) {
    for (const p of result[key] || []) {
      p.x=(x+p.x*w)/width;
      p.y=(y+p.y*h)/height;
      if (Number.isFinite(p.z)) p.z*=w/width;
    }
  }
  return result;
}

function nearEdge(result, region, width, height) {
  const {x,y,w,h}=region;
  return [result.leftHandLandmarks,result.rightHandLandmarks].some(hand=>hand?.some(p=>
    (x>0 && p.x*width<x+w*.09) || (x+w<width && p.x*width>x+w*.91) ||
    (y>0 && p.y*height<y+h*.09) || (y+h<height && p.y*height>y+h*.91)));
}

function isDim(data) {
  let sum=0, bright=0;
  for (let i=0;i<data.length;i+=4) {
    const luma=(data[i]*3+data[i+1]*6+data[i+2])/10;
    sum+=luma;
    if (luma>100) bright++;
  }
  return sum*4/data.length<58 && bright*4/data.length<.12;
}

// Change the crop only when the signer moves substantially. Reinitializing
// Holistic every frame would lose its temporal hand tracking.
export function liveFraming() {
  let region=null, width=0,height=0, missed=0, stable=0, cooldown=0, dark=false, measured=-Infinity;
  let input, meter;
  function prepare(frame,reduce) {
    // A queued 512 px copy and its original camera frame share a crop.
    // Keep crop coordinates in original pixels, scale only drawImage inputs.
    const sw=frame.videoWidth??frame.width, sh=frame.videoHeight??frame.height;
    const sourceWidth=frame.captureWidth??sw,sourceHeight=frame.captureHeight??sh;
    if (width!==sourceWidth || height!==sourceHeight) {
      width=sourceWidth; height=sourceHeight;
      region=null; missed=stable=cooldown=0;
    }
    if (!width || !height || !sw || !sh) return frame;
    const sx=sw/width,sy=sh/height;
    const {x,y,w,h}=region || {x:0,y:0,w:width,h:height};
    const now=performance.now();
    if (now-measured>500) {
      measured=now;
      meter??=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
      if (meter) {
        meter.drawImage(frame,(x+w*.22)*sx,(y+h*.12)*sy,w*.56*sx,h*.72*sy,0,0,48,36);
        dark=isDim(meter.getImageData(0,0,48,36).data);
      }
    }
    const scale=Math.min(sx,sy,(reduce?448:768)/Math.max(w,h));
    if (!region && !dark && scale===Math.min(sx,sy)) return frame;
    input??=document.createElement('canvas').getContext('2d',{alpha:false});
    if (!input) { region=null; return frame; }
    const iw=Math.round(w*scale),ih=Math.round(h*scale);
    if (input.canvas.width!==iw || input.canvas.height!==ih) {
      input.canvas.width=iw; input.canvas.height=ih;
    }
    input.filter=dark?'brightness(1.45)':'none';
    input.drawImage(frame,x*sx,y*sy,w*sx,h*sy,0,0,iw,ih);
    return input.canvas;
  }
  function complete(result) {
    remapLandmarks(result,region,width,height);
    // Landmarks refer to the full frame again, even when inference used a crop.
    if (width>0 && height>0) result.frameAspect=width/height;
    const next=cameraRegion(result,width,height);
    const face=result.faceLandmarks?.[1];
    const hands=result.leftHandLandmarks?.length===21 || result.rightHandLandmarks?.length===21;
    if (!hands || !face) {
      if (dark) result.cameraIssue='dark';
      else if (next && next.w<width*.8) result.cameraIssue='far';
      else if (face && [15,16].some(index=>{
        const wrist=result.poseLandmarks?.[index];
        return wrist?.visibility>.7 && wrist.y<.8 && wrist.y>.1 && wrist.x>.1 && wrist.x<.9;
      })) result.cameraIssue='focus';
    }
    if (cooldown>0) { cooldown--; return result; }
    if (region && (nearEdge(result,region,width,height) || (!face && ++missed>=3))) {
      region=null; missed=stable=0; cooldown=8;
      return result;
    }
    if (face) missed=0;
    // If the full frame cannot resolve a distant person, briefly search
    // the centre, then return to full view to find an off-centre signer.
    if (!region && !face && !next && ++missed>=4 && width && height) {
      const w=Math.round(width*.6),h=Math.round(height*.74);
      region={x:Math.floor((width-w)/2),y:Math.floor((height-h)/2),w,h};
      missed=stable=0;
      return result;
    }
    if (next && !nearEdge(result,next,width,height)) {
      stable++;
      if (stable>=2 && (!region || Math.abs(region.x-next.x)>region.w*.13 ||
         Math.abs(region.y-next.y)>region.h*.13 || Math.abs(region.w-next.w)>region.w*.2)) {
        region=next; stable=missed=0;
      }
    } else {
      stable=0;
      if (region && face && !next && result.poseLandmarks?.[11]?.visibility>.7) {
        region=null; cooldown=6;
      }
    }
    return result;
  }
  return {prepare,complete,get region(){return region;}};
}

// A fast frame missing a hand does not prove it moved out of view.
// Recheck with fresh full-body observations for at most one sign. Keep the
// lightweight path available if Holistic itself cannot deliver eight samples.
export function recoverHands(anchor,result,bodyMs) {
  return bodyMs<=275 && !!anchor.leftHandLandmarks?.length && !!anchor.rightHandLandmarks?.length &&
    (!result.leftHandLandmarks?.length || !result.rightHandLandmarks?.length);
}

async function createTracker(onResults,signal,live=false) {
  if (!live) return connectTracker(onResults,signal);
  const camera=liveFraming();
  let previous=null,lite=false,hands=null,attempted=false,anchor=null,lastHands=null;
  let refresh=null,completedAt=-Infinity,currentAt=0,anchorBox,anchorEpoch=0,epoch=0;
  let capturedAt=-Infinity,anchorTime=-Infinity;
  let bodyMs=Infinity,recoverUntil=0,slowFrames=0,poorFrames=0;
  let handBox=null,misses=0,arrived=false,prime=false,priming=false;
  let gpu=!!(globalThis.WebGL2RenderingContext && globalThis.OffscreenCanvas && globalThis.createImageBitmap);
  const tracker=await connectTracker(result=>{
    if (anchorEpoch===epoch) {
      // Store observations in crop space. complete() mutates its input when
      // remapping to the full frame, so use separate arrays in that case.
      anchor=anchorBox?structuredClone(result):result;
      anchorTime=capturedAt;
      completedAt=performance.now();
      bodyMs=completedAt-currentAt;
      // Do not start another GPU graph if the pose worker already fell
      // back to CPU. A second shader warm-up can stall every camera frame.
      if(result.delegate==='CPU')gpu=false;
      // A single long frame (e.g. the Lite graph warming up) should not
      // permanently switch both hands to the less complete detector.
      if (lite && !refresh) {
        // Do not count graph startup as three slow frames or abandon a
        // reliable two-hand path on a transient load spike.
        const both=result.leftHandLandmarks?.length && result.rightHandLandmarks?.length;
        const budget=gpu && both ? 350 : 275;
        slowFrames=Math.max(0,Math.min(3,slowFrames+(bodyMs>budget?1:-1)));
      }
      if (slowFrames===3 || !result.leftHandLandmarks?.length || !result.rightHandLandmarks?.length)recoverUntil=0;
      if (!refresh) onResults(camera.complete(result));
    }
  },signal,gpu);
  // Preserve full pose geometry while the device can keep up. The first
  // GPU frame includes compilation and must not force a permanent downgrade.

  let handProvider;
  async function startHands(delegate=gpu?'GPU':'CPU') {
    attempted=true;
    let worker;
    try {
      worker=channel(new Worker(new URL('./hand-track.worker.js',import.meta.url),{type:'module'}),signal);
      await worker.send({delegate,warmup:true},[],25000);
      signal.throwIfAborted();
      hands=worker;handProvider=delegate;prime=delegate==='GPU';
      traceCamera('hand-worker-ready',{delegate});
    } catch {
      worker?.close();
      if(!signal.aborted && delegate==='GPU')return startHands('CPU');
      if(!signal.aborted)traceCamera('hand-worker-fallback');
    }
  }

  // Probe the second graph only after measuring sustained pressure. Eager
  // shader compilation competes with the working tracker on integrated GPUs.
  // Once ready, compare against the last full-body observation continuously.

  function failedHands(worker) {
    if (hands!==worker || signal.aborted) return;
    worker.close();
    hands=null; handBox=null; misses=0;
    if (handProvider==='GPU') void startHands('CPU');
    traceCamera('hand-worker-fallback');
  }

  async function detect(worker,input,frameTime,box,timeout) {
    let image;
    if (box) {
      try { image=await createImageBitmap(input,box.x,box.y,box.w,box.h); }
      catch { box=null; }
    }
    image??=await captureBitmap(input);
    if (signal.aborted) { image.close(); signal.throwIfAborted(); }
    const raw=await worker.send({image,timestampMs:frameTime},[image],timeout);
    return restoreHandRegion(raw,box);
  }

  function updateBody(input,now,useLite,frameTime,reduce=false) {
    const reset=previous!==camera.region;
    previous=anchorBox=camera.region;
    currentAt=now;
    capturedAt=frameTime;
    anchorEpoch=epoch;
    return tracker.track(input,reduce,reset,useLite);
  }

  return {
    reset(){epoch++;anchor=null;lastHands=null;handBox=null;misses=0;arrived=false;recoverUntil=0;slowFrames=0;},
    async track(frame,reduce,slow,frameTime=performance.now()) {
      const now=performance.now();
      if((reduce||slow) && slowFrames>=3 && !attempted && tracker.background)void startHands();
      // Small or distant palms need the native copy. Only shrink the
      // independent, more expensive body refresh when running both paths.
      const input=camera.prepare(frame,reduce && !hands);
      const useLite=(!gpu && reduce || slow || !!hands) && !lite;
      if (useLite) lite=true;
      // A 1 s Holistic job used to expire its own anchor before the very
      // next call. Only a new crop or reset requires a blocking first pass.
      const needsAnchor=!anchor || anchorBox!==camera.region;
      const version=epoch;
      if (prime) {
        // A blank shader warmup need not compile the landmark graph. Let
        // Holistic deliver the frame while that first real GPU call runs.
        const worker=hands;
        prime=false;priming=true;
        void detect(worker,input,frameTime,null,8500)
          .catch(()=>failedHands(worker)).finally(()=>{priming=false;});
      }
      if (!hands || priming || needsAnchor || (!refresh && now<recoverUntil)) {
        // Don't wait for a stale crop while the live video's pixels advance.
        // The next decoded frame can establish a new anchor after it finishes.
        if (refresh) return;
        signal.throwIfAborted();
        lastHands=null;
        if (needsAnchor) { handBox=null; misses=0; arrived=false; }
        return updateBody(input,performance.now(),useLite,frameTime,!!hands);
      }
      // Keep the fast path responsive during periodic face/pose refresh.
      // During recovery the branch above runs only one tracker per frame.
      const box=anchorBox;
      if(!refresh && (arrived || misses || frameTime-anchorTime>=950 || now-completedAt>=Math.max(100,350-bodyMs))) {
        arrived=false;
        refresh=updateBody(input,now,useLite,frameTime,true).catch(()=>{if(version===epoch)anchor=null;})
          .finally(()=>{refresh=null;});
      }
      const worker=hands;
      if (handBox || misses) {
        const pair=lastHands?.leftHandLandmarks && lastHands.rightHandLandmarks ? lastHands : anchor;
        handBox=frameTime-anchorTime<=500 ? handRegion(pair,
          input.videoWidth??input.width,input.videoHeight??input.height,handBox) : null;
      }
      let observed;
      try {observed=await detect(worker,input,frameTime,handBox,2500);}
      catch(error){
        if (signal.aborted)return;
        failedHands(worker);
        throw error;
      }
      if(signal.aborted || version!==epoch)return;
      // A refresh can finish during hand detection. Use its actual video
      // timestamp, never the completion clock, to decide if the face fits.
      const age=frameTime-anchorTime;
      const context=anchor && age>=0 && age<=950 ? anchor : null;
      const result=attachHands(context || {},observed,lastHands);
      result.anchorAgeMs=Math.round(age);
      result.delegate=observed.delegate;
      result.detectMs=observed.detectMs;
      if (!context) result.cameraIssue='slow';
      const lost=!!context?.leftHandLandmarks?.length && !!context?.rightHandLandmarks?.length &&
        (!result.leftHandLandmarks || !result.rightHandLandmarks);
      // Refresh upper-body context as a new hand enters, even if the
      // preceding idle anchor did not yet contain that hand.
      if (!lastHands?.leftHandLandmarks && !lastHands?.rightHandLandmarks &&
          (result.leftHandLandmarks || result.rightHandLandmarks) &&
          !context?.leftHandLandmarks && !context?.rightHandLandmarks) arrived=true;
      misses=lost?misses+1:0;
      // Repeated losses on the hand-only graph can make the useful rate
      // worse than the slower full-body graph. Return to the reliable
      // tracker for this session instead of alternating every few frames.
      poorFrames=Math.max(0,poorFrames+(!context || (lost && age!==0) ? 2 : -1));
      if(poorFrames>=10 && anchor) {
        hands=null;
        worker.close();
        lastHands=handBox=null;
        traceCamera('hand-worker-fallback',{quality:true});
      }
      // A single miss starts a focused search and a fresh asynchronous
      // pose check. Only persistent disagreement merits blocking recovery.
      if(misses>=3 && recoverHands(context,result,bodyMs)){
        recoverUntil=performance.now()+Math.max(100,bodyMs*1.5);
        misses=0;
      }
      if (lost && age===0) {
        // A faster body pass supplied both hands from these very pixels.
        // Use exactly this observation once, never a wrist from an old frame.
        lastHands=anchor;
        onResults(camera.complete(box?structuredClone(anchor):anchor));
        return;
      }
      // Keep local coordinates intact when remapping the displayed result.
      lastHands=result;
      onResults(camera.complete(box?structuredClone(result):result));
    },
    close(){hands?.close();return tracker.close();}
  };
}

async function connectTracker(onResults,signal,gpu=false) {
  if (!globalThis.OffscreenCanvas || !globalThis.createImageBitmap) return browserTracker(onResults,signal);
  let tracking,retryCpu=gpu;
  const open=()=>channel(new Worker('/vision/holistic/track-worker.js'),signal);
  try {
    tracking = open();
    await tracking.send({options:gpu?{...options,useCpuInference:false}:options},[],45000);
    return {
      background:true,
      async track(frame,reduce,reset,useLite) {
        const image = await captureBitmap(frame,reduce);
        if (signal.aborted) { image.close(); signal.throwIfAborted(); }
        let result;
        try {
          // Cancel the owner of the outstanding frame before the UI deadline.
          // A stalled GPU worker cannot run its own in-worker CPU fallback.
          result=await tracking.send({image,reset,useLite},[image],retryCpu?6000:9000);
        } catch(error) {
          signal.throwIfAborted();
          if(!retryCpu)throw error;
          retryCpu=false;
          tracking.close();
          traceCamera('body-cpu-recovery');
          tracking=open();
          try {
            await tracking.send({options:{...options,modelComplexity:0,useCpuInference:true}},[],20000);
          } catch(cause) {
            tracking.close();
            throw cause;
          }
          // The transferred bitmap is stale. The next decoded frame starts
          // a fresh observation on the new graph, never replay this one.
          return;
        }
        if (!signal.aborted) onResults(result);
      },
      close:()=>tracking.close()
    };
  } catch (error) {
    tracking?.close();
    signal.throwIfAborted();
    console.warn('Kamera brauzer rejimiga o‘tdi.',error.message);
    return browserTracker(onResults,signal);
  }
}

export async function createUzslEngine(onResults,signal,live=false,diagnose) {
  const lifetime = new AbortController();
  const abort = () => lifetime.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort',abort,{once:true});
  let tracker;
  function close() {
    signal?.removeEventListener('abort',abort);
    abort();
    return tracker?.close();
  }
  try {
    const model = channel(new Worker(new URL('./uzsl-model.worker.js',import.meta.url),{type:'module'}),lifetime.signal,diagnose);
    const ready = createTracker(onResults,lifetime.signal,live).then(result=>{tracker=result;});
    await withDeadline(()=>Promise.all([ready,model.send({initialize:true},[],50000)]),
      lifetime.signal,55000,'Kamera tayyorlanmadi. Qayta urinib ko‘ring.');
    return {
      track:tracker.track,reset:tracker.reset,
      predict:(frames,body,times,center=false,review=false)=>model.send({frames,body,times,center,review,diagnose:!!diagnose}),
      close
    };
  } catch (error) {
    await close();
    throw error;
  }
}
