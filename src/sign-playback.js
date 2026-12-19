import {policy} from './sign-policy.js';
import {SIGN_LABELS, signText} from './uzsl.js';
import {planPhrases} from './uzbek-phrases.js';
import {uzslrMotion} from './uzslr-motion.js';

function normalize(text) {
  return text.toLowerCase().replace(/[‘’ʻʼ`]/gu, "'").replaceAll('ğ',"g'").replaceAll('ö',"o'").replaceAll('ş','sh');
}
const wordPattern = /[\p{L}\p{N}]+(?:'[\p{L}\p{N}]*)*/gu;
const tokens = text => normalize(text).match(wordPattern) || [];

export function makeLexicon(index) {
  const words = new Map(), letters = new Map();
  for (const [name, motion] of Object.entries(index)) {
    const key = tokens(name).join(' ');
    if (!key) continue;
    const entry = {name, motion};
    const pair = key.split(' ');
    if (pair.length === 2 && pair[0] === pair[1]) letters.set(pair[0], entry);
    else words.set(key, entry);
  }
  const hasMotionIndex = words.size > 0;
  for (const label of SIGN_LABELS) {
    const name = signText(label), key = tokens(name).join(' ');
    if (words.has(key)) continue;
    const entry = {name, video:'/vision/sign-motion/uzslr/'+encodeURIComponent(label)+'.mp4'};
    // Keep these estimates out of the recognition verifier, which reads .motion.
    if (hasMotionIndex && uzslrMotion[label]) entry.playbackMotion = uzslrMotion[label];
    words.set(key, entry);
  }
  return {words, letters, maxWords:Math.max(...Array.from(words.keys(),k=>k.split(' ').length))};
}

export function planSigns(text, lexicon) {
  return planPhrases(text,lexicon);
}

async function readAsset(filename, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort', abort, {once:true});
  const timeout = setTimeout(abort, 10000);
  try {
    const response = await fetch('/vision/sign-motion/'+filename, {signal:controller.signal});
    if (!response.ok) throw Error('Ishora fayli ochilmadi.');
    return filename.endsWith('.json') ? await response.json() : await response.arrayBuffer();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

let lexiconRequest;
export function loadLexicon() {
  if (!lexiconRequest) lexiconRequest = readAsset('index.json').then(makeLexicon)
    .catch(error => {lexiconRequest=null;throw error;});
  return lexiconRequest;
}

export async function loadSignSteps(text) {
  if (!tokens(text).length) return [];
  return planSigns(text,await loadLexicon());
}

// The alphabet straddles two packs. Keep both plus two recent word packs
// (~2 MB total) so switching letters or replaying a phrase stays local.
const chunks=new Map();
export async function loadMotion([chunk, offset, frames, seconds], signal) {
  const width = 65*3;
  const bytes = chunks.get(chunk) ?? await readAsset(chunk+'.bin',signal);
  signal.throwIfAborted();
  if ((offset+frames*width)*2 > bytes.byteLength || !Number.isFinite(seconds) || seconds<=0) {
    chunks.delete(chunk);
    throw Error('Harakat namunasi to‘liq yuklanmadi.');
  }
  chunks.delete(chunk);
  chunks.set(chunk,bytes);
  if(chunks.size>4)chunks.delete(chunks.keys().next().value);
  const points = new Int16Array(new Int16Array(bytes,offset*2,frames*width));
  for (let i=width;i<points.length;i++) points[i] += points[i-width];
  return {points, frames, seconds:Math.max(.45,seconds), width, bounds:motionBounds(points,width)};
}

// Use a single camera framing for the whole clip, including raised fingers
// and low hands. Recentring each frame would erase part of the gesture.
function motionBounds(points, width) {
  let left = -1, right = 1, top = -1, bottom = 1;
  for (let frame=0;frame<points.length;frame+=width) {
    for (let joint=0;joint<51;joint++) {
      const p=frame+joint*3;
      const x=points[p]/1024, y=(points[p+1]-.06*points[p+2])/1024;
      left=Math.min(left,x);
      right=Math.max(right,x);
      top=Math.min(top,joint===0 ? y-.4 : y);
      bottom=Math.max(bottom,y);
    }
  }
  return {left,right,top,bottom};
}

const fingers = [[0,1,2,3,4],[0,5,6,7,8],[0,9,10,11,12],[0,13,14,15,16],[0,17,18,19,20],[5,9,13,17]];
export function drawMotion(canvas, motion, t) {
  const ctx=canvas.getContext('2d'); if (!ctx) return;
  const {points,frames,width,seconds} = motion;
  const at = Math.min(frames-1,t/seconds*(frames-1)), low = Math.floor(at), high = Math.ceil(at);
  function joint(i) {
    const p=low*width+i*3, q=high*width+i*3, alpha=at-low;
    const value=j=>(points[p+j]+alpha*(points[q+j]-points[p+j]))/1024;
    return [value(0), value(1), value(2)];
  }
  const {left,right,top,bottom}=motion.bounds;
  const padding=8;
  const scale=Math.min(canvas.height*.29,(canvas.width-2*padding)/(right-left),(canvas.height-2*padding)/(bottom-top));
  const originX=Math.max(padding-left*scale,Math.min(canvas.width/2,canvas.width-padding-right*scale));
  const originY=Math.max(padding-top*scale,Math.min(canvas.height*.48,canvas.height-padding-bottom*scale));
  const project=([x,y,z])=>[originX+x*scale,originY+(y-z*.06)*scale];
  const line=(indices,color,weight)=>{
    ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.lineJoin='round';ctx.lineCap='round';
    indices.forEach((i,j)=>{const [x,y]=project(joint(i));if(j===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});
    ctx.stroke();
  };
  ctx.fillStyle='#eef5fc';ctx.fillRect(0,0,canvas.width,canvas.height);
  line([7,1,2,8],'#526c85',6);line([1,3,5],'#526c85',6);line([2,4,6],'#526c85',6);
  const [hx,hy] = project(joint(0));
  ctx.beginPath();ctx.ellipse(hx,hy-scale*.1,scale*.23,scale*.30,0,0,Math.PI*2);ctx.strokeStyle='#647c93';ctx.lineWidth=3;ctx.stroke();
  for (const ids of [[51,53,52,54,51],[55,57,56,58,55],[59,60,61],[62,63,64]]) line(ids,'#334d69',2);
  for (const [start,color] of [[9,'#04685d'],[30,'#6f369c']]) {
    if (!joint(start).some(Boolean)) continue;
    for (const finger of fingers) line(finger.map(i=>i+start),color,3);
    for (const i of [4,8,12,16,20]) {
      const [x,y]=project(joint(start+i));ctx.beginPath();ctx.arc(x,y,2.5,0,2*Math.PI);ctx.fillStyle=color;ctx.fill();
    }
  }
}

// A separate geometric check for automatic speech. Compare both hands with the
// published example in shoulder-width units. Untracked joints give no positive evidence.
export function matchesReference(body, motion) {
  const steps=24, fingers=[0,4,8,12,16,20];
  function hand(sample,base,stride,scale) {
    const pts=fingers.map(j=>[sample[base+j*stride]/scale,sample[base+j*stride+1]/scale]);
    return pts.every(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)) && pts.some(([x,y])=>x!==0||y!==0)?pts:null;
  }
  const a=[],b=[];
  for(let t=0;t<steps;t++){
    const input=body[Math.round(t*(body.length-1)/(steps-1))];
    const start=Math.round(t*(motion.frames-1)/(steps-1))*motion.width;
    const ref=motion.points.subarray(start,start+motion.width);
    a.push([hand(input,132,3,1),hand(input,195,3,1)]);
    b.push([hand(ref,9*3,3,1024),hand(ref,30*3,3,1024)]);
  }
  if(a.filter(f=>f.some(Boolean)).length<steps*.8 || b.filter(f=>f.some(Boolean)).length<steps*.8)return false;
  function cost(q,r) {
    let total=0,count=0;
    for(let i=0;i<2;i++){
      if(!q[i]&&!r[i])continue;
      count++;
      if(!q[i]||!r[i]){total+=.65;continue;}
      total+=q[i].reduce((s,p,j)=>s+Math.hypot(p[0]-r[i][j][0],p[1]-r[i][j][1]),0)/fingers.length;
    }
    return count?total/count:1;
  }
  let previous=new Float64Array(steps+1).fill(Infinity);previous[0]=0;
  for(let i=1;i<=steps;i++){
    const row=new Float64Array(steps+1).fill(Infinity);
    for(let j=Math.max(1,i-4);j<=Math.min(steps,i+4);j++){
      const d=cost(a[i-1],b[j-1]);
      row[j]=Math.min(previous[j-1]+2*d,previous[j]+d,row[j-1]+d);
    }
    previous=row;
  }
  return previous[steps]/(2*steps)<=policy.distance;
}

function confident(value) {
  return !value?.reviewOnly && Number.isFinite(value?.score) && value.score>=policy.automatic && value.score<=1 &&
    typeof value.text==='string' && tokens(value.text).length>0;
}

export async function verifyForSpeech(value, body, signal) {
  if(signal.aborted || !confident(value))return false;
  if(value.agreed===true)return true;
  try {
    const lexicon=await loadLexicon();signal.throwIfAborted();
    const ref=lexicon.words.get(tokens(value.text).join(' '))?.motion;
    return ref?matchesReference(body,await loadMotion(ref,signal)):false;
  } catch {return false;}
}

export async function confirmForConversation(predict,value,clip,signal,onReject) {
  function reject(reason) {onReject?.(reason);return false;}
  const size=clip?.sequence?.length;
  if(signal.aborted || !confident(value) || !size || clip.body?.length!==size)return reject('invalid-clip');
  let check;
  if(clip.times) {
    const times=clip.times;
    if(size<policy.samples || times.length!==size || times.at(-1)-times[0]<policy.duration ||
       times.some((t,i)=>!Number.isFinite(t) || (i && t<=times[i-1])))return reject('invalid-clip');
    // Trim real observations on both sides. Keep their timestamps aligned,
    // including when the camera changes speed mid-sign.
    const trim=Math.max(1,Math.round(size/8));
    check=await predict(clip.sequence.slice(trim,-trim),clip.body.slice(trim,-trim),times.slice(trim,-trim),true);
  } else {
    if(size!==32)return reject('invalid-clip');
    const indices=Array.from({length:32},(_,i)=>4+Math.round(i*23/31));
    check=await predict(indices.map(i=>clip.sequence[i]),indices.map(i=>clip.body[i]));
  }
  if(signal.aborted)return reject('aborted');
  const corroborated=async(a,b)=>{
    const match=await predict(clip.sequence.slice(a,b),clip.body.slice(a,b),clip.times.slice(a,b));
    return !signal.aborted && confident(match) && match.reference===true &&
      normalize(match.text)===normalize(value.text);
  };
  // The symmetric crop may remove the defining opening hand shape. Never
  // override a competing label or a review-only result. With no centre label,
  // require THREE growing windows with high confidence and geometric matches.
  if(check==null && value.reference===true && clip.times && size>=12){
    const times=clip.times;
    const before=i=>times.findLastIndex((t,j)=>j<i && t<=times[i]-85);
    const middle=before(size-1),early=before(middle);
    if(early>=policy.samples-1 && times[early]-times[0]>=policy.duration &&
       await corroborated(0,early+1) && await corroborated(0,middle+1))return true;
  }
  if(!confident(check))return reject('center-unconfirmed');
  if(normalize(check.text)!==normalize(value.text))return reject('label-mismatch');
  // The local dictionary includes alternate recordings of the same sign.
  // Require the same neural label on both windows before trusting a match.
  if (value.reference && check.reference) return true;
  const supported=await verifyForSpeech({...value,agreed:value.agreed===true&&check.agreed===true},clip.body,signal);
  if(supported)return true;
  // A long motion can begin with the hands moving into position. If both
  // neural passes already agree at the required confidence, try a single
  // overlapping window without that lead-in. Both new windows must pass
  // the same confidence check AND independently match a recorded reference.
  if(clip.times && size>=16 && clip.elapsed>=policy.window && !signal.aborted){
    const start=Math.round(size/4),trim=Math.max(1,Math.round((size-start)/8));
    if(await corroborated(start,size) && await corroborated(start+trim,size-trim))return true;
  }
  return reject('no-reference-match');
}
