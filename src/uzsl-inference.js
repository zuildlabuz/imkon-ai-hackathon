import {decodePrediction, preprocessSequence} from './uzsl.js';
import {chooseSign, wideInput} from './uzsl-wide.js';

async function classify(ort,session,name,features,dims,labels,diagnostic) {
  const input=new ort.Tensor('float32',features,dims);
  const start=diagnostic && performance.now();
  const {logits}=await session.run({[name]:input});
  if (diagnostic) {
    diagnostic.ms=+(performance.now()-start).toFixed(2);
    diagnostic.input=input.dims;
    diagnostic.output=logits.dims;
    diagnostic.finite=features.every(Number.isFinite);
  }
  return decodePrediction(logits.data,{labels,diagnostic});
}

export async function classifyClip(ort, sessions, labels, frames, body, diagnostic) {
  const uzslr=await classify(ort,sessions[0],'landmarks',preprocessSequence(frames),
    [1,32,708],undefined,diagnostic?.narrow);
  const bigru=body ? await classify(ort,sessions[1],'body',wideInput(body),
    [1,60,600],labels,diagnostic?.broad) : null;
  return {uzslr,bigru,combined:chooseSign(uzslr,bigru)};
}
