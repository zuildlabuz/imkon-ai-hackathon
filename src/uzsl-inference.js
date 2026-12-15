import {decodePrediction, preprocessSequence} from './uzsl.js';
import {chooseSign, wideInput} from './uzsl-wide.js';

export async function classifyClip(ort, sessions, labels, frames, body) {
  const narrow = await sessions[0].run({landmarks:new ort.Tensor('float32',preprocessSequence(frames),[1,32,708])});
  const uzslr = decodePrediction(narrow.logits.data);
  let bigru = null;
  if(body) {
    const broad = await sessions[1].run({body:new ort.Tensor('float32',wideInput(body),[1,60,600])});
    bigru = decodePrediction(broad.logits.data,{labels});
  }
  return {uzslr,bigru,combined:chooseSign(uzslr,bigru)};
}
