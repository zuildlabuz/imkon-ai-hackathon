import {uzslrMotion} from './uzslr-motion.js';

// Compact dictionary of recorded Uzbek movements. Distances are measured
// relative to shoulder width, not a calibrated probability of correctness.
const frames=24, stride=24, rowSize=1+frames*stride;
const fingers=[0,4,8,12,16,20];

function present(points,i) {
  for(let k=0;k<12;k++)if(points[i+k]!==0)return true;
  return false;
}

function sample(body) {
  const input=new Float32Array(frames*stride);
  let seen=0;
  for(let i=0;i<frames;i++) {
    const row=body[Math.round(i*(body.length-1)/(frames-1))];
    let valid=false;
    for(const hand of [0,1]) {
      const start=i*stride+hand*12;
      let j=start;
      for(const finger of fingers) {
        const k=132+63*hand+3*finger;
        const x=row[k],y=row[k+1];
        if(!Number.isFinite(x)||!Number.isFinite(y)){
          input.fill(0,start,start+12);break;
        }
        input[j++]=x; input[j++]=y;
      }
      valid ||= present(input,start);
    }
    if(valid)seen++;
  }
  return seen>=frames*.8 ? input : null;
}

function distance(q,i,r,j) {
  let count=0,total=0;
  for(let h=0;h<2;h++,i+=12,j+=12) {
    const a=present(q,i),b=present(r,j);
    if(!a&&!b)continue;
    count++;
    if(!a||!b){total+=.65;continue;}
    let sum=0;
    for(let k=0;k<12;k+=2) {
      const x=q[i+k]-r[j+k],y=q[i+k+1]-r[j+k+1];
      sum+=Math.sqrt(x*x+y*y);
    }
    total+=sum/6;
  }
  return count?total/count:1;
}

export function cameraDictionary(buffer,labels) {
  if(!buffer.byteLength || buffer.byteLength%(rowSize*2))throw Error('Ishora lug‘ati ochilmadi.');
  const data=new Int16Array(buffer);
  const examples=[];
  for(let p=0;p<data.length;p+=rowSize) {
    const label=labels[data[p]];
    if(!label)throw Error('Ishora nomi topilmadi.');
    if(/^(\S+) \1$/iu.test(label))continue; // fingerspelling
    const ref=new Float32Array(rowSize-1);
    let seen=0;
    for(let i=0;i<ref.length;i++) {
      ref[i]=(i>=stride?ref[i-stride]:0)+data[p+1+i]/1024;
      if(i%stride===stride-1 && (present(ref,i-23)||present(ref,i-11)))seen++;
    }
    if(seen>=frames*.8)examples.push({id:data[p],ref});
  }
  return nearestExample(labels,examples);
}

// Only reuse the label order, never the avatar's repaired movement data.
// The separate UzSLR check uses absolute, observed hand positions.
export function uzslrCameraVerifier(buffer) {
  const labels=Object.keys(uzslrMotion);
  const width=frames*stride;
  if(buffer.byteLength!==labels.length*width*2)throw Error('Ishora namunalari to‘liq yuklanmadi.');
  const data=new Int16Array(buffer);
  const examples=labels.flatMap((_,id)=>{
    const ref=Float32Array.from(data.subarray(id*width,(id+1)*width),v=>v/1024);
    const middle=new Float32Array(width);
    for(let i=0;i<width;i+=stride){
      if(!present(ref,i)&&!present(ref,i+12))throw Error('Ishora namunasi buzilgan.');
      // confirmForConversation also asks about frames 4–27 of 32. Match
      // that crop without inventing coordinates or loosening the DTW bound.
      const offset=Math.round((4+i/stride)*(frames-1)/31)*stride;
      middle.set(ref.subarray(offset,offset+stride),i);
    }
    return [{id,ref},{id,ref:middle}];
  });
  const nearest=nearestExample(labels,examples);
  return (prediction,body)=>{
    if(!prediction || prediction.reviewOnly || !Number.isFinite(prediction.score) ||
      prediction.score<.95 || prediction.score>1 || !labels.includes(prediction.label) ||
      typeof prediction.text!=='string' || key(prediction.text)!==key(prediction.label))return false;
    return nearest(body)?.text===prediction.label;
  };
}

function nearestExample(labels,examples) {
  // Banded dynamic time warping with two rows of scratch storage. Discard
  // impossible matches early. Two recordings of one word cannot be runners-up.
  const costs=new Float32Array(labels.length);
  const maxCost=2*frames*(.12+.025);
  let prev=new Float32Array(frames+1),row=new Float32Array(frames+1);
  return function nearest(body) {
    if(!body?.length)return null;
    const input=sample(body);
    if(!input)return null;
    costs.fill(Infinity);
    nextExample: for(const {id,ref} of examples) {
      prev.fill(Infinity);prev[0]=0;
      for(let i=1;i<=frames;i++) {
        row.fill(Infinity);
        let best=Infinity;
        for(let j=Math.max(1,i-4);j<=Math.min(frames,i+4);j++) {
          const d=distance(input,(i-1)*stride,ref,(j-1)*stride);
          row[j]=Math.min(prev[j-1]+d,prev[j],row[j-1])+d;
          best=Math.min(best,row[j]);
        }
        if(best>maxCost)continue nextExample;
        const swap=prev;prev=row;row=swap;
      }
      costs[id]=Math.min(costs[id],prev[frames]/(2*frames));
    }
    let first=Infinity,second=Infinity,label;
    for(let i=0;i<costs.length;i++){
      if(costs[i]<first){second=first;first=costs[i];label=labels[i];}
      else if(costs[i]<second)second=costs[i];
    }
    if(first>.12||second-first<.025)return null;
    return {text:label,distance:first};
  };
}

function key(label) {
  return label.toLowerCase().replace(/[‘’ʻʼ]/g,"'").replaceAll('_',' ');
}

// The nearest recording by itself can only produce a review suggestion.
// Contradictions also require confirmation, regardless of network confidence.
export function reconcileCameraWord(prediction,match) {
  if (!match) return prediction;
  if (!prediction) return match.distance<=.09 ?
    {label:match.text,text:match.text,reviewOnly:true} : null;
  if(key(prediction.text)!==key(match.text)) {
    return {...prediction,reviewOnly:true};
  }
  return {...prediction,reference:true};
}

// An extra reference can corroborate a confident narrow prediction only.
// Never create a suggestion from a rendering, overrule a dictionary match,
// or override a conflicting broad prediction in either time window.
export function cameraEvidence({combined,uzslr,bigru},body,nearest,verifyUzslr) {
  const match=nearest?.(body);
  if(nearest && !match && uzslr && !bigru && combined?.label===uzslr.label && verifyUzslr?.(combined,body)){
    return {...combined,reference:true};
  }
  return reconcileCameraWord(combined,match);
}
