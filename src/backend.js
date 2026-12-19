import {repairGreeting} from './uzbek-transcript.js';
import {localAsr,tinyAsr} from './tinyasr.js';
import {traceCamera} from './camera-diagnostics.js';
import {withDeadline} from './with-deadline.js';

export class ApiError extends Error {
  constructor(message,status,retryAfter=0) { super(message); this.status=status; this.retryAfter=retryAfter; }
}

// The same deadline applies to response headers and body, including streaming audio.
async function request(path, options={}, read=response=>response.json(), timeout=12000) {
  return withDeadline(async signal => {
    const response = await fetch(path,{credentials:'same-origin',...options,signal});
    if (response.ok) return read(response,signal);
    let error;
    try { error=(await response.json()).error; } catch {}
    const seconds=Number(response.headers.get('Retry-After'));
    const retryAfter=response.status===429 && seconds>0 && seconds<=60 ? seconds*1000 : 0;
    throw new ApiError(error||'Server bilan bog‘lanib bo‘lmadi.',response.status,retryAfter);
  }, options.signal, timeout, 'Serverdan javob kechikdi. Qayta urinib ko‘ring.');
}
export async function getSession() {
  try { return await request('/api/session'); }
  catch (error) { if (error.status === 401) return null; throw error; }
}
export const login=(username,password)=>request('/api/login',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})
});
export const logout=()=>request('/api/logout',{method:'POST'});
export function roomHeaders(room) {
  return room ? {'Authorization':'Bearer '+room.token,'X-Imkon-Room':room.code} : {};
}

let pendingSpeech=null, output=null, waitingForGesture=null, cacheScope;
const clips=new Map();

// Some mobile browsers grant audio playback to the element that was played
// inside a tap. Prime that same element before awaiting the camera or network.
export function prepareSpeech() {
  if(waitingForGesture){ resumeSpeech(); return; }
  if(output || pendingSpeech || typeof Audio==='undefined')return;
  try {
    const player=new Audio();
    // 40 ms of silent mono PCM at 8 kHz. No permissions or network needed.
    const bytes=new Uint8Array(44+320).fill(128);
    const header=new DataView(bytes.buffer);
    const tag=(offset,text)=>bytes.set(new TextEncoder().encode(text),offset);
    tag(0,'RIFF');header.setUint32(4,bytes.length-8,true);tag(8,'WAVEfmt ');
    header.setUint32(16,16,true);
    header.setUint16(20,1,true);header.setUint16(22,1,true);
    header.setUint32(24,8000,true);header.setUint32(28,8000,true);
    header.setUint16(32,1,true);header.setUint16(34,8,true);
    tag(36,'data');header.setUint32(40,320,true);
    player.src='data:audio/wav;base64,'+btoa(String.fromCharCode(...bytes));
    player.playsInline=true;
    output=player;
    Promise.resolve(player.play()).catch(()=>{
      // An earlier call outside a user gesture must not consume a later tap.
      if(output===player && !pendingSpeech)output=null;
    });
  } catch { output=null; }
}

export function resumeSpeech() {
  waitingForGesture?.();
}

export function stopSpeech() {
  pendingSpeech?.abort();
}

export function releaseSpeech() {
  tinyAsr.close();
  stopSpeech();
  clips.clear();
  cacheScope=undefined;
  output?.pause();
  output?.removeAttribute?.('src');
  output=null;
}

// Backpressure matters even for MP3. SourceBuffer accepts one append at a time.
function appendAudio(buffer, bytes, signal) {
  return new Promise((resolve,reject)=>{
    function finish(event) {
      for(const type of ['updateend','error','abort'])buffer.removeEventListener(type,finish);
      signal.removeEventListener('abort',finish);
      if(event?.type==='updateend')resolve();
      else reject(signal.reason || new Error('Ovoz ijrosi uzildi.'));
    }
    signal.throwIfAborted();
    for(const type of ['updateend','error','abort'])buffer.addEventListener(type,finish);
    signal.addEventListener('abort',finish);
    try { buffer.appendBuffer(bytes); } catch { finish(); }
  });
}

