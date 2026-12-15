import test from 'node:test';
import assert from 'node:assert/strict';
import {preprocessSequence,selectPoints,decodePrediction,createSignCollector,SIGN_LABELS} from './uzsl.js';
const point={x:.5,y:.6,z:0};
const result=()=>({faceLandmarks:Array.from({length:468},()=>point),leftHandLandmarks:Array.from({length:21},()=>point),rightHandLandmarks:Array.from({length:21},()=>point)});
test('training input uses the expected point order and rejects malformed sequences',()=>{
 const r=result();r.leftHandLandmarks[0]={x:.2,y:.3};r.rightHandLandmarks[0]={x:.7,y:.8};
 const f=selectPoints(r);assert.equal(f.length,236);assert.ok(Math.abs(f[80]-.2)<1e-6);assert.ok(Math.abs(f[122]-.7)<1e-6);
 assert.throws(()=>preprocessSequence([f]));
 const output=preprocessSequence(Array.from({length:32},()=>f));assert.equal(output.length,32*708);assert.ok(output.every(Number.isFinite));
 for(let t=0;t<32;t++)assert.ok(output.slice(t*708+236,(t+1)*708).every(x=>x===0));
});
test('uncertain, tied and non-finite predictions produce no translated word',()=>{
 assert.equal(decodePrediction(new Float32Array(50)),null);
 const logits=new Float32Array(50);logits[0]=9;assert.equal(decodePrediction(logits).label,SIGN_LABELS[0]);
 logits[1]=9;assert.equal(decodePrediction(logits),null);logits[0]=NaN;assert.equal(decodePrediction(logits),null);
});
test('isolated signs collect once, require a release and reset on frame gaps',()=>{
 const c=createSignCollector(),r=result();let output;
 for(let t=0;t<32;t++)output=c.push(r,t*80);
 assert.equal(output.sequence.length,32);assert.equal(c.push(r,3000).locked,true);
 c.push({},3100);c.push({},3750);assert.equal(c.push(r,3830).size,1);
 assert.equal(c.push(r,4500).size,1,'a long gap must not join separate motions');
 c.reset();assert.equal(c.push({...r,faceLandmarks:null},4600).size,0);
});
