// Inference consumes the current decoded video frame. While it is busy retain
// only the latest presentation timestamp, never a queue of copied canvases.
export function cameraFrames() {
  let last=-Infinity,lastCount=0;
  return {
    clear(){last=-Infinity;lastCount=0;},
    next(video,metadata) {
      const time=(metadata?.mediaTime??video.currentTime)*1000;
      const count=metadata?.presentedFrames??video.getVideoPlaybackQuality?.().totalVideoFrames;
      if(!Number.isFinite(time) || time<0 || time<=last ||
          (count>0 && count===lastCount) || time-last<29)return;
      last=time;lastCount=count;
      return {time,frame:video,count,captureTime:metadata?.captureTime};
    }
  };
}

// Only one job can own the video at a time. A late completion may immediately
// take the latest frame if it has not yet been replaced by a newer callback.
export function watchFrames(video,consume,canRun,onStall) {
  const native=typeof video.requestVideoFrameCallback==='function' &&
    typeof video.cancelVideoFrameCallback==='function';
  const frames=cameraFrames();
  let handle,stopped=false,busy=false,latest,seen=performance.now();
  function schedule(){
    handle=native ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  }
  function drain(){
    if(stopped || busy || !latest || !canRun())return;
    const sample=latest;latest=null;
    // If the main thread stalled, let the next presentation provide new pixels.
    if(performance.now()-sample.observedAt>90)return;
    busy=true;
    Promise.resolve(consume(sample)).finally(()=>{
      busy=false;
      drain();
    });
  }
  function tick(_,metadata){
    if(stopped)return;
    schedule();
    if(video.readyState<2 || !canRun())return;
    const frame=frames.next(video,metadata);
    if(!frame)return;
    seen=performance.now();
    latest={...frame,observedAt:seen};
    drain();
  }
  let checked=seen;
  const timer=setInterval(()=>{
    const now=performance.now();
    // A suspended page cannot receive either camera callbacks or watchdog
    // ticks. Give it a fresh interval on wake before declaring a dead track.
    if(!canRun() || now-checked>3000){
      latest=null;
      seen=now;
    } else if(now-seen>10000)onStall();
    checked=now;
  },1000);
  schedule();
  return {
    clear(){frames.clear();latest=null;seen=performance.now();},
    stop(){
      stopped=true;
      clearInterval(timer);
      if(native)video.cancelVideoFrameCallback(handle);
      else cancelAnimationFrame(handle);
      latest=null;
    }
  };
}
