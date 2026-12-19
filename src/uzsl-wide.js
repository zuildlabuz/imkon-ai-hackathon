import {policy} from './sign-policy.js';
// Shoulder-relative input used by the pinned Uzbek Sign Language AI BiGRU.
const brows = [33,133,159,145,362,263,386,374,70,105,107,300,334,336];

export function bodyPoints(result) {
  const out = new Float32Array(300).fill(NaN);
  const left=result.poseLandmarks?.[11], right=result.poseLandmarks?.[12];
  const cx=left&&right?(left.x+right.x)/2:.5, cy=left&&right?(left.y+right.y)/2:.5;
  // Holistic normalizes x and z to width, but y to height. Convert camera
  // displacements to the dictionary's 16:9 frame before shoulder scaling.
  // File inputs have no frameAspect and keep their original coordinates.
  const aspect=result.frameAspect;
  const yScale=Number.isFinite(aspect) && aspect>0 ? (16/9)/aspect : 1;
  const width=left&&right?Math.hypot(left.x-right.x,(left.y-right.y)*yScale):0, scale=width>.05?width:1;
  function write(point, offset) {
    if(!point)return;
    out[offset]=(point.x-cx)/scale;out[offset+1]=(point.y-cy)*yScale/scale;out[offset+2]=point.z/scale;
  }
  result.poseLandmarks?.slice(0,33).forEach((p,i)=>{write(p,i*4);out[i*4+3]=p.visibility;});
  result.leftHandLandmarks?.slice(0,21).forEach((p,i)=>write(p,132+i*3));
  result.rightHandLandmarks?.slice(0,21).forEach((p,i)=>write(p,195+i*3));
  brows.forEach((idx,i)=>write(result.faceLandmarks?.[idx],258+i*3));
  return out;
}

export function wideInput(frames) {
  const out=new Float32Array(60*600);
  for(let col=0;col<300;col++){
    const valid=[];
    for(let i=0;i<frames.length;i++)if(Number.isFinite(frames[i][col]))valid.push(i);
    if(!valid.length)continue;
    let right=0;
    for(let t=0;t<60;t++){
      const at=t*(frames.length-1)/59;
      while(right<valid.length-1 && valid[right]<at)right++;
      const b=valid[right],a=valid[Math.max(0,right-1)];
      const alpha=a===b?0:Math.max(0,Math.min(1,(at-a)/(b-a)));
      const offset=t*600+col;
      out[offset]=frames[a][col]+(frames[b][col]-frames[a][col])*alpha;
      if(t)out[offset+300]=3*(out[offset]-out[offset-600]);
    }
  }
  return out;
}

const comparable = text => text.toLowerCase().replace(/[‘’ʻʼ]/g,"'").replaceAll('_',' ');
export function chooseSign(small, wide) {
  if(!small || !wide)return small || wide;
  if(comparable(small.text)===comparable(wide.text))return {...small,score:Math.min(small.score,wide.score),agreed:true};
  // Disagreeing closed-set classifiers need stronger evidence. Do not compare their
  // raw probabilities as if scores from two different vocabularies were calibrated.
  const a=small.score>=policy.automatic,b=wide.score>=policy.automatic;
  if(a===b)return null;
  return a?small:wide;
}
