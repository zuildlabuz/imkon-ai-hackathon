// Offline paired replay: the same frames and weights for both policies.
// Usage: node scripts/evaluate-camera-review.mjs DIR [manifest.json]
// DIR contains {recording.id}.jsonl from extract-sign-frames.py at 10 Hz.
// Evaluation labels are read only for scoring. No video, TTS or network IO.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {SIGN_LABELS,selectPoints,signText} from '../src/uzsl.js';
import {bodyPoints} from '../src/uzsl-wide.js';
import {classifyClip} from '../src/uzsl-inference.js';
import {cameraDictionary,uzslrCameraVerifier} from '../src/camera-dictionary.js';
import {decideCamera} from '../src/camera-review.js';
import {confirmForConversation} from '../src/sign-playback.js';
import {policy} from '../src/sign-policy.js';

const dir=process.argv[2];
if(!dir)throw Error('Pass a directory containing lesson-48.jsonl and lesson-56.jsonl');
const file=path=>readFileSync(new URL('../'+path,import.meta.url));
const asset=name=>new Uint8Array(file('public/vision/'+name));
const manifest=JSON.parse(file('evaluation/uzsl.json'));
const custom=process.argv[3];
const recordings=custom ? JSON.parse(readFileSync(custom)).recordings :
  manifest.recordings.filter(x=>['lesson-48','lesson-56'].includes(x.id));
const labels=JSON.parse(file('public/vision/uzsl-bigru-labels.json'));
const norm=s=>s.trim().toLowerCase().replace(/[‘’ʻʼ`]/gu,"'").replaceAll('_',' ').replace(/\s+/gu,' ');
const vocabulary=new Set([...SIGN_LABELS,...labels].map(x=>norm(signText(x))));
const ort=createRequire(import.meta.url)('onnxruntime-web/wasm');
ort.env.wasm.numThreads=1;
const sessions=[];
for(const [model,name] of [['uzslr','uzslr-50.onnx'],['bigru','uzsl-bigru.onnx']]) {
  const bytes=asset(name);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.models[model].onnx_sha256);
  sessions.push(await ort.InferenceSession.create(bytes,{executionProviders:['wasm']}));
}
const nearest=cameraDictionary(asset('sign-motion/camera-v1.bin').buffer,labels);
const verify=uzslrCameraVerifier(asset('sign-motion/uzslr-camera.bin').buffer);
const infer=(s,b,t,ranks)=>classifyClip(ort,sessions,labels,s,b,undefined,t,ranks);
const predict=async(frames,body,times,center=false,review=false)=>
  (await decideCamera({infer,nearest,verify,frames,body,times,review,center})).value;
globalThis.fetch=async url=>{
  assert.match(url,/^\/vision\/sign-motion\/(?:index\.json|\d+\.bin)$/u);
  return new Response(file('public'+url));
};
async function evaluate(clip,review) {
  const start=performance.now();
  const v=await predict(clip.sequence,clip.body,clip.times,false,review);
  const accepted=v && await confirmForConversation(predict,v,clip,new AbortController().signal);
  const choices=v ? (v.choices??[v.text]).map(norm) : [];
  assert.ok(choices.length<=policy.choices && new Set(choices).size===choices.length);
  return {choices,automatic:accepted?norm(v.text):null,ms:Math.round(performance.now()-start)};
}
const rows=[];
const framesFor=id=>{
  assert.match(id,/^[\w-]+$/u);
  const rows=readFileSync(join(dir,id+'.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.ok(rows.every(([t],i)=>Number.isFinite(t)&&(!i||t>rows[i-1][0])));
  return rows;
};
for(const {id,intervals} of recordings) {
  const all=framesFor(id);
  for(const {startSec,endSec,expected} of intervals) {
    assert.ok(all.at(-1)[0]+110>=endSec*1000 && all[0][0]<=startSec*1000,'incomplete recording: '+id);
    const window=all.filter(([ms])=>ms>=startSec*1000&&ms<endSec*1000);
    assert.ok(window.length>=policy.samples);
    // Same fixed-window protocol as the published 34-clip baseline. This
    // intentionally does not measure the collector or use the expected label.
    const samples=Array.from({length:32},(_,i)=>window[Math.round(i*(window.length-1)/31)][1]);
    const clip={sequence:samples.map(selectPoints),body:samples.map(bodyPoints)};
    const before=await evaluate(clip,false), after=await evaluate(clip,true);
    const target=norm(expected);
    rows.push({id,startSec,target,inVocabulary:vocabulary.has(target),before,after});
  }
}
function summarize(group,side) {
  const n=check=>group.filter(x=>check(x[side],x.target)).length;
  const latency=group.map(x=>x[side].ms).sort((a,b)=>a-b);
  const blank=n(v=>!v.choices.length);
  return {n:group.length,top1:n((v,t)=>v.choices[0]===t),top3:n((v,t)=>v.choices.includes(t)),
    wrongFirst:n((v,t)=>v.choices.length && v.choices[0]!==t),blank,
    abstention:group.length?Number((blank/group.length).toFixed(4)):null,
    autoRight:n((v,t)=>v.automatic===t),autoWrong:n((v,t)=>!!v.automatic&&v.automatic!==t),
    p95Ms:latency[Math.ceil(.95*group.length)-1]??null};
}
const results={};
for(const [key,group] of Object.entries({all:rows,known:rows.filter(x=>x.inVocabulary),
  outside:rows.filter(x=>!x.inVocabulary)})) {
  results[key]={before:summarize(group,'before'),after:summarize(group,'after')};
}
assert.ok(rows.length>0);
if(!custom)assert.equal(rows.length,34);
const failures=rows.filter(x=>x.after.automatic && x.after.automatic!==x.before.automatic);
console.log(JSON.stringify({policy:policy.version,scope:'pre-segmented / exact labels / CPU WASM',results,rows},null,2));
for(const session of sessions)await session.release();
if(failures.length || results.all.after.autoWrong)process.exitCode=1;
