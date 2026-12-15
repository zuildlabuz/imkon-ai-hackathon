import {validHand} from './hand-tracking.js';
import {bodyPoints} from './uzsl-wide.js';
// UzSLR input contract: 32 frames, 118 face/hand points, xy + temporal differences.
export const SIGN_LABELS=['assalomu_alaykum','bahor','birga',"bo'sh",'bosh_kiyim','boshlanishi','bozor','eshik','futbol','iltimos','internet','javob','jismoniy_tarbiya','karam','kartoshka','kichik','kitob',"ko'prik",'likopcha','maktab','mehmonxona','mehribon','metro','musiqa',"o'simlik_yog'i", "o'ynash",'ochish','ot','ovqat_tayyorlash','oxiri','poezd','pomidor','qidirish','qish',"qo'ziqorin",'qor',"qorong'i",'quyon','restoran',"sariyog'",'shokolad','sovun','stakan','televizor','tosh','toza','turish',"yomg'ir",'yopish','yordam_berish'];
export const FACE_POINTS=[0,61,185,40,39,37,267,269,270,409,291,146,91,181,84,17,314,405,321,375,78,191,80,81,82,13,312,311,310,415,95,88,178,87,14,317,402,318,324,308];
export const EYE_POINTS=[33,7,163,144,145,153,154,155,133,246,161,160,159,158,157,173,263,249,390,373,374,380,381,382,362,466,388,387,386,385,384,398];
export const POINT_COUNT=118, FRAME_COUNT=32, CHANNELS=708;
export const signText = label => label === 'poezd' ? 'poyezd' : label.replaceAll('_', ' ').replaceAll("'", '‘');
export function selectPoints(result){
 const face=result.faceLandmarks||[];
 const points=[...FACE_POINTS.map(i=>face[i]),...Array.from({length:21},(_,i)=>result.leftHandLandmarks?.[i]),...Array.from({length:21},(_,i)=>result.rightHandLandmarks?.[i]),...[1,2,98,327,...EYE_POINTS].map(i=>face[i])];
 return Float32Array.from(points.flatMap(p=>[Number.isFinite(p?.x)?p.x:0,Number.isFinite(p?.y)?p.y:0]));
}
export function preprocessSequence(frames){
 if(frames.length!==FRAME_COUNT||frames.some(f=>f.length!==POINT_COUNT*2||f.some(v=>!Number.isFinite(v))))throw new Error('UzSL: 32 ta to‘liq kadr kerak.');
 const center=[0,0],centerIndex=FACE_POINTS.indexOf(17)*2;
 for(const f of frames)for(let axis=0;axis<2;axis++)center[axis]+=f[centerIndex+axis]/FRAME_COUNT;
 const mean=[0,0],variance=[0,0],count=FRAME_COUNT*POINT_COUNT;
 for(const f of frames)for(let j=0;j<f.length;j++)mean[j%2]+=(f[j]-center[j%2])/count;
 for(const f of frames)for(let j=0;j<f.length;j++)variance[j%2]+=((f[j]-center[j%2])-mean[j%2])**2/count;
 const std=variance.map(v=>Math.max(Math.sqrt(v),1e-6));
 const normalized=frames.map(f=>Float32Array.from(f,(x,j)=>(x-center[j%2])/std[j%2]));
 const output=new Float32Array(FRAME_COUNT*CHANNELS),width=POINT_COUNT*2;
 for(let t=0;t<FRAME_COUNT;t++)for(let j=0;j<width;j++){
  output[t*CHANNELS+j]=normalized[t][j];
  output[t*CHANNELS+width+j]=t?normalized[t][j]-normalized[t-1][j]:0;
  output[t*CHANNELS+width*2+j]=t<FRAME_COUNT-2?normalized[t+2][j]-normalized[t][j]:0;
 }
 return output;
}
export function decodePrediction(logits,{threshold=.85,margin=.25,labels=SIGN_LABELS,diagnostic}={}){
 if(logits.length!==labels.length||Array.from(logits).some(v=>!Number.isFinite(v))){
  if(diagnostic)diagnostic.reason='invalid-logits';
  return null;
 }
 const max=Math.max(...logits),values=Array.from(logits,x=>Math.exp(x-max)),sum=values.reduce((a,b)=>a+b,0);
 const ranked=values.map((v,index)=>({index,score:v/sum})).sort((a,b)=>b.score-a.score);
 const reason=ranked[0].score<threshold?'below-threshold':ranked[0].score-ranked[1].score<margin?'low-margin':null;
 if(diagnostic){
  diagnostic.reason=reason;
  diagnostic.top5=ranked.slice(0,5).map(({index,score})=>({index,label:labels[index],logit:logits[index],score}));
 }
 if(reason)return null;
 const top=ranked[0];return {label:labels[top.index],text:signText(labels[top.index]),score:top.score};
}
const MIN_SAMPLES = 8;
const MIN_DURATION_MS = 400;
export const MAX_DURATION_MS = 2400;
const RELEASE_MS = 320;
const MAX_GAP_MS = 500;
// Seven valid inter-frame gaps are enough for eight observations on a slow device.
const SPARSE_LIMIT_MS = (MIN_SAMPLES - 1) * MAX_GAP_MS;
const REST_MS = 520;
const HAND_START = FACE_POINTS.length;
const NOSE = HAND_START + 42;
const EYE = NOSE + 4;

const validPoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
export const trackedHand = points => validHand(points);

// Remove head translation and scale before checking for a held pose. Use the middle
// 80% of positions so a single jump or a temporarily missing hand cannot start a word.
function hasMotion(samples) {
  const positions = samples.map(({points}) => {
    const span = Math.hypot(points[EYE*2] - points[(EYE+16)*2], points[EYE*2+1] - points[(EYE+16)*2+1]);
    return {points, span: Math.max(.04, span)};
  });
  let moving = 0;
  for (let index = HAND_START; index < NOSE; index++) {
    const x = [], y = [];
    for (const {points, span} of positions) {
      const px = points[index*2], py = points[index*2+1];
      if (px === 0 && py === 0) continue;
      x.push((px - points[NOSE*2]) / span);
      y.push((py - points[NOSE*2+1]) / span);
    }
    if (x.length < MIN_SAMPLES) continue;
    const spread = values => {
      values.sort((a,b) => a-b);
      const trim = Math.max(1, Math.floor(values.length * .1));
      return values[values.length-1-trim] - values[trim];
    };
    if (Math.hypot(spread(x), spread(y)) > .10 && ++moving >= 2) return true;
  }
  return false;
}

// Preserve the ends of the sign and sample in video time, including on variable-FPS cameras.
function modelFrames(samples) {
  const start = samples[0].time;
  const duration = samples.at(-1).time - start;
  let next = 0;
  return Array.from({length: FRAME_COUNT}, (_, i) => {
    const at = start + duration * i / (FRAME_COUNT-1);
    while (next+1 < samples.length && Math.abs(samples[next+1].time-at) < Math.abs(samples[next].time-at)) next++;
    return samples[next];
  });
}

export function prepareClip(clip) {
    if (!clip.length) return {phase:'short',elapsed:0};
    const duration = clip.at(-1).time - clip[0].time;
    if (clip.length < MIN_SAMPLES || duration < MIN_DURATION_MS) return {phase:'short', elapsed:0};
    if (!hasMotion(clip)) return {phase:'still', elapsed:0};
    const sampled = modelFrames(clip);
    return {phase:'analyzing', elapsed:duration, start:clip[0].time, end:clip.at(-1).time, sequence:sampled.map(f=>f.points), body:sampled.map(f=>f.body)};
}

