import {decodePrediction, FRAME_COUNT, preprocessSequence} from './uzsl.js';
import {chooseSign, wideInput} from './uzsl-wide.js';

async function classify(ort,session,name,features,dims,labels,diagnostic,shortlist) {
  const input=new ort.Tensor('float32',features,dims);
  const start=diagnostic && performance.now();
  const {logits}=await session.run({[name]:input});
  if (diagnostic) {
    diagnostic.ms=+(performance.now()-start).toFixed(2);
    diagnostic.input=input.dims;
    diagnostic.output=logits.dims;
    diagnostic.finite=features.every(Number.isFinite);
  }
  return decodePrediction(logits.data,{labels,diagnostic,shortlist});
}

// A variable-rate recording is not a list of 32 camera observations.
// Normalize the *feature time axis* only inside the fixed-shape model adapter.
// Do not fill the collector, extend the signal or invent a hand in an occlusion.
// The verification dictionary always sees the original observations.
export function normalizeTiming(frames,body,times) {
  const n=times.length;
  if(n<2 || frames.length!==n || body.length!==n ||
     times.some((t,i)=>!Number.isFinite(t) || (i && t<=times[i-1])))throw Error('Ishora kadrlari tartibsiz.');
  const sequence=[],poses=[];
  let next=1,previous=-1;
  for(let i=0;i<FRAME_COUNT;i++) {
    const t=times[0]+(times[n-1]-times[0])*i/(FRAME_COUNT-1);
    while(next<n-1 && times[next]<t)next++;
    const a=next-1,b=next;
    if(n>=FRAME_COUNT) {
      // Constrain nearest-time selection to distinct increasing indices.
      const k=Math.min(n-FRAME_COUNT+i, Math.max(previous+1,t-times[a]<=times[b]-t?a:b));
      sequence.push(frames[k]);poses.push(body[k]);previous=k;
      continue;
    }
    const mix=Math.max(0,Math.min(1,(t-times[a])/(times[b]-times[a])));
    const near=mix<.5?a:b;
    const xy=new Float32Array(frames[a].length);
    for(let j=0;j<xy.length;j+=2) {
      const present=k=>frames[k][j]!==0 || frames[k][j+1]!==0;
      for(let p=j;p<j+2;p++)xy[p]=present(a)&&present(b)
        ? frames[a][p]+mix*(frames[b][p]-frames[a][p]) : frames[near][p];
    }
    sequence.push(xy);
    poses.push(Float32Array.from(body[a],(v,j)=>Number.isFinite(v)&&Number.isFinite(body[b][j])
      ? v+mix*(body[b][j]-v) : body[near][j]));
  }
  return {sequence,poses};
}

export async function classifyClip(ort, sessions, labels, frames, body, diagnostic, times, ranks) {
  if(times) {
    if(diagnostic)diagnostic.observations=times.length;
    const input=normalizeTiming(frames,body,times);
    frames=input.sequence;
    body=input.poses;
  }
  const uzslr=await classify(ort,sessions[0],'landmarks',preprocessSequence(frames),
    [1,32,708],undefined,diagnostic?.narrow,ranks?.narrow);
  const bigru=body ? await classify(ort,sessions[1],'body',wideInput(body),
    [1,60,600],labels,diagnostic?.broad,ranks?.broad) : null;
  return {uzslr,bigru,combined:chooseSign(uzslr,bigru)};
}
