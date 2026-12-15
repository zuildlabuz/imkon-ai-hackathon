import {preprocessSequence,decodePrediction} from './uzsl';
let holisticScript;
function loadHolistic(){
 if(globalThis.Holistic)return Promise.resolve();
 if(!holisticScript)holisticScript=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src='/vision/holistic/holistic.js';script.onload=resolve;
  script.onerror=()=>{script.remove();holisticScript=null;reject(new Error('Kamera kutubxonasi yuklanmadi. Qayta urinib ko‘ring.'));};document.head.appendChild(script);
 });
 return holisticScript;
}
export async function createUzslEngine(onResults){
 const [ort]=await Promise.all([import('onnxruntime-web/wasm'),loadHolistic()]);
 ort.env.wasm.numThreads=1;ort.env.wasm.wasmPaths=new URL('/vision/onnx/',globalThis.location.href).href;ort.env.wasm.initTimeout=45000;
 const session=await ort.InferenceSession.create('/vision/uzslr-50.onnx',{executionProviders:['wasm'],graphOptimizationLevel:'all'});
 let tracker;
 try{
  tracker=new globalThis.Holistic({locateFile:file=>'/vision/holistic/'+file});
  tracker.setOptions({modelComplexity:0,smoothLandmarks:true,enableSegmentation:false,refineFaceLandmarks:false,minDetectionConfidence:.5,minTrackingConfidence:.5});
  tracker.onResults(onResults);await tracker.initialize();
 }catch(e){await session.release();tracker?.close();throw e;}
 return {
  async track(video){await tracker.send({image:video});},
  async predict(frames){
   const input=preprocessSequence(frames);
   const output=await session.run({landmarks:new ort.Tensor('float32',input,[1,32,708])});
   return decodePrediction(output.logits.data);
  },
  async close(){await tracker.close();await session.release();}
 };
}
