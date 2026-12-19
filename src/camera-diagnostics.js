// Explicit loopback-only support. Console traces contain counters, never
// video, landmark coordinates, labels, messages, IDs or microphone input.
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

// The local inspector is transient. Never send its labels to console, storage
// or the network. Keep just the most recent frame and prediction pair.
export const cameraDebug=enabled;

export function handQuality(hand,classification) {
  const points=hand||[];
  const good=points.filter(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y)&&Number.isFinite(p?.z));
  const visibility=good.map(p=>p.visibility).filter(Number.isFinite);
  return {xyz:good.length,detected:good.length===21,
    // Tasks returns a zero-filled optional field, not a probability.
    visibility:visibility.some(v=>v!==0)?Math.min(...visibility):null,
    handedness:classification?.categoryName??null,confidence:classification?.score??null};
}

export function cameraInspector(element) {
  if(!enabled || !element)return;
  const state={recognition:'TRACKING',speech:{state:'IDLE'},camera:{status:'loading'},models:{status:'loading'},sequence:{},counts:{
    processed:0,missingFace:0,noHands:0,missingLeft:0,missingRight:0,skippedMediaFrames:0,
    bothHands:0,verified:0,rejected:0,probes:0,duplicates:0,spokenRequests:0,played:0,frameGaps:0,shortClips:0,stalePose:0,invalid:0
  }};
  let paint=-Infinity,previousFrames,windowStart=0,n=0,firstTime,firstCount;
  return (event,value)=>{
    const now=performance.now(),counts=state.counts;
    if(event==='frame'){
      const {result,lag,time,totalFrames,phase,workMs,overloaded}=value;
      const left=handQuality(result.leftHandLandmarks,result.leftClassification);
      const right=handQuality(result.rightHandLandmarks,result.rightClassification);
      counts.processed++;
      if(left.detected&&right.detected)counts.bothHands++;
      state.camera.bothHandsPercent=+(counts.bothHands*100/counts.processed).toFixed(1);
      if(state.recognition!=='CLASSIFYING'){
        state.recognition=phase==='capturing'?'COLLECTING':phase==='analyzing'?'CLASSIFYING':
          phase==='release'||(phase==='rest'&&state.recognition==='CONFIRMED')?'COOLDOWN':'TRACKING';
      }
      if(result.invalidHand)counts.invalid++;
      if(Number.isFinite(totalFrames)){
        if(firstCount===undefined || totalFrames<firstCount || time<firstTime){
          firstCount=totalFrames;firstTime=time;
        }
        if(time-firstTime>=1000)state.camera.captureFps=+((totalFrames-firstCount)*1000/(time-firstTime)).toFixed(1);
      }
      if (result.anchorAgeMs>950) counts.stalePose++;
      if(!left.detected)counts.missingLeft++;
      if(!right.detected)counts.missingRight++;
      if(!result.faceLandmarks?.[17])counts.missingFace++;
      if(!left.detected&&!right.detected)counts.noHands++;
      if(Number.isFinite(totalFrames)&&Number.isFinite(previousFrames))
        counts.skippedMediaFrames+=Math.max(0,totalFrames-previousFrames-1);
      previousFrames=totalFrames;
      if(!windowStart)windowStart=now;
      else n++;
      if(now-windowStart>=1000){
        state.camera.fps=+(1000*n/(now-windowStart)).toFixed(1);
        n=0;windowStart=now;
      }
      Object.assign(state.camera,{timeMs:Math.round(time),lagMs:Math.round(lag),
        workMs:Math.round(workMs),overloaded,anchorAgeMs:result.anchorAgeMs??0,
        captureMs:value.captureMs,queueMs:value.queueMs,bufferMs:value.bufferMs,
        delegate:result.delegate,detectMs:result.detectMs,
        tracker:result.fast?'Hands':'Holistic',phase,facePoints:result.faceLandmarks?.length||0,left,right});
    } else if(event==='invalid'){
      counts.invalid++;
      state.sequence.lastInvalid=value;
      return;
    } else if(event==='sequence') {
      if(value.reset==='frame-gap')counts.frameGaps++;
      Object.assign(state.sequence,value);
      return;
    } else if(event==='clip'){
      if(value.result==='short')counts.shortClips++;
      state.clip=value;
    } else if(event==='cancelled'){
      state.recognition='TRACKING';
      state.checking=false;
    } else if(event==='decision'){
      if(value.probe)counts.probes++;
      if(value.reason==='duplicate')counts.duplicates++;
      else if(value.accepted)counts.verified++;
      else if(!value.probe)counts.rejected++;
      state.recognition=value.accepted?'CONFIRMED':value.reason==='duplicate'?'COOLDOWN':value.probe?'COLLECTING':'TRACKING';
      if(value.accepted)state.confirmed=value;
      state.checking=false;
      state.decision=value;
    } else if(event==='automatic'){
      counts.spokenRequests++;
    } else if(event==='audio'){
      if(value.state==='ENDED')counts.played++;
      state.speech=value;
    } else if(event==='prediction'){
      if(state.checking)state.verification=value;
      else {state.primary=value;delete state.verification;}
    } else if(event==='checking'){
      state.recognition='CLASSIFYING';
      state.checking=value;
    } else state[event]=value;
    if(event==='frame'&&now-paint<220)return;
    paint=now;
    element.textContent=JSON.stringify(state,null,1);
  };
}

// An opt-in per-utterance clock. The queue keeps the callback local and never
// serializes it into a chat message or a request to the speech provider.
export function speechTiming(report,endAt,collectionMs) {
  const confirmed=performance.now();
  let queuedMs=0;
  return data=>{
    if(data.state==='REQUESTING')queuedMs=Math.round(performance.now()-confirmed);
    const recognitionMs=Math.round(confirmed-endAt);
    const total=ms=>recognitionMs+queuedMs+ms;
    const state=data.state || (data.failedMs!=null?'FAILED':data.abortedMs!=null?'ABORTED':data.completeMs!=null?'ENDED':data.firstAudioMs!=null?'SPEAKING':'REQUESTING');
    const metrics={state,recognitionMs,queuedMs,...data};
    if(data.remote && state==='SPEAKING')metrics.remoteReceiptMs=Math.round(performance.now()-endAt);
    if(data.firstAudioMs!=null){
      metrics.signToAudioMs=total(data.firstAudioMs);
      metrics.startToAudioMs=Math.round(collectionMs)+metrics.signToAudioMs;
    }
    if(data.completeMs!=null)metrics.signToEndMs=total(data.completeMs);
    report('audio',metrics);
    if(state==='SPEAKING'||state==='ENDED')traceCamera('sign-to-speech',metrics);
  };
}