export function createSignCollector({continuous=false,diagnose}={}) {
  const separator=continuous ? 220 : RELEASE_MS;
  let samples = [], lastTime = null, handsAway = null, locked = false;
  let anchor = null, anchorTime = 0, heldSamples=0, resting = false, boundaryEnd=-Infinity;
  let extending=false, missed=0;

  function resetRest() { anchor = null; heldSamples=0; resting = false; }

  // A brief pause is a turn boundary even when the hands stay in the camera.
  // Face-relative wrist and fingertip positions ignore small movements of the head
  // and camera. A missing or newly visible hand must start a fresh measurement.
  function handPose(result) {
    const face = result.faceLandmarks, nose = face[1];
    const scale = Math.max(.06, Math.hypot(face[33].x-face[263].x, face[33].y-face[263].y));
    return [result.leftHandLandmarks,result.rightHandLandmarks].map(hand => {
      if (!trackedHand(hand)) return null;
      return [0,4,8,12,16,20].map(i => [(hand[i].x-nose.x)/scale,(hand[i].y-nose.y)/scale]);
    });
  }
  function isHeld(result, time) {
    const pose = handPose(result);
    const still = anchor && pose.every((hand,side) => {
      const before = anchor[side];
      if (!hand || !before) return hand === before;
      const drift=hand.map(([x,y],i)=>Math.hypot(x-before[i][0],y-before[i][1]));
      // A lone fingertip can jump when it passes in front of another.
      return continuous ? drift[0]<=.16 && drift.filter(d=>d<=.16).length>=5 : drift.every(d=>d<=.14);
    });
    if (!still) { anchor = pose; anchorTime = time; heldSamples=1; resting = false; }
    else heldSamples++;
    // Two slow observations at a turn in the motion are not a pause.
    return continuous ? heldSamples>=3 && time-anchorTime>=310 : time-anchorTime>=REST_MS;
  }

  function reset(reason='reset') {
    diagnose?.('sequence',{buffered:0,reset:reason});
    samples = [];
    lastTime = null;
    extending=false;
    missed=0;
    boundaryEnd=-Infinity;
    handsAway = null;
    locked = false;
    resetRest();
  }

  function finish() {
    const clip = samples;
    extending=false;
    samples = [];
    const result=prepareClip(clip);
    if(diagnose) {
      const selected=result.sequence||[];
      diagnose('clip',{raw:clip.length,selected:selected.length,repeated:selected.length-new Set(selected).size,
        duration:Math.round(clip.length?clip.at(-1).time-clip[0].time:0),result:result.phase});
    }
    if(continuous && result.phase==='short' && clip[0]?.time<=boundaryEnd && clip.at(-1)?.time-boundaryEnd<400)
      return {phase:'rest',elapsed:0};
    return result;
  }

  function capture(result, time) {
    if (!samples.length || time - samples.at(-1).time >= 30) {
      samples.push({time, points:selectPoints(result), body:bodyPoints(result)});
    }
  }

  function collect(result, time, paused = false, allowVisiblePause = false) {
    if (!Number.isFinite(time) || time<0 || time===lastTime) {
      diagnose?.('invalid',time===lastTime?'duplicate-time':'invalid-time');
      return {phase:samples.length?'capturing':'ready',elapsed:samples.length?samples.at(-1).time-samples[0].time:0,ignored:true};
    }
    if (lastTime !== null && (time-lastTime > MAX_GAP_MS || time < lastTime)) {
      diagnose?.('sequence',{reset:time<lastTime?'clock-reversed':'frame-gap'});
      samples = [];
      handsAway = null;
      extending=false;
      resetRest();
    }
    lastTime = time;
    const elapsed = samples.length ? samples.at(-1).time - samples[0].time : 0;
    const face = result.faceLandmarks;
    if (![1, 17, 33, 263].every(index => validPoint(face?.[index]))) {
      resetRest();
      handsAway = null;
      if (samples.length && time-samples.at(-1).time >= RELEASE_MS) {
        diagnose?.('sequence',{reset:'lost-face'});
        extending=false;
        samples=[];
      }
      return {phase:'face', elapsed:0};
    }
    const left=trackedHand(result.leftHandLandmarks),right=trackedHand(result.rightHandLandmarks);
    if ((!left && result.leftHandLandmarks) || (!right && result.rightHandLandmarks)) {
      diagnose?.('invalid','malformed-hand');
      result={...result,leftHandLandmarks:left?result.leftHandLandmarks:undefined,
        rightHandLandmarks:right?result.rightHandLandmarks:undefined};
    }
    if (!left && !right) {
      resetRest();
      if(handsAway===null)missed=0;
      missed++;
      handsAway ??= time;
      if (time - handsAway >= separator) {
        locked = false;
        if (samples.length) return finish();
      }
      return {phase: samples.length ? 'capturing' : 'ready', elapsed};
    }
    // At 3–4 FPS even one missed frame exceeds 220 ms. Keep a brief
    // dropout within a gesture, but never bridge two separate movements.
    const isolatedMiss=continuous && missed===1 && samples.length && time-samples.at(-1).time<=MAX_GAP_MS;
    if (handsAway !== null && !isolatedMiss && time-handsAway >= separator) {
      locked = false;
      handsAway = null;
      if (samples.length) return finish();
    }
    handsAway = null;
    const held=allowVisiblePause && isHeld(result,time);
    if(extending && (!held || paused || time-anchorTime>900)){
      // The end pose changed before we had enough samples. Keep the
      // new motion separate, and report the previous fragment as short.
      extending=false;
      const short=finish();
      if(!paused && !held)capture(result,time);
      return short;
    }
    if (held) {
      if (!resting) {
        resting = true;
        locked = false;
        const moving = samples.some(sample => sample.time < anchorTime);
        if (moving && !paused) {
          // Retain a little of the final pose. On a slow camera the eighth
          // actual observation can arrive during the hold, even on this frame.
          capture(result, time);
          // A slow camera may have seen only six or seven frames when
          // the end pose first stabilizes. Use actual observations of
          // that same pose. Never pad the buffer or join the next sign.
          if (continuous && samples.length>=MIN_SAMPLES-2 && samples.length<MIN_SAMPLES &&
              time-anchorTime<900) {
            extending=true;
            resting=false;
            return {phase:'capturing',elapsed:time-samples[0].time};
          }
          while (samples.length > MIN_SAMPLES && samples.at(-1).time > anchorTime+150
            && samples.at(-2).time - samples[0].time >= MIN_DURATION_MS) samples.pop();
          return finish();
        }
        if(samples.length)diagnose?.('sequence',{reset:paused?'paused':'stationary'});
        samples = [];
      }
      return {phase:'rest',elapsed:0};
    }
    if (!allowVisiblePause) resetRest();
    if (locked || paused) return {phase:'release', elapsed:0};
    capture(result, time);
    const duration = samples.at(-1).time - samples[0].time;
    const waitingForSamples = samples.length < MIN_SAMPLES && duration < SPARSE_LIMIT_MS;
    if (duration < MAX_DURATION_MS || waitingForSamples) return {phase:'capturing', elapsed:duration};
    if(continuous) {
      // Keep the boundary of a long stream instead of rejecting all further
      // movement until the signer takes both hands out of the camera.
      const boundary=samples.filter(s=>time-s.time<=300);
      const clip=finish();
      samples=boundary;boundaryEnd=time;
      return {...clip,rolling:true};
    }
    locked = true;
    return finish();
  }

  if (!diagnose) return {reset,push:collect};
  return {reset,push(result,time,paused,allowVisiblePause){
    const clip=collect(result,time,paused,allowVisiblePause);
    const ms=samples.length ? Math.round(samples.at(-1).time-samples[0].time) : 0;
    diagnose('sequence',{buffered:samples.length,minSamples:MIN_SAMPLES,ms,minMs:MIN_DURATION_MS,
      phase:clip.phase,complete:samples.length>=MIN_SAMPLES && ms>=MIN_DURATION_MS});
    return clip;
  }};
}
