// Explicit, loopback-only support for live tuning. Never log video, landmark
// coordinates, labels, messages, room details or microphone input.
const enabled = typeof location !== 'undefined' &&
  ['localhost','127.0.0.1','[::1]'].includes(location.hostname) &&
  new URLSearchParams(location.search).get('cameraDebug')==='1';

export function traceCamera(event,metrics={}) {
  if (enabled) console.info('[Imkon camera]',event,JSON.stringify(metrics));
}

export function cameraMeter() {
  if (!enabled) return ()=>{};
  let start=0, frames=0, face=0, hands=0, both=0, maxLag=0;
  return (result,phase,lag,slow)=>{
    const now=performance.now();
    if (!frames) start=now;
    const left=result.leftHandLandmarks?.length===21,right=result.rightHandLandmarks?.length===21;
    if (result.faceLandmarks?.[1]) face++;
    if (left||right) hands++;
    if (left&&right) both++;
    maxLag=Math.max(maxLag,Math.round(lag));
    frames++;
    if (now-start>=2500) {
      traceCamera('tracking',{fps:+((frames-1)*1000/(now-start)).toFixed(1),frames,face,hands,both,maxLag,phase,slow,fast:!!result.fast,issue:result.cameraIssue});
      frames=face=hands=both=maxLag=0;
    }
  };
}
