import {speechParts} from './speech-text.js';
import {useEffect,useRef,useState} from 'react';
import {listenForTurns} from './live-voice.js';
import {speak,stopSpeech,releaseSpeech,resumeSpeech} from './backend.js';
import {createRoomAudio} from './room-audio.js';
import {connectRoom} from './room-client.js';

export function useRoom(room,onLeave,onExpired) {
  const {self}=room;
  const voice=self.mode==='voice';
  const [members,setMembers]=useState(room.members), [messages,setMessages]=useState(room.messages);
  const [connection,setConnection]=useState('connecting'), [error,setError]=useState('');
  const [camera,setCamera]=useState(false), [mic,setMic]=useState('off'), [status,setStatus]=useState('');
  const [blocked,setBlocked]=useState(false), [muted,setMuted]=useState(false);
  const [speechBlocked,setSpeechBlocked]=useState(false);
  // The room stream is subscribed once. Keep the latest audience available
  // to its message callback, including joins and leaves during the call.
  const roster=useRef(room.members);
  const [remoteSpeakers,setRemoteSpeakers]=useState([]), [peers,setPeers]=useState({});
  const [playback,setPlayback]=useState(null), [speaking,setSpeaking]=useState(false);
  const [signBusy,setSignBusy]=useState(false);
  const [signed,setSigned]=useState(null), [queued,setQueued]=useState(0);
  const client=useRef(null), audio=useRef(null), speaker=useRef(false), microphone=useRef(null), capture=useRef(null);
  const stream=useRef(null), preview=useRef(null), alive=useRef(true), output=useRef(true);
  const signing=useRef(null), signingQueue=useRef([]), voicing=useRef(null), voiceQueue=useRef([]);
  const online=useRef(false), localTalking=useRef(false), remoteTalking=useRef(new Set());
  const attempts=useRef(new Set()), showingExample=useRef(false);

  const [voiceStatus,setVoiceStatus]=useState({});
  const speechOrder=useRef(0), timings=useRef(new Map());
  // Only the signing device knows the capture clock. Pair local audio events
  // or remote playback receipts with it by ID, never send those clocks.
  function timingFor(id) {
    const measure=timings.current.get(id);
    if(!measure)return;
    return data=>{
      measure(data);
      if(data.completeMs!=null || data.failedMs!=null || data.abortedMs!=null)timings.current.delete(id);
    };
  }

  function rememberPlayback(id,status) {
    if(!alive.current)return;
    if(!voice && roster.current.some(m=>m.mode==='voice')){
      const timing=timings.current.get(id);
      if(timing){
        timing({state:status==='playing'?'SPEAKING':status.toUpperCase(),remote:true});
        if(['played','failed','muted'].includes(status))timings.current.delete(id);
      }
    }
    setVoiceStatus(previous=>{
      if(previous[id]==='played' || previous[id]===status)return previous;
      return {...Object.fromEntries(Object.entries(previous).slice(-99)),[id]:status};
    });
  }
  function report(message,status) {
    if(message.kind!=='sign' || !alive.current || !online.current)return;
    if(!voice) {
      if(message.author.id===self.id && !roster.current.some(m=>m.mode==='voice'))rememberPlayback(message.id,status);
      return;
    }
    // A delayed receipt never blocks or duplicates the actual speech.
    client.current?.send({type:'playback',id:message.id,status,order:++speechOrder.current}).catch(()=>{});
  }
  function updateSpeech() {
    const task=voicing.current;
    if(!task || !alive.current || !online.current || !output.current)return;
    const held=!task.priority && (localTalking.current || remoteTalking.current.size>0);
    // A loud room or a stuck microphone must not hold a sign indefinitely.
    // Resume the same audio position and give this short turn the floor.
    if(held && !task.timeout) task.timeout=setTimeout(()=>{
      if(voicing.current!==task || !alive.current)return;
      task.priority=true;
      updateSpeech();
    },2200);
    if(task.held===held)return;
    task.held=held;
    task.setHeld?.(held);
    if(held && speaker.current) {
      speaker.current=false;
      audio.current?.setStream(stream.current);
      setSpeaking(false);
    }
    setPlayback(held?null:task.message);
  }
  function cancelSpeech() {
    if(voicing.current) {
      clearTimeout(voicing.current.timeout);
      if(!output.current)report(voicing.current.message,'muted');
    }
    if(!output.current)for(const message of voiceQueue.current)report(message,'muted');
    voiceQueue.current=[];
    if(voicing.current)stopSpeech();
    voicing.current=null;
    setSpeechBlocked(false);
    speaker.current=false;
    setPlayback(null);setSpeaking(false);
    if(online.current)audio.current?.setStream(stream.current);
  }
  function stopMic() {
    capture.current=null;
    microphone.current?.abort();
    microphone.current=null;
    audio.current?.setStream(null);
    stream.current=null;
    localTalking.current=false;
    updateSpeech();
    setMic('off');
    setStatus('');
  }
  async function toggleMic() {
    if(microphone.current){
      const current=microphone.current;
      if(capture.current){
        setMic('finishing');
        await capture.current.finish();
      }
      if(microphone.current===current)stopMic();
      return;
    }
    if(!online.current || !alive.current || !voice)return;
    const controller=new AbortController();
    microphone.current=controller;
    setError('');setMic('pending');
    audio.current?.resume();
    function failed(e) {
      if(controller.signal.aborted)return;
      stopMic();
      setError(e.message||'Mikrofonni yoqib bo‘lmadi.');
    }
    listenForTurns({
      room,signal:controller.signal,speakerBusy:()=>speaker.current,
      onStream(value) {
        if(value && (controller.signal.aborted || microphone.current!==controller || !online.current)) {
          value.getTracks().forEach(track=>track.stop());
          return;
        }
        if(microphone.current!==controller)return;
        stream.current=value;
        audio.current?.setStream(speaker.current?null:value);
        if(value)setMic('on');
      },
      onLevel(level){preview.current?.style.setProperty('--voice-level',level.toFixed(2));},
      onStatus:setStatus,
      onActivity(active) {
        if(controller.signal.aborted || microphone.current!==controller)return;
        localTalking.current=active;
        updateSpeech();
      },
      onText(text){if(!controller.signal.aborted)publish('voice',text);},
      onError:failed,
      onTranscriptionError(e) {
        if(!controller.signal.aborted)setError('Nutq matnga aylanmadi. '+e.message);
      }
    }).then(session=>{
      if(microphone.current===controller)capture.current=session;
    }).catch(failed);
  }

  function enqueue(queue,message) {
    if(queue.length>=8) {
      const dropped=queue.shift();
      if(queue===voiceQueue.current)report(dropped,'failed');
      setError('Xabarlar ko‘payib ketdi. O‘tkazib yuborilgan xabarni chatdan qayta ijro eting.');
    }
    queue.push(message);
  }

  // Hands and speech each have one player. Never interrupt an unfinished sign
  // with the next participant, or speak past messages after opening the room.
  function showSign(message,manual=false) {
    if(!alive.current||!online.current)return;
    // Examples stay on this device. A real turn always takes precedence.
    if(message.example && signing.current && !showingExample.current)return;
    if(signing.current&&!manual&&!showingExample.current) {
      enqueue(signingQueue.current,message);
      setQueued(signingQueue.current.length);
      return;
    }
    const item={...message,id:crypto.randomUUID()};
    showingExample.current=!!message.example;
    signing.current=item.id;setSignBusy(true);setSigned(item);
  }
  function clearFinishedSign(id) {
    setSigned(item=>item?.id===id && !signing.current ? null : item);
  }
  function finishSign(id) {
    if(signing.current!==id)return;
    signing.current=null;
    const next=signingQueue.current.shift();
    setQueued(signingQueue.current.length);
    if(next)showSign(next);
    else setSignBusy(false);
  }
  async function say(message,manual=false) {
    if(!alive.current||!online.current)return;
    if(!output.current) {
      report(message,'muted');
      if(manual)setError('Ovoz o‘chirilgan. Avval ovozni yoqing.');
      return;
    }
    if(voicing.current) {
      if(voicing.current.message.id!==message.id && !voiceQueue.current.some(m=>m.id===message.id)) {
        report(message,'queued');
        enqueue(voiceQueue.current,message);
      }
      return;
    }
    const task={message,priority:manual};
    report(message,'queued');
    voicing.current=task;
    updateSpeech();
    try {
      const timing=timingFor(message.id);
      timing?.({state:'REQUESTING'});
      await speak(message.text,()=>{
        if(voicing.current!==task || !alive.current || !online.current || !output.current || task.held)return;
        speaker.current=true;
        audio.current?.setStream(null);
        setSpeaking(true);
        report(message,'playing');
      },room,setHeld=>{
        task.setHeld=setHeld;
        setHeld(task.held);
        return ()=>{task.setHeld=null;};
      },value=>{
        if(alive.current && voicing.current===task){
          setSpeechBlocked(value);
          if(value)report(message,'blocked');
        }
      },timing);
      if(voicing.current===task)report(message,'played');
    } catch(e) {
      if(voicing.current===task && alive.current && e.name!=='AbortError'){
        report(message,'failed');
        setError(e.message+' Chatdagi ovoz tugmasini bosing.');
      }
    } finally {
      clearTimeout(task.timeout);
      if(voicing.current===task && alive.current && online.current) {
        voicing.current=null;speaker.current=false;
        audio.current?.setStream(stream.current);
        setPlayback(null);setSpeaking(false);
        const next=voiceQueue.current.shift();
        if(next)void say(next);
      }
    }
  }
  function toggleOutput() {
    output.current=!output.current;
    setMuted(!output.current);
    audio.current?.setOutput(output.current);
    if(!output.current)cancelSpeech();
  }
  function received(message) {
    setMessages(list=>[...list.filter(item=>item.id!==message.id),message].sort((a,b)=>a.time-b.time).slice(-100));
    if(message.author.id===self.id) {
      if(voice)return;
      if(message.kind==='sign') {
        // A solo camera test or a room with no speech listener still needs
        // an audible translation. With a voice peer, avoid a second speaker.
        if(!roster.current.some(m=>m.mode==='voice'))void say(message);
        return;
      }
    }
    if(!voice)showSign(message);
    else if(message.kind!=='voice')void say(message);
  }
  async function publish(kind,text,previous,timing) {
    const body=text.trim();
    if(!body||!alive.current)return;
    // Enqueue every part before awaiting any reply. The room client
    // serializes these sends, so a later turn cannot slip between parts.
    if(body.length>1000) {
      await Promise.all(speechParts(body).map(part=>publish(kind,part)));
      return;
    }
    const id=previous?.id||crypto.randomUUID();
    if(attempts.current.has(id))return;
    attempts.current.add(id);
    if(timing){
      if(timings.current.size>=32)timings.current.delete(timings.current.keys().next().value);
      timings.current.set(id,timing);
    }
    const item={id,author:self,time:previous?.time||Date.now(),kind,text:body,pending:true};
    setMessages(list=>[...list.filter(m=>m.id!==id),item].slice(-100));
    try {
      if(!online.current)throw Error('Xona bilan aloqa uzildi.');
      await client.current.send({type:'message',id,kind,text:body});
    } catch(e) {
      timings.current.delete(id);
      if(alive.current && e.name!=='AbortError') {
        setMessages(list=>list.map(m=>m.id===id&&m.pending?{...m,pending:false,failed:true}:m));
        setError(e.status?e.message:'Xabar yuborilmadi. Chatdan qayta yuborish mumkin.');
      }
    } finally {attempts.current.delete(id);}
  }
  useEffect(()=>{
    alive.current=true;
    function disconnect() {
      online.current=false;
      timings.current.clear();
      cancelSpeech();
      stopMic();
      setCamera(false);
      audio.current?.update([]);
      remoteTalking.current.clear();setRemoteSpeakers([]);
      signingQueue.current=[];signing.current=null;
      setQueued(0);setSigned(null);setSignBusy(false);
    }
    if(voice)audio.current=createRoomAudio({
      self,iceServers:room.iceServers,sendSignal:(to,signal)=>client.current.send({type:'signal',to,signal}),
      onBlocked:setBlocked,
      onState:(id,state)=>setPeers(prev=>({...prev,[id]:state})),
      onSpeaking:(id,active)=>{
        if(active)remoteTalking.current.add(id);
        else remoteTalking.current.delete(id);
        updateSpeech();
        setRemoteSpeakers(prev=>active?[id,...prev.filter(x=>x!==id)]:prev.filter(x=>x!==id));
      }
    });
    client.current=connectRoom(room,{
      onConnection(state) {
        online.current=state==='online';
        setConnection(state);
        if(!online.current)disconnect();
      },
      onMembers(next){roster.current=next;setMembers(next);audio.current?.update(next);},
      onMessage:received,onPlayback:rememberPlayback,
      onSignal:(from,data)=>audio.current?.receive(from,data),
      onEnd(e){disconnect();if(e.status===401)onExpired();else onLeave(e.message);}
    });
    const hide=()=>{
      alive.current=false;
      disconnect();releaseSpeech();audio.current?.close();
    };
    const restored=event=>{if(event.persisted)onLeave('Xonaga qaytish uchun kodni kiriting.');};
    window.addEventListener('pagehide',hide);
    window.addEventListener('pageshow',restored);
    return ()=>{
      alive.current=false;
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',restored);
      client.current.close();
      disconnect();releaseSpeech();
      audio.current?.close();audio.current=null;
    };
  },[room]);

  const remote=members.find(m=>m.id===remoteSpeakers[0]);
  const peerProblem=members.some(m=>peers[m.id]==='failed');
  return {members,messages,connection,error,setError,camera,setCamera:value=>{
    if(!value || (online.current && alive.current && !voice))setCamera(value);
  },mic,status,blocked:blocked||speechBlocked,speechBlocked,muted,peerProblem,remote,
    playback,speaking,voiceStatus,signed,signBusy,clearFinishedSign,finishSign,queued,preview,toggleMic,toggleOutput,publish,
    retry:message=>publish(message.kind,message.text,message),
    play:message=>voice?say(message,true):showSign(message,true),
    sample:text=>{if(!voice)showSign({text,example:true});},
    readSign:message=>say(message,true),
    resume:()=>{
      if(voicing.current && speechBlocked){voicing.current.priority=true;updateSpeech();}
      resumeSpeech();audio.current?.resume();
    }};
}
