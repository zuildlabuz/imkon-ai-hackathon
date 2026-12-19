import {mono16k} from './voice-pcm.js';
import {withDeadline} from './with-deadline.js';

// Only an explicit cloud build may upload microphone recordings in a browser.
// The server-side API client remains usable without browser globals.
export const localAsr=typeof document!=='undefined' && import.meta.env?.VITE_STT_PROVIDER!=='elevenlabs';
export const transcriptionNotice=localAsr
  ? 'TinyASR nutqni qurilmangizda matnga aylantiradi.'
  : 'Nutqni matnga aylantirish uchun mikrofon yozuvi ElevenLabs xizmatiga yuboriladi.';

export async function decodeTurn(blob) {
  const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  if (!Offline) throw Error('Bu brauzer nutqni qurilmada tanishni qo‘llamaydi. Matn yozishingiz mumkin.');
  try {
    if (blob.samples instanceof Float32Array) return await mono16k(blob,Offline);
    // decodeAudioData resamples to the context rate, but retains the source channels.
    const audio=await new Offline(1,1,16000).decodeAudioData(await blob.arrayBuffer());
    if (audio.sampleRate!==16000 || audio.length>60*16000) throw Error();
    const pcm=audio.getChannelData(0).slice();
    for (let c=1;c<audio.numberOfChannels;c++) {
      const channel=audio.getChannelData(c);
      for (let i=0;i<pcm.length;i++) pcm[i]+=channel[i];
    }
    if (audio.numberOfChannels>1) for (let i=0;i<pcm.length;i++) pcm[i]/=audio.numberOfChannels;
    return pcm;
  } catch {
    throw Error('Mikrofon yozuvini o‘qib bo‘lmadi. Qayta gapirib ko‘ring.');
  }
}

const failed='TinyASR yuklanmadi. Sahifani yangilang yoki matn yozing.';
const timeout='Nutqni tanish cho‘zildi. Gapni qayta ayting.';
function startWorker() {
  return new Worker(new URL('./tinyasr.worker.js',import.meta.url),{type:'module'});
}

// Live and push-to-talk are mutually exclusive. Allow one inference at a
// time, kill a stalled worker and never deliver its result to a later turn.
export function createRecognizer(start=startWorker,decode=decodeTurn) {
  let worker,ready,loading,pending;
  function close(reason=new DOMException('To‘xtatildi.','AbortError')) {
    worker?.terminate();
    worker=ready=null;
    if (loading) {
      clearTimeout(loading.timer);
      loading.reject(reason);
      loading=null;
    }
    pending?.reject(reason);
    pending=null;
  }
  function prepare() {
    if (ready) return ready;
    let current;
    try { current=start(); }
    catch { return Promise.reject(Error(failed)); }
    worker=current;
    ready=new Promise((resolve,reject)=>{
      loading={resolve,reject,timer:setTimeout(()=>close(Error(failed)),45000)};
    });
    current.onerror=current.onmessageerror=()=>{
      if (worker===current) close(Error(failed));
    };
    current.onmessage=({data})=>{
      if (worker!==current) return;
      if (loading && data?.ready) {
        clearTimeout(loading.timer);
        loading.resolve(current);
        loading=null;
      } else if (pending && typeof data?.text==='string') {
        pending.resolve(data.text);
        pending=null;
      } else {
        close(Error(loading ? failed : 'Nutqni tanib bo‘lmadi. Qayta gapirib ko‘ring.'));
      }
    };
    return ready;
  }
  function transcribe(blob,signal) {
    return withDeadline(async active=>{
      const [current,pcm]=await Promise.all([prepare(),decode(blob)]);
      active.throwIfAborted();
      if (current!==worker) throw new DOMException('To‘xtatildi.','AbortError');
      if (pending) throw Error('Avvalgi gap hali matnga aylantirilmoqda.');
      const abort=()=>close(active.reason);
      active.addEventListener('abort',abort,{once:true});
      try {
        return await new Promise((resolve,reject)=>{
          pending={resolve,reject};
          current.postMessage(pcm,[pcm.buffer]);
        });
      } finally {
        active.removeEventListener('abort',abort);
        if (worker===current) pending=null;
      }
    },signal,60000,timeout);
  }
  return {prepare,transcribe,close,isLoading:()=>!!loading};
}
export const tinyAsr=createRecognizer();
