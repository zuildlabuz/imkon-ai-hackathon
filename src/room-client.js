import {ApiError,roomHeaders} from './backend.js';
import {withDeadline} from './with-deadline.js';

export const formatCode = code=>code.replace(/(.{5})(?=.)/,'$1-');
export const cleanCode = value=>value.toUpperCase().replace(/[\s-]/g,'');
export const validCode = value=>/^[A-HJ-NP-Z2-9]{10}$/.test(cleanCode(value));

async function checked(response) {
  if (response.ok) return response;
  const body=await response.json().catch(()=>({}));
  throw new ApiError(body.error || 'Xona bilan bog‘lanib bo‘lmadi.',response.status);
}

function post(path,body,room,signal,keepalive=false) {
  return withDeadline(async active=>{
    const response=await checked(await fetch('/api/rooms/'+path,{
      method:'POST',credentials:'same-origin',signal:active,keepalive,
      headers:{'Content-Type':'application/json',...roomHeaders(room)},
      body:JSON.stringify(body)
    }));
    return response.status===204 ? null : response.json();
  },signal,12000,'Xonadan javob kelmadi. Qayta urinib ko‘ring.');
}

export function enterRoom({code,name,mode,capacity},signal) {
  const membership={name:name.trim(),mode};
  return code ? post('join',{...membership,code:cleanCode(code)},null,signal)
    : post('create',{...membership,capacity},null,signal);
}

export function inviteUrl(code) {
  const lan=document.querySelector('meta[name="imkon-lan-origin"]')?.content;
  const link=new URL('/',lan||location.origin);
  link.searchParams.set('room',code);
  return link.href;
}

export function leaveRoom(room) {
  // The bearer travels only in a request header. The shared URL contains
  // the room code, never an account credential or a member session.
  return post(room.code+'/action',{type:'leave'},room,undefined,true).catch(()=>{});
}

export async function readEvents(stream,signal,emit) {
  signal.throwIfAborted();
  const reader=stream.getReader(), decoder=new TextDecoder();
  let buffer='';
  const cancel=()=>{reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',cancel,{once:true});
  try {
    while(!signal.aborted) {
      const {value,done}=await reader.read();
      if (done) return;
      buffer+=decoder.decode(value,{stream:true});
      let end;
      while ((end=buffer.indexOf('\n'))!==-1) {
        const line=buffer.slice(0,end).trim();
        buffer=buffer.slice(end+1);
        if (signal.aborted) return;
        emit(line?JSON.parse(line):null);
      }
      if (buffer.length>1024*1024) throw Error('Xona xabari juda katta.');
    }
  } finally {
    signal.removeEventListener('abort',cancel);
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

// A single stream per tab. After reconnect, the server snapshot closes
// delivery gaps. Historical messages should never restart the loudspeaker.
export function connectRoom(room,{onMembers,onMessage,onSignal,onConnection,onEnd,onPlayback}) {
  const lifetime=new AbortController();
  const {signal}=lifetime;
  const seen=new Set(room.messages.map(m=>m.id));
  let reconnect, attempts=0, current;
  function accept(message) {
    if (!message||seen.has(message.id)||signal.aborted) return;
    seen.add(message.id);
    if(seen.size>350)seen.delete(seen.values().next().value);
    onMessage(message);
  }
  function end(error) {
    if(signal.aborted)return;
    close(false);
    onEnd(error);
  }
  function terminal(e) {return [401,403,404,410].includes(e.status);}
  // Message POSTs must reach the server in the signer's order. RTP/ICE and
  // playback receipts stay independent, even during a slow message request.
  let lastMessage;
  function send(action) {
    if(action.type!=='message')return transmit(action);
    const result=lastMessage ? lastMessage.then(()=>transmit(action)) : transmit(action);
    const settled=result.catch(()=>{});
    lastMessage=settled;
    settled.then(()=>{if(lastMessage===settled)lastMessage=null;});
    return result;
  }
  async function transmit(action) {
    signal.throwIfAborted();
    try {
      const reply=await post(room.code+'/action',action,room,signal);
      if(reply?.message)accept(reply.message);
      return reply;
    } catch(e) {
      if (terminal(e))end(e);
      throw e;
    }
  }
  async function listen() {
    if (signal.aborted) return;
    const connection=new AbortController();
    current=connection;
    let timeout;
    function arm(ms) {
      clearTimeout(timeout);
      timeout=setTimeout(()=>connection.abort(),ms);
    }
    arm(15000);
    try {
      const response=await checked(await fetch('/api/rooms/'+room.code+'/events',{
        headers:roomHeaders(room),signal:connection.signal,cache:'no-store',credentials:'same-origin'
      }));
      await readEvents(response.body,connection.signal,event=>{
        if(signal.aborted||connection!==current)return;
        arm(25000);
        if(!event)return;
        if(event.type==='snapshot') {
          attempts=0;
          onConnection('online');
          onMembers(event.members);
          event.messages.forEach(accept);
        } else if(event.type==='members') onMembers(event.members);
        else if(event.type==='message')accept(event.message);
        else if(event.type==='playback')onPlayback?.(event.id,event.status);
        else if(event.type==='signal')onSignal(event.from,event.signal);
      });
    } catch(e) {
      if(signal.aborted||connection!==current)return;
      if(terminal(e)) {end(e);return;}
    } finally { clearTimeout(timeout); }
    if (signal.aborted||current!==connection)return;
    onConnection('connecting');
    reconnect=setTimeout(listen,Math.min(4500,450*2**attempts++));
  }
  function offline() {
    clearTimeout(reconnect);
    current?.abort();
    current=null;
    onConnection('connecting');
  }
  function retry() {
    offline();
    listen();
  }
  function exit(){close(true);}
  function close(notify=true) {
    if (signal.aborted) return;
    lifetime.abort();
    current?.abort();
    clearTimeout(reconnect);
    window.removeEventListener('pagehide',exit);
    window.removeEventListener('online',retry);
    window.removeEventListener('offline',offline);
    if(notify)void leaveRoom(room);
  }
  window.addEventListener('pagehide',exit);
  window.addEventListener('online',retry);
  window.addEventListener('offline',offline);
  listen();
  return {send,close};
}
