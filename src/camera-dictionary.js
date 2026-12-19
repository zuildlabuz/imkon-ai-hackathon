import {policy} from './sign-policy.js';
import {uzslrMotion} from './uzslr-motion.js';

// Compact dictionary of recorded Uzbek movements. Distances are measured
// relative to shoulder width, not a calibrated probability of correctness.
const frames=24, stride=24, rowSize=1+frames*stride;
const fingers=[0,4,8,12,16,20];

function present(points,i) {
  for(let k=0;k<12;k++)if(points[i+k]!==0)return true;
  return false;
}

function sample(body,times) {
  const input=new Float32Array(frames*stride);
  let seen=0,next=0;
  for(let i=0;i<frames;i++) {
    if(times) {
      const at=times[0]+i*(times.at(-1)-times[0])/(frames-1);
      while(next+1<times.length && Math.abs(times[next+1]-at)<Math.abs(times[next]-at))next++;
    }
    const row=body[times?next:Math.round(i*(body.length-1)/(frames-1))];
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
      prediction.score<policy.automatic || prediction.score>1 || !labels.includes(prediction.label) ||
      typeof prediction.text!=='string' || key(prediction.text)!==key(prediction.label))return false;
    return nearest(body)?.text===prediction.label;
  };
}

function nearestExample(labels,examples) {
  // Banded dynamic time warping with two rows of scratch storage. Discard
  // impossible matches early. Two recordings of one word cannot be runners-up.
  const costs=new Float32Array(labels.length);
  const maxCost=2*frames*(policy.distance+policy.separation);
  let prev=new Float32Array(frames+1),row=new Float32Array(frames+1);
  return function nearest(body,times) {
    if(!body?.length)return null;
    const input=sample(body,times);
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
    if(first>policy.distance||second-first<policy.separation)return null;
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
  if (!prediction) return match.distance<=policy.dictionaryOnly ?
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

// Deliberately session-only. Retain no frames, face or pose: just 24 samples
// of the two wrists and fingertips, relative to visible shoulders. No network.
export function createPersonalSigns() {
  const labels=[],examples=[[],[]];
  let matchers=[],pending;
  const limit=20;
  function extract({body,times}) {
    if(!times || times.length<policy.samples || times.length!==body?.length ||
       times.at(-1)-times[0]<policy.duration || times.some((t,i)=>!Number.isFinite(t) ||
         (i && (t<=times[i-1] || t-times[i-1]>policy.maxGap))))return null;
    const anchored=body.filter(row=>{
      const width=Math.hypot(row[44]-row[48],row[45]-row[49]);
      return Math.abs(width-1)<.02 && row[47]>.5 && row[51]>.5;
    });
    if(anchored.length<body.length*.8)return null;
    return sample(body,times);
  }
  function learn(word,clip) {
    const text=word.trim().replace(/\s+/gu,' ');
    if(!text || text.length>60 || !/[\p{L}\p{N}]/u.test(text))return {error:'Ishora nomini kiriting.'};
    if(labels.length>=limit)return {error:'20 ta ishora saqlandi. Yangisini qo‘shish uchun ro‘yxatni tozalang.'};
    if(labels.some(label=>key(text)===key(label)))return {error:'Bu nom allaqachon bor.'};
    const ref=extract(clip);
    if(!ref)return {error:'Yelka va qo‘llaringizni aniq ko‘rsating. Namunani takrorlang.'};
    if(matchers.some(test=>test(clip.body,clip.times)?.distance<=policy.dictionaryOnly))
      return {error:'Harakat oldingi ishoraga juda o‘xshash. Aniqroq ko‘rsating.'};
    if(!pending || key(pending.text)!==key(text)) {
      pending={text,ref};
      return {next:true};
    }
    const first=nearestExample([text],[{id:0,ref:pending.ref}]);
    if(!first(clip.body,clip.times))return {error:'Ikki harakat mos kelmadi. Birinchi ishorani yana takrorlang.'};
    const id=labels.push(text)-1;
    examples[0].push({id,ref:pending.ref});
    examples[1].push({id,ref});
    pending=undefined;
    matchers=examples.map(rows=>nearestExample(labels,rows));
    return {saved:text};
  }
  function lookup(clip) {
    if(!matchers.length || !extract(clip))return null;
    const [a,b]=matchers.map(test=>test(clip.body,clip.times));
    if(!a || a.text!==b?.text || Math.min(a.distance,b.distance)>policy.dictionaryOnly)return null;
    return {text:a.text,label:a.text,personal:true,reviewOnly:true};
  }
  return {learn,lookup,cancel(){pending=undefined;},get count(){return labels.length;},
    clear(){pending=undefined;labels.length=0;matchers=[];for(const rows of examples)rows.length=0;}};
}
