import {traceCamera} from './camera-diagnostics.js';
import {withDeadline} from './with-deadline.js';

export class ApiError extends Error {
  constructor(message,status,retryAfter=0) { super(message); this.status=status; this.retryAfter=retryAfter; }
}

// The same deadline applies to response headers and body, including streaming audio.
async function request(path, options={}, read=response=>response.json(), timeout=12000) {
  return withDeadline(async signal => {
    const response = await fetch(path,{credentials:'same-origin',...options,signal});
    if (response.ok) return read(response);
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
    Promise.resolve(player.play()).catch(()=>{});
  } catch { output=null; }
}

export function resumeSpeech() {
  waitingForGesture?.();
}

export function stopSpeech() {
  pendingSpeech?.abort();
}

export function releaseSpeech() {
  stopSpeech();
  clips.clear();
  cacheScope=undefined;
  output?.pause();
  output?.removeAttribute?.('src');
  output=null;
}

export async function speak(text, onPlaying, room, subscribeHold, onBlocked) {
  stopSpeech();
  const controller = new AbortController();
  pendingSpeech = controller;
  let audio, url, onAbort, watchdog, unsubscribe, retry;
  // Scope a small replay buffer to this conversation. Keep no audio on disk.
  if(cacheScope!==room){clips.clear();cacheScope=room;}
  const key=text.trim();
  try {
    traceCamera('speech-request');
    const blob = clips.get(key) ?? await request('/api/speech', {
      method:'POST', signal:controller.signal, headers:{'Content-Type':'application/json',...roomHeaders(room)},
      body:JSON.stringify({text:key})
    }, response=>response.blob(), 45000);
    controller.signal.throwIfAborted();
    if(!blob.size)throw Error('Ovoz fayli bo‘sh. Qayta urinib ko‘ring.');
    url = URL.createObjectURL(blob);
    audio = output || new Audio();
    audio.src=url;
    await new Promise((resolve, reject) => {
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
        if (held || controller.signal.aborted)return;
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
          clearTimeout(watchdog);
          audio.pause();
        } else play();
      });
      play();
    });
    if(!controller.signal.aborted && blob.size<=512*1024){
      clips.delete(key);
      clips.set(key,blob);
      if(clips.size>8)clips.delete(clips.keys().next().value);
    }
  } finally {
    unsubscribe?.();
    clearTimeout(watchdog);
    if (waitingForGesture===retry) {
      waitingForGesture=null;
      onBlocked?.(false);
    }
    if (onAbort) controller.signal.removeEventListener('abort', onAbort);
    if (audio) {
      audio.onplaying = audio.ontimeupdate = audio.onpause = null;
      audio.onended = audio.onerror = null;
      audio.pause();
    }
    if (url) URL.revokeObjectURL(url);
    if (pendingSpeech === controller) pendingSpeech = null;
  }
}
export async function transcribe(blob,signal,room) {
  const form = new FormData();
  form.append('audio',blob,'speech.'+(blob.type.includes('mp4')?'mp4':'webm'));
  const result=await request('/api/transcribe',{method:'POST',body:form,signal,headers:roomHeaders(room)},response=>response.json(),60000);
  return result.text;
}
