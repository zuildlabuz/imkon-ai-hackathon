import * as ort from 'onnxruntime-web/wasm';

// A pair of 16 ms packets at the microphone rate maps to 512 samples at
// 16 kHz. Integrate over fractional bins so 44.1 kHz drops no boundary samples.
function frame(samples,rate,out) {
  if (!(samples instanceof Float32Array) || !Number.isFinite(rate) ||
      rate<8000 || Math.abs(samples.length-rate*.032)>2) throw Error('Invalid VAD frame');
  const width=samples.length/512;
  let peak=0;
  for (let i=0;i<512;i++) {
    let p=i*width,sum=0;
    const end=p+width;
    while (p<end) {
      const k=Math.floor(p),next=Math.min(k+1,end);
      sum+=(next-p)*samples[k];
      p=next;
    }
    out[i]=sum/width;
    peak=Math.max(peak,Math.abs(out[i]));
  }
  return peak;
}

// Silero's recurrent state and preceding 64 samples belong to one stream.
// The caller serializes score() and reset() and discards the worker on stop.
export async function createSilero(bytes) {
  ort.env.wasm.numThreads=1;
  const session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
  const sr=new ort.Tensor('int64',BigInt64Array.of(16000n),[]);
  const context=new Float32Array(64+512),current=context.subarray(64);
  const input=new ort.Tensor('float32',context,[1,context.length]);
  const state=new ort.Tensor('float32',new Float32Array(256),[2,1,128]);
  let envelope=0,previousRate=0;
  function reset() {
    context.fill(0);
    state.data.fill(0);
    envelope=previousRate=0;
  }
  async function score(samples,rate) {
    if (rate!==previousRate) reset();
    previousRate=rate;
    context.copyWithin(0,512);
    // Gentle peak hold for distant voices. Only the VAD copy is boosted.
    envelope=Math.max(envelope*.96,frame(samples,rate,current));
    const gain=Math.min(8,.02/envelope);
    if (gain>1) for (let i=0;i<512;i++) current[i]*=gain;
    const {output,stateN}=await session.run({input,state,sr});
    state.data.set(stateN.data);
    const p=output.data[0];
    if (!Number.isFinite(p)) throw Error('Invalid VAD result');
    return Math.max(0,Math.min(1,p));
  }
  return {score,reset};
}