// Some browsers expose MediaSource but cannot open an MP3 SourceBuffer.
// Fall back to the same response in that case, never request the text twice.
async function openMp3(attach, signal) {
  if(!globalThis.MediaSource?.isTypeSupported?.('audio/mpeg'))return;
  try {
    const source=new MediaSource();
    const opened=await new Promise(resolve=>{
      const timer=setTimeout(()=>finish(),800);
      function finish(event) {
        clearTimeout(timer);
        source.removeEventListener('sourceopen',finish);
        signal.removeEventListener('abort',finish);
        resolve(event?.type==='sourceopen');
      }
      source.addEventListener('sourceopen',finish);
      signal.addEventListener('abort',finish);
      attach(source);
    });
    if(opened)return {source,buffer:source.addSourceBuffer('audio/mpeg')};
  } catch { /* Unsupported on this device. */ }
}

const clipLimit=512*1024;
export async function speak(text, onPlaying, room, subscribeHold, onBlocked, onMetric) {
  stopSpeech();
  const controller = new AbortController();
  pendingSpeech = controller;
  let audio, url, onAbort, watchdog, unsubscribe, retry, playback;
  // Scope a small replay buffer to this conversation. Keep no audio on disk.
  if(cacheScope!==room){clips.clear();cacheScope=room;}
  const key=text.trim();
  const start=performance.now();
  const metrics={cached:clips.has(key),streaming:false};
  function mark(name) {
    metrics[name]=Math.round(performance.now()-start);
    traceCamera('speech-timing',metrics);
    onMetric?.({...metrics});
  }
  function attach(source) {
    controller.signal.throwIfAborted();
    if(url)URL.revokeObjectURL(url);
    url=URL.createObjectURL(source);
    audio??=output || new Audio();
    audio.preload='auto';
    audio.src=url;
  }
  function startPlayer() {
    playback=new Promise((resolve, reject) => {
      const stalled = () => reject(new Error('Ovoz ijrosi uzildi.'));
      let position = -1, held=false, attempt=0, started=false;
      function checkProgress() {
        if (held || waitingForGesture===retry || audio.currentTime === position) return;
        position = audio.currentTime;
        clearTimeout(watchdog);
        watchdog = setTimeout(stalled, 10000);
      }
      onAbort = () => reject(controller.signal.reason);
      controller.signal.addEventListener('abort', onAbort, {once:true});
      audio.onplaying = () => {
        if (held || started || controller.signal.aborted)return;
        if(metrics.firstAudioMs===undefined)mark('firstAudioMs');
        traceCamera('playing');
        started=true;
        onPlaying?.();
      };
      audio.ontimeupdate = checkProgress;
      audio.onpause = () => { if (started && !held && !audio.ended && audio.paused!==false) stalled(); };
      audio.onended = ()=>{traceCamera('played');resolve();};
      audio.onerror = () => reject(new Error('Ovoz faylini ochib bo‘lmadi.'));
      function play() {
        if (held || controller.signal.aborted || audio.ended || waitingForGesture===retry) return;
        const id=++attempt;
        position=-1;
        checkProgress();
        const blocked=error=>{
          if (id!==attempt || held || controller.signal.aborted) return;
          if (error?.name==='NotAllowedError' && onBlocked) {
            // Retain the exact audio and queue position. The next click must
            // call play() synchronously, without another provider request.
            clearTimeout(watchdog);
            waitingForGesture=retry;
            onBlocked(true);
          } else reject(new Error(error?.name==='NotAllowedError'
            ? 'Brauzer ovozni avtomatik ijro etishga ruxsat bermadi.'
            : 'Ovoz faylini ijro etib bo‘lmadi.'));
        };
        try { Promise.resolve(audio.play()).catch(blocked); } catch (error) { blocked(error); }
      }
      retry=()=>{
        if(controller.signal.aborted || held)return;
        waitingForGesture=null;
        onBlocked(false);
        play();
      };
      unsubscribe=subscribeHold?.(value=>{
        if (held===value || controller.signal.aborted || audio.ended) return;
        held=value;
        if (held) {
          attempt++;
          started=false;
          clearTimeout(watchdog);
          audio.pause();
        } else play();
      });
      play();
    });
    // An early playback failure must also cancel a pending network read.
    playback.catch(error=>controller.abort(error));
  }
  async function download(response,signal) {
    mark('requestMs');
    if(!response.body?.getReader)return response.blob();
    const reader=response.body.getReader();
    const cancel=()=>{reader.cancel().catch(()=>{});};
    signal.addEventListener('abort',cancel,{once:true});
    const chunks=[];
    let stream,size=0;
    try {
      for(;;){
        const {done,value}=await reader.read();
        signal.throwIfAborted();
        if(done)break;
        if(!value?.length)continue;
        if(!size){
          mark('firstByteMs');
          if(response.headers.get('Content-Type')?.startsWith('audio/mpeg'))
            stream=await openMp3(attach,signal);
          signal.throwIfAborted();
          if(stream){
            metrics.streaming=true;
            startPlayer();
          }
        }
        size+=value.length;
        if(!stream || size<=clipLimit)chunks.push(value);
        if(stream)await appendAudio(stream.buffer,value,signal);
      }
      if(stream)stream.source.endOfStream();
      if(stream && size>clipLimit)return;
      return new Blob(chunks,{type:response.headers.get('Content-Type') || 'audio/mpeg'});
    } catch (error) {
      cancel();
      signal.throwIfAborted();
      throw Error('Ovoz uzatish uzildi. Qayta urinib ko‘ring.',{cause:error});
    } finally {
      signal.removeEventListener('abort',cancel);
    }
  }
  try {
    traceCamera('speech-request');
    const blob=clips.get(key) ?? await request('/api/speech', {
      method:'POST', signal:controller.signal, headers:{'Content-Type':'application/json',...roomHeaders(room)},
      body:JSON.stringify({text:key})
    }, download, 45000);
    controller.signal.throwIfAborted();
    if(!playback){
      if(!blob?.size)throw Error('Ovoz fayli bo‘sh. Qayta urinib ko‘ring.');
      attach(blob);
      startPlayer();
    }
    await playback;
    controller.signal.throwIfAborted();
    mark('completeMs');
    if(!controller.signal.aborted && blob?.size<=clipLimit){
      clips.delete(key);
      clips.set(key,blob);
      if(clips.size>8)clips.delete(clips.keys().next().value);
    }
  } catch (error) {
    mark(error?.name==='AbortError'?'abortedMs':'failedMs');
    if(error instanceof TypeError && metrics.requestMs===undefined)
      throw new Error('Ovoz xizmatiga ulanib bo‘lmadi. Tarmoqni tekshiring.',{cause:error});
    throw error;
  } finally {
    if (playback)controller.abort();
    unsubscribe?.();
    clearTimeout(watchdog);
    if (waitingForGesture===retry) {
      waitingForGesture=null;
      onBlocked?.(false);
    }
    if (onAbort) controller.signal.removeEventListener('abort', onAbort);
    if (audio && (audio!==output || audio.src===url)) {
      audio.onplaying = audio.ontimeupdate = audio.onpause = null;
      audio.onended = audio.onerror = null;
      audio.pause();
      audio.removeAttribute?.('src');
    }
    if (url) URL.revokeObjectURL(url);
    if (pendingSpeech === controller) pendingSpeech = null;
  }
}
export async function transcribeSegment(blob,signal,room) {
  if (localAsr) return tinyAsr.transcribe(blob,signal);
  const form = new FormData();
  form.append('audio',blob,'speech.'+(blob.type.includes('mp4')?'mp4':'webm'));
  const result=await request('/api/transcribe',{method:'POST',body:form,signal,headers:roomHeaders(room)},response=>response.json(),60000);
  return result.text;
}

// Short manual recordings and assembled live turns share the same final pass.
export function finalizeTranscript(raw) {
  return localAsr ? repairGreeting(raw) : raw;
}
export async function transcribe(blob,signal,room) {
  return finalizeTranscript(await transcribeSegment(blob,signal,room));
}
