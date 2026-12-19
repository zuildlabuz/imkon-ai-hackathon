import * as ort from 'onnxruntime-web/wasm';
import {classifyClip} from './uzsl-inference.js';
import {decideCamera} from './camera-review.js';
import {cameraDictionary,uzslrCameraVerifier} from './camera-dictionary.js';

const sessions = [];
let nearest,verifyUzslr;
let labels;
async function initialize() {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL('/vision/onnx/',self.location.href).href;
  ort.env.wasm.initTimeout = 45000;
  async function download(name) {
    const response=await fetch('/vision/'+name);
    if (!response.ok) throw Error('Ishora modeli yuklanmadi. Internetni tekshiring.');
    return name.endsWith('.json') ? response.json() : new Uint8Array(await response.arrayBuffer());
  }
  // Fetch over the same connection in parallel. WASM initialization must
  // complete before starting the second inference session on this worker.
  const [dictionary, narrow, broad]=await Promise.all([
    download('uzsl-bigru-labels.json'),download('uzslr-50.onnx'),download('uzsl-bigru.onnx')
  ]);
  labels=dictionary;
  if (!Array.isArray(labels) || labels.length !== 1456) throw Error('Model lug‘ati ochilmadi.');
  // Supplemental recordings are optional. A slow connection or stale
  // cache must not prevent the neural models from starting the camera.
  download('sign-motion/camera-v1.bin').then(bytes=>{
    nearest=cameraDictionary(bytes.buffer,labels);
  }).catch(()=>{nearest=undefined;});
  download('sign-motion/uzslr-camera.bin').then(bytes=>{
    verifyUzslr=uzslrCameraVerifier(bytes.buffer);
  }).catch(()=>{verifyUzslr=undefined;});
  for (const bytes of [narrow,broad]) {
    sessions.push(await ort.InferenceSession.create(bytes,{executionProviders:['wasm']}));
  }
}

self.onmessage = async ({data}) => {
  try {
    if (data.initialize) {
      await initialize();
      self.postMessage({value:true});
    } else {
      const diagnostic=data.diagnose && ['localhost','127.0.0.1','[::1]'].includes(self.location.hostname)
        ? {provider:'wasm',narrow:{},broad:{}} : undefined;
      const {value,conflict}=await decideCamera({...data,nearest,verify:verifyUzslr,
        infer:(s,b,t,ranks)=>classifyClip(ort,sessions,labels,s,b,s===data.frames?diagnostic:undefined,t,ranks)});
      if(diagnostic) {
        diagnostic.selected=value?.label??null;
        diagnostic.score=value?.score??null;
        diagnostic.reason=conflict?'model-conflict':value?.reviewOnly?'manual-review':value?null:'no-candidate';
        diagnostic.support=value?.reference?'reference':value?.agreed?'both-models':'none';
      }
      self.postMessage({value,diagnostic});
    }
  } catch (error) {
    self.postMessage({error:error.message || 'Ishora modeli ishga tushmadi.'});
  }
};
