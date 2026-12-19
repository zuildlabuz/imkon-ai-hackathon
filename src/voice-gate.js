// Keep the original PCM in order while a dedicated worker scores a copy.
// A slow worker cannot stall capture or let an old decision reach a new turn.
function startWorker() {
  return new Worker(new URL('./voice-vad.worker.js',import.meta.url),{type:'module'});
}

export function voiceGate(rate,accept,spawn=startWorker) {
  const pending=[];
  let worker,first,id=0,ready=false,closed=false,timer;
  function fallback() {
    clearTimeout(timer);
    worker?.terminate();
    worker=null;
    while (pending.length) accept(pending.shift().samples,null);
  }
  function arm() {
    clearTimeout(timer);
    if (pending.length) timer=setTimeout(fallback,ready?600:2400);
  }
  try {
    worker=spawn();
    worker.onerror=worker.onmessageerror=fallback;
    worker.onmessage=({data})=>{
      if (!worker) return;
      if (data.ready) { ready=true;arm();return; }
      if (data.error) return fallback();
      if (!pending.length || data.id<pending[0].id) return; // discarded playback
      if (data.id!==pending[0].id || !Number.isFinite(data.probability)) return fallback();
      const {samples}=pending.shift();
      arm();
      accept(samples,data.probability);
    };
  } catch { fallback(); }

  function push(packet) {
    if (closed) return;
    if (!first) { first=packet;return; }
    const samples=new Float32Array(first.length+packet.length);
    samples.set(first);
    samples.set(packet,first.length);
    first=null;
    if (!worker) return accept(samples,null);
    const frame={id:++id,samples,rate};
    pending.push(frame);
    if (pending.length>80) return fallback();
    if (pending.length===1) arm();
    try { worker.postMessage(frame); }
    catch { fallback(); }
  }
  function reset() {
    first=null;
    pending.length=0;
    clearTimeout(timer);
    try { worker?.postMessage({reset:true}); }
    catch { fallback(); }
  }
  function close(flush) {
    if (closed) return;
    closed=true;
    if (!flush) { pending.length=0;first=null; }
    fallback();
    if (first) accept(first,null);
    first=null;
  }
  return {push,reset,close};
}

// Measure the samples actually given to the detector. Ignore DC offset and
// isolated transients for timing, without altering the audio sent to TinyASR.
export function frameLevel(samples) {
  let sum=0,squares=0,peak=0;
  for (let i=0;i<samples.length;i++) {
    const x=samples[i];
    sum+=x;
    squares+=x*x;
    peak=Math.max(peak,Math.abs(x));
  }
  const rms=Math.sqrt(Math.max(0,squares/samples.length-(sum/samples.length)**2));
  return peak>rms*12 ? 0 : rms;
}
