import {reduceSteadyNoise} from './voice-noise.js';
import {base,relaxed,runtime,vad,weights} from './tinyasr-model.js';

const latin={ö:'o‘',Ö:'O‘',ğ:'g‘',Ğ:'G‘',ş:'sh',Ş:'Sh',ç:'ch',Ç:'Ch'};
export function uzbekText(words) {
  let text='';
  for (const word of words) {
    if (typeof word.text!=='string') throw Error('Invalid TinyASR word');
    if (text && !word.join) text+=' ';
    text+=word.text;
  }
  return text.normalize('NFC').replace(/[öÖğĞşŞçÇ]/gu,c=>latin[c])
    .replace(/([og])['ʻʼ’\x60]/giu,'$1‘').replace(/\s+([.,!?;:])/gu,'$1').replace(/\s+/gu,' ').trim();
}

// Boost only quiet recordings, after speech gating. Do not clip loud input
// or bring near-silent numerical noise up to ordinary conversation levels.
export function levelVoice(pcm) {
  let peak=0;
  for (let i=0;i<pcm.length;i++) peak=Math.max(peak,Math.abs(pcm[i]));
  if (peak<.0005 || peak>=.32) return;
  const gain=Math.min(32,.32/peak);
  for (let i=0;i<pcm.length;i++) pcm[i]*=gain;
}

async function fetchBytes(name) {
  const response=await fetch(base+name,{mode:'same-origin'});
  if (!response.ok || response.headers.get('Content-Type')?.includes('text/html')) throw Error('Missing '+name);
  return new Uint8Array(await response.arrayBuffer());
}

// TinyASR's file API runs a full-context pass on one completed recorder
// segment. One model is retained per worker, never one per sentence.
export async function loadRecognizer(read=fetchBytes) {
  const fast=async()=>{
    const bytes=await read(relaxed).catch(()=>null);
    return bytes && WebAssembly.validate(bytes) ? bytes : read(runtime);
  };
  const [wasm,silero,...model]=await Promise.all([fast(),read(vad),...weights.map(name=>read(name))]);
  const {instance}=await WebAssembly.instantiate(wasm,{env:{now:()=>performance.now()/1000}});
  const api=instance.exports;
  const decoder=new TextDecoder();
  function string(pointer) {
    const bytes=new Uint8Array(api.memory.buffer);
    const end=bytes.indexOf(0,pointer);
    if (end<0) throw Error('Invalid TinyASR result');
    return decoder.decode(bytes.subarray(pointer,end));
  }

  // WebAssembly can grow memory during any allocation. Obtain a fresh view
  // each time and release the temporary input buffers even on errors.
  function withBytes(parts,run) {
    const length=parts.reduce((sum,p)=>sum+p.byteLength,0);
    const address=api.tinyasr_alloc(length);
    if (!address) throw Error('TinyASR allocation failed');
    try {
      const bytes=new Uint8Array(api.memory.buffer,address,length);
      let offset=0;
      for (const part of parts) {
        bytes.set(new Uint8Array(part.buffer,part.byteOffset,part.byteLength),offset);
        offset+=part.byteLength;
      }
      return run(address,length);
    } finally {
      api.tinyasr_dealloc(address,length);
    }
  }
  const handle=withBytes(model,(m,size)=>withBytes([silero],(v,n)=>withBytes([new Uint8Array(256)],(e,len)=>{
    const result=api.tinyasr_load(m,size,v,n,e,len);
    if (!result) throw Error(string(e)||'TinyASR model load failed');
    return result;
  })));
  const language=new TextEncoder().encode('uz-Latn\0');
  return function recognize(pcm,beam=4) {
    if (!(pcm instanceof Float32Array) || pcm.length>16000*60) throw Error('Invalid TinyASR audio');
    if (!pcm.length) return '';
    pcm=reduceSteadyNoise(pcm);
    levelVoice(pcm);
    const file=withBytes([language],lang=>withBytes([pcm],samples=>
      api.tinyasr_file_new(handle,samples,pcm.length,lang,beam)));
    if (!file) throw Error('TinyASR could not read audio');
    try {
      const words=[];
      for (let result; (result=api.tinyasr_file_next(file));) {
        words.push(...JSON.parse(string(result)));
      }
      return uzbekText(words);
    } finally {
      api.tinyasr_file_free(file);
    }
  };
}
