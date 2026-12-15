// Run the same two WASM models and word-spotting rules as the local application.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {parseArgs} from 'node:util';
import {classifyClip} from '../src/uzsl-inference.js';
import {selectPoints, trackedHand} from '../src/uzsl.js';
import {bodyPoints} from '../src/uzsl-wide.js';
import {confirmForConversation} from '../src/sign-playback.js';
import {videoWindows} from '../src/sign-video.js';

const {positionals:[input],values} = parseArgs({
  allowPositionals:true, options:{recording:{type:'string'},annotations:{type:'string'}}
});
if (!input) throw Error('Usage: node scripts/evaluate-sign-recording.mjs frames.jsonl [--recording lesson-48 | --annotations intervals.json]');
if (values.recording && values.annotations) throw Error('Choose a recording or an annotations file');
const publicDir = new URL('../public/',import.meta.url);
const asset = relative => readFile(new URL(relative,publicDir));
let intervals = [];
if (values.recording) {
  const report = JSON.parse(await readFile(new URL('../evaluation/uzsl.json',import.meta.url)));
  const recording = report.recordings.find(record => record.id === values.recording);
  if (!recording) throw Error('Unknown recording');
  intervals = recording.intervals;
} else if (values.annotations) {
  intervals = JSON.parse(await readFile(values.annotations));
}
for (const [i, span] of intervals.entries()) {
  if (![span.startSec,span.endSec].every(Number.isFinite) || span.endSec<=span.startSec || span.startSec<0 ||
      span.startSec<(intervals[i-1]?.endSec??0) || !span.expected) throw Error('Invalid or overlapping annotation');
}
const ort = createRequire(import.meta.url)('onnxruntime-web/wasm');
ort.env.wasm.numThreads = 1;
const sessions = [];
const originalFetch = globalThis.fetch;
try {
  for (const model of ['uzslr-50','uzsl-bigru']) {
    sessions.push(await ort.InferenceSession.create(await asset('vision/'+model+'.onnx'),{executionProviders:['wasm']}));
  }
  const labels = JSON.parse(await asset('vision/uzsl-bigru-labels.json'));
  // The geometric confirmation path normally fetches the displayed motion from Vite.
  globalThis.fetch = async path => {
    if (!/^\/vision\/sign-motion\/(index\.json|\d+\.bin)$/.test(path)) throw Error('Unexpected motion asset');
    return new Response(await asset(path.slice(1)));
  };
  const classify = (s,b) => classifyClip(ort,sessions,labels,s,b);
  const predict = async (s,b) => (await classify(s,b)).combined;
  const timeline = [], scored = [], signal = new AbortController().signal;
  const windows = videoWindows(predict,(value,merged)=>{
    if (merged) timeline[timeline.length-1] = value;
    else timeline.push(value);
  });
  let sampleCount=0, visibleCount=0, lastTimeMs=-1, interval=0, group=[];
  async function finishInterval() {
    const {startSec,endSec,expected}=intervals[interval++];
    let results={uzslr:null,bigru:null,combined:null}, automatic=null;
    if (group.length) {
      const selected=Array.from({length:32},(_,i)=>group[Math.round(i*(group.length-1)/31)]);
      const sequence=selected.map(f=>f.points), body=selected.map(f=>f.body);
      results=await classify(sequence,body);
      if (await confirmForConversation(predict,results.combined,{sequence,body},signal)) automatic=results.combined;
    }
    scored.push({startSec,endSec,expected,...results,automatic});
    group=[];
  }
  const lines=createInterface({input:createReadStream(input), crlfDelay:Infinity});
  for await (const line of lines) {
    const [time,frame]=JSON.parse(line);
    if (!Number.isFinite(time) || time<=lastTimeMs) throw Error('Timestamps must increase');
    lastTimeMs=time; sampleCount++;
    if (frame.faceLandmarks?.[17] && (trackedHand(frame.leftHandLandmarks)||trackedHand(frame.rightHandLandmarks))) visibleCount++;
    while (interval<intervals.length && time>=intervals[interval].endSec*1000) await finishInterval();
    if (interval<intervals.length && time>=intervals[interval].startSec*1000) {
      group.push({points:selectPoints(frame),body:bodyPoints(frame)});
    }
    await windows.push(frame,time);
  }
  await windows.finish();
  while (interval<intervals.length) await finishInterval();
  const norm = value => value.toLowerCase().replace(/[‘’ʻʼ]/g,"'").replaceAll('_',' ');
  const totals={};
  for (const model of ['uzslr','bigru','combined','automatic']) {
    const correct=scored.filter(row=>row[model] && norm(row[model].text)===norm(row.expected)).length;
    const abstained=scored.filter(row=>!row[model]).length;
    totals[model]={correct,wrong:scored.length-correct-abstained,abstained};
  }
  console.log(JSON.stringify({sampleCount,visibleCount,lastTimeMs,timeline,totals,scored},null,2));
} finally {
  globalThis.fetch=originalFetch;
  await Promise.all(sessions.map(session=>session.release()));
}
