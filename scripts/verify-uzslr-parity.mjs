// Run after scripts/export-uzslr.py; fixtures come from the pinned original PyTorch model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import {preprocessSequence} from '../src/uzsl.js';
ort.env.wasm.numThreads=1;
const fixtures=JSON.parse(fs.readFileSync('.uzslr-build/parity.json'));
const session=await ort.InferenceSession.create(fs.readFileSync('public/vision/uzslr-50.onnx'));
try{
 for(const fixture of fixtures){
  const input=preprocessSequence(fixture.selected);
  const preprocessingError=Math.max(...input.map((value,i)=>Math.abs(value-fixture.processed[i])));
  const output=await session.run({landmarks:new ort.Tensor('float32',input,[1,32,708])});
  const logitError=Math.max(...output.logits.data.map((value,i)=>Math.abs(value-fixture.logits[i])));
  assert.ok(preprocessingError<1e-4);assert.ok(logitError<1e-4);
  console.log(JSON.stringify({preprocessingError,logitError}));
 }
}finally{await session.release();}
console.log('PASS: ONNX/WASM output matches original PyTorch preprocessing and model.');
