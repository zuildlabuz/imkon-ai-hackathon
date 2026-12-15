import * as ort from 'onnxruntime-web/wasm';
import {classifyClip} from './uzsl-inference.js';
import {cameraDictionary,cameraEvidence,uzslrCameraVerifier} from './camera-dictionary.js';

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
      const predictions = await classifyClip(ort,sessions,labels,data.frames,data.body);
      self.postMessage({value:cameraEvidence(predictions,data.body,nearest,verifyUzslr)});
    }
  } catch (error) {
    self.postMessage({error:error.message || 'Ishora modeli ishga tushmadi.'});
  }
};
