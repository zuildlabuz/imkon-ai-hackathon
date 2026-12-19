import * as ort from 'onnxruntime-web/wasm';
import {base,vad} from './tinyasr-model.js';
import {createSilero} from './voice-silero.js';

async function initialize() {
  ort.env.wasm.wasmPaths=new URL('/vision/onnx/',self.location.href).href;
  const response=await fetch(base+vad,{mode:'same-origin'});
  if (!response.ok) throw Error('Missing Silero VAD');
  const model=await createSilero(new Uint8Array(await response.arrayBuffer()));
  self.postMessage({ready:true});
  return model;
}
function fail() {
  self.onmessage=null;
  self.postMessage({error:true});
  self.close();
}

// State from each frame must be available before beginning the next one.
let pending=initialize().catch(fail);
self.onmessage=({data})=>{
  pending=pending.then(async model=>{
    if (!model) return;
    if (data.reset) model.reset();
    else self.postMessage({id:data.id,probability:await model.score(data.samples,data.rate)});
    return model;
  }).catch(fail);
};
