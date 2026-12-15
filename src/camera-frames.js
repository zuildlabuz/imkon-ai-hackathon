// When inference runs behind the camera, retain a short burst locally instead
// of sampling only when the previous WASM job finishes. Never store media on
// disk. Queue length, image size and age bound latency and memory on phones.
export function cameraFrames() {
  const queue=[];
  let last=-Infinity;
  function clear() {
    queue.length=0; last=-Infinity;
  }
  function next(video,busy,buffer) {
    const time=video.currentTime*1000;
    if (time<last || !buffer) {
      if (queue.length || time<last) clear();
    }
    // Prefer recent observations over a growing backlog. A 4500 ms queue
    // previously made every prediction on a slow camera too late for speech.
    while (queue.length && time-queue[0].time>460) queue.shift();
    const width=video.videoWidth,height=video.videoHeight;
    if (buffer && width && height && (busy || queue.length) && queue.length<3 && time-last>=210) {
      const frame=document.createElement('canvas');
      const scale=Math.min(1,512/Math.max(width,height));
      frame.width=Math.max(1,Math.round(width*scale));
      frame.height=Math.max(1,Math.round(height*scale));
      const ctx=frame.getContext('2d',{alpha:false});
      if (ctx) {
        ctx.drawImage(video,0,0,frame.width,frame.height);
        queue.push({frame,time});
        last=time;
      }
    }
    if (busy) return;
    if (queue.length) return queue.shift();
    if (time-last<64) return;
    last=time;
    return {frame:video,time};
  }
  return {next,clear};
}
