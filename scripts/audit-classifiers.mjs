// Isolated classifier audit. No camera, TTS, remote fetches, or raw landmarks in the report.
// node scripts/audit-classifiers.mjs /path/to/fixtures > results.json
// fixtures: short-input.json [{source,label,s:32x236 XY,b:32x300 XYZ/visibility, null=missing}]
// and lesson-{48,56}.jsonl produced by scripts/extract-sign-frames.py. Labels: evaluation/uzsl.json.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {SIGN_LABELS,selectPoints,signText} from '../src/uzsl.js';
import {bodyPoints} from '../src/uzsl-wide.js';
import {classifyClip} from '../src/uzsl-inference.js';
import {cameraDictionary,cameraEvidence,uzslrCameraVerifier} from '../src/camera-dictionary.js';
import {confirmForConversation} from '../src/sign-playback.js';

const dir=process.argv[2];
if(!dir) throw Error('Pass a directory containing short-input.json, lesson-48.jsonl and lesson-56.jsonl');
const ort=createRequire(import.meta.url)('onnxruntime-web/wasm');
ort.env.wasm.numThreads=1;
const digest=data=>createHash('sha256').update(data).digest('hex');
const hashes={};
async function load(name,path){
  const data=await readFile(path);
  hashes[name]=digest(data);
  return data;
}
const asset=name=>load(name,new URL('../public/vision/'+name,import.meta.url));
const fixture=name=>load(name,join(dir,name));
const motion=async name=>Uint8Array.from(await asset('sign-motion/'+name)).buffer;
const norm=s=>s.toLowerCase().replace(/[‘’ʻʼ]/g,"'").replaceAll('_',' ').trim();
const labels=JSON.parse(await asset('uzsl-bigru-labels.json'));
const manifest=JSON.parse(await load('evaluation/uzsl.json',new URL('../evaluation/uzsl.json',import.meta.url)));
const names={uzslr:SIGN_LABELS,bigru:labels};
const dictionaries=Object.fromEntries(Object.entries(names).map(([k,v])=>[k,new Set(v.map(x=>norm(signText(x))))]));
const all=new Set([...dictionaries.uzslr,...dictionaries.bigru]);
const nearest=cameraDictionary(await motion('camera-v1.bin'),labels);
const verify=uzslrCameraVerifier(await motion('uzslr-camera.bin'));
const evidence=(scores,b)=>cameraEvidence(scores,b,nearest,verify);
const originalFetch=globalThis.fetch;
const sessions=[], metadata={}, timings={uzslr:[],bigru:[]};
const rounded=n=>Number(n.toFixed(6));
const ratio=(a,b)=>b ? rounded(a/b) : null;
const count=(arr,check)=>arr.filter(check).length;
const mean=arr=>ratio(arr.reduce((s,x)=>s+x,0),arr.length);
function stats(values){
  const a=values.toSorted((x,y)=>x-y);
  const pct=x=>rounded(a[Math.ceil(a.length*x)-1]);
  return {n:a.length,min:rounded(a[0]),median:pct(.5),mean:mean(a),p95:pct(.95),max:rounded(a.at(-1))};
}
function pick(group,first,last,n=32){
  return Array.from({length:n},(_,i)=>group[first+Math.round(i*(last-first)/(n-1))]);
}
async function inputs(){
  const items=JSON.parse(await fixture('short-input.json')).map(({source,label,s,b})=>({
    source,expected:norm(label),s:s.map(a=>Float32Array.from(a)),b:b.map(a=>Float32Array.from(a,x=>x??NaN))
  }));
  for(const source of ['lesson-48','lesson-56']){
    const rows=(await fixture(source+'.jsonl')).toString().trim().split('\n').map(line=>JSON.parse(line));
    for(const {expected,startSec,endSec} of manifest.recordings.find(x=>x.id===source).intervals){
      const group=rows.filter(([t])=>t>=startSec*1000 && t<endSec*1000).map(([,r])=>r);
      assert.ok(group.length);
      const frames=pick(group,0,group.length-1);
      items.push({source,expected:norm(expected),startSec,endSec,s:frames.map(selectPoints),b:frames.map(bodyPoints)});
    }
  }
  for(const {s,b} of items){
    assert.equal(s.length,32);assert.equal(b.length,32);
    assert.ok(s.every(x=>x.length===236&&x.every(Number.isFinite)) && b.every(x=>x.length===300));
  }
  return items;
}
function rank(logits,labels){
  const peak=Math.max(...logits), exp=Array.from(logits,x=>Math.exp(x-peak));
  const sum=exp.reduce((s,x)=>s+x);
  const top5=exp.map((n,index)=>({index,label:norm(signText(labels[index])),logit:logits[index],score:n/sum}))
    .sort((a,b)=>b.score-a.score).slice(0,5);
  return {top5,minLogit:Math.min(...logits),maxLogit:peak,margin:top5[0].score-top5[1].score};
}
// Observe the real app's tensors and logits without copying preprocessing/decision code.
async function infer(s,b){
  const report={};
  const spies=sessions.map((session,i)=>({async run(feeds){
    const model=i?'bigru':'uzslr', input=feeds[session.inputNames[0]];
    assert.deepEqual(input.dims,session.inputMetadata[0].shape);
    assert.ok(input.type==='float32' && input.data.every(Number.isFinite));
    const before=performance.now();
    const out=await session.run(feeds);
    const ms=performance.now()-before;
    timings[model].push(ms);
    assert.deepEqual(out.logits.dims,[1,names[model].length]);
    assert.ok(out.logits.type==='float32' && out.logits.data.every(Number.isFinite));
    report[model]={ms:rounded(ms),...rank(out.logits.data,names[model])};
    return out;
  }}));
  const predictions=await classifyClip(ort,spies,labels,s,b);
  const value=evidence(predictions,b);
  const text=v=>v?.text?norm(v.text):null;
  for(const id of Object.keys(names))report[id].selected=text(predictions[id]);
  return {value,report:{...report,combined:text(predictions.combined),camera:text(value),
    agreed:!!value?.agreed,reference:!!value?.reference,reviewOnly:!!value?.reviewOnly}};
}
function swap(row,from,size){
  const copy=row.slice();
  copy.set(row.subarray(from+size,from+2*size),from);
  copy.set(row.subarray(from,from+size),from+size);
  return copy;
}
async function examine({s,b,...item},i){
  const full=await infer(s,b);
  const take=(a,z)=>infer(pick(s,a,z),pick(b,a,z));
  const center=await take(4,27);
  const automatic=await confirmForConversation(async()=>center.value,full.value,{sequence:s,body:b},new AbortController().signal);
  const early=await take(0,30), late=await take(1,31);
  // Counterfactual only. Swap feature blocks, leave image coordinates and pose as-is.
  const swapped=await infer(s.map(a=>swap(a,80,42)),b.map(a=>swap(a,132,63)));
  function reduced({report:r}){
    return {uzslr:r.uzslr.top5[0],bigru:r.bigru.top5[0],combined:r.combined,camera:r.camera};
  }
  const complete=(row,start)=>row.subarray(start,start+63).every(Number.isFinite);
  return {id:i,...item,handFrames:{left:count(b,r=>complete(r,132)),right:count(b,r=>complete(r,195)),
    both:count(b,r=>complete(r,132)&&complete(r,195)),none:count(b,r=>!complete(r,132)&&!complete(r,195))},
    ...full.report,automatic:automatic?full.report.camera:null,
    early:reduced(early),late:reduced(late),center:reduced(center),swapped:reduced(swapped)};
}
function decisions(rows,get,vocab=all) {
  const positives=rows.filter(r=>vocab.has(r.expected)), unknown=rows.filter(r=>!vocab.has(r.expected));
  const correct=count(rows,r=>get(r)===r.expected), accepted=count(rows,get);
  const falseAccept=count(unknown,get), missed=positives.length-correct;
  const confusion=new Map();
  for(const r of rows){
    const pair=r.expected+' -> '+(get(r)??'[abstain]');
    confusion.set(pair,(confusion.get(pair)??0)+1);
  }
  return {n:rows.length,known:positives.length,unknown:unknown.length,accepted,rejected:rows.length-accepted,
    correct,wrong:accepted-correct,acceptedOOV:falseAccept,precision:ratio(correct,accepted),
    recallInVocabulary:ratio(correct,positives.length),recallAll:ratio(correct,rows.length),
    fprOOV:ratio(falseAccept,unknown.length),fnrInVocabulary:ratio(missed,positives.length),
    confusion:Object.fromEntries(confusion)};
}
function modelReport(rows,id){
  const vocab=dictionaries[id],top=r=>r[id].top5[0],correct=r=>top(r).label===r.expected;
  const known=rows.filter(r=>vocab.has(r.expected)), scores=rows.map(r=>top(r).score);
  const top5=r=>r[id].top5.some(p=>p.label===r.expected);
  const bins=[0,.2,.4,.6,.8,.85,.95,1];
  const confidence=bins.slice(1).map((end,i)=>{
    const group=rows.filter(r=>top(r).score>=bins[i] && (end===1 || top(r).score<end));
    return {from:bins[i],to:end,n:group.length,correct:count(group,correct),mean:mean(group.map(r=>top(r).score))};
  });
  return {rawTop1:count(rows,correct),rawTop5:count(rows,top5),top1Rate:ratio(count(rows,correct),rows.length),
    top5Rate:ratio(count(rows,top5),rows.length),inVocabTop1Rate:ratio(count(known,correct),known.length),
    inVocabTop5Rate:ratio(count(known,top5),known.length),meanScore:mean(scores),confidence,
    ece:ratio(confidence.reduce((sum,b)=>sum+Math.abs(b.n*(b.mean??0)-b.correct),0),rows.length),
    confidentlyWrong:count(rows,r=>top(r).score>=.95&&!correct(r)),
    stability:{earlyLateSame:count(rows,r=>r.early[id].index===r.late[id].index),
      fullCenterSame:count(rows,r=>r.center[id].index===top(r).index),swapSame:count(rows,r=>r.swapped[id].index===top(r).index),
      swappedTop1Correct:count(rows,r=>r.swapped[id].label===r.expected)},
    raw:decisions(rows,r=>top(r).label,vocab),filtered:decisions(rows,r=>r[id].selected,vocab)};
}
function summary(rows){
  return {n:rows.length,uzslr:modelReport(rows,'uzslr'),bigru:modelReport(rows,'bigru'),
    combined:decisions(rows,r=>r.combined),camera:decisions(rows,r=>r.camera),
    automatic:decisions(rows,r=>r.automatic),swappedCamera:decisions(rows,r=>r.swapped.camera)};
}
try {
  globalThis.fetch=async path=>{
    if(typeof path!=='string'||!/^\/vision\/sign-motion\/(index\.json|\d+\.bin)$/.test(path))throw Error('Unexpected asset');
    return new Response(await asset(path.slice('/vision/'.length)));
  };
  for(const [id,file] of [['uzslr','uzslr-50.onnx'],['bigru','uzsl-bigru.onnx']]){
    const bytes=await asset(file), start=performance.now();
    const session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
    sessions.push(session);
    metadata[id]={file,initMs:rounded(performance.now()-start),inputs:session.inputMetadata,outputs:session.outputMetadata};
  }
  const rows=[];
  for(const item of await inputs())rows.push(await examine(item,rows.length));
  const totals={all:summary(rows),lessons:summary(rows.filter(r=>r.source.startsWith('lesson-')))};
  for(const source of new Set(rows.map(r=>r.source)))totals[source]=summary(rows.filter(r=>r.source===source));
  for(const id in timings)metadata[id].runMs=stats(timings[id]);
  console.log(JSON.stringify({node:process.version,ort:ort.env.versions.web,provider:'wasm',threads:1,metadata,
    notes:['Fixed labeled intervals with recorded landmarks. No live camera, timing gates, sign-turn grouping or speech synthesis.',
      'Raw top-k before thresholding. Precision = exact labels / accepted; recallAll = exact / all; recallInVocabulary = exact / supported.',
      'FPR = accepted OOV / OOV. FNR = missed or incorrect known labels / known. Null if denominator is zero. No idle/background negatives.',
      'Early [0..30] and late [1..31] differ by one sample. Center [4..27]. Each is resampled to 32. Swapped is a counterfactual.',
      'Softmax calibration diagnostic on this sample only. ONNX runMs excludes preprocessing and postprocessing, includes first run and variants.'],
    hashes,totals,rows},null,2));
} finally {
  globalThis.fetch=originalFetch;
  await Promise.all(sessions.map(s=>s.release()));
}
