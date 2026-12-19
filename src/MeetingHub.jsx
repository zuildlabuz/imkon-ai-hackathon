import {transcriptionNotice} from './tinyasr.js';
import React,{useState,useRef,useEffect} from 'react';
import {ArrowRight, LogOut, LoaderCircle, Mic, Hand, Settings2, Users, UserRound, Monitor, Camera, KeyRound, Info, Check} from 'lucide-react';
import {cleanCode,enterRoom,formatCode,leaveRoom,validCode} from './room-client.js';
import {prepareSpeech} from './backend.js';
import SignPlayback from './SignPlayback.jsx';
import LiveRoom from './LiveRoom.jsx';
import './rooms.css';

export function requestedRoom() {
  const query=new URLSearchParams(location.search);
  return query.has('room')?cleanCode(query.get('room')).slice(0,10):null;
}

export default function MeetingHub({user,onHome,onSettings,onSignOut,onExpired,settings,Mark,Modal,LocalConversation,toast}) {
  const [room,setRoom]=useState(null), [shared,setShared]=useState(false);
  const [invite,setInvite]=useState(requestedRoom);
  const [name,setName]=useState(()=>{try{return sessionStorage.getItem('imkon-name')||'';}catch{return '';}});
  const [mode,setMode]=useState('voice'),[capacity,setCapacity]=useState(2);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pending=useRef(null);
  const joining=invite!==null||!user;
  useEffect(()=>()=>pending.current?.abort(),[]);
  const resetAddress=()=>history.replaceState({},'',location.pathname);
  function reset(message='') {
    const rejoin=message && room && validCode(room.code);
    setRoom(null);setShared(false);setInvite(rejoin?room.code:user?null:'');setError(message);
    if(!rejoin)resetAddress();
    window.scrollTo(0,0);
  }
  function chooseJoin(value) {
    if(value===joining)return;
    setInvite(value?'':null);
    setError('');
    resetAddress();
  }
  async function start(event) {
    event.preventDefault();
    if (pending.current)return;
    if (!name.trim()) {setError('Suhbatda ko‘rinadigan ismingizni yozing.');return;}
    if (joining && !validCode(invite||'')) {setError('Taklifdagi 10 belgili xona kodini yozing.');return;}
    prepareSpeech();
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);setError('');
    try {
      const next=await enterRoom({name,mode,capacity,code:joining?invite:null},controller.signal);
      if (controller.signal.aborted) {void leaveRoom(next);return;}
      try{sessionStorage.setItem('imkon-name',name.trim());}catch{}
      history.replaceState({},'',location.pathname+'?room='+next.code);
      setRoom(next);window.scrollTo(0,0);
    } catch(e) {
      if (e.status===401&&!joining)onExpired();
      else if(!controller.signal.aborted)setError(e.status?e.message:'Xonaga ulanib bo‘lmadi. Tarmoqni tekshirib, qayta urining.');
    } finally {
      pending.current=null;
      if(!controller.signal.aborted)setBusy(false);
    }
  }
  if (room)return <LiveRoom room={room} settings={settings} onLeave={reset} onSettings={onSettings} onExpired={onExpired} Mark={Mark} Modal={Modal}/>;
  if (shared&&user)return <LocalConversation {...{user,settings,toast,onSettings,onSignOut,onExpired}} onHome={()=>reset()}/>;
  const voice=mode==='voice';
  return <div className="room-ui room-lobby">
    <header className="room-header">
      <button className="room-brand" aria-label="Bosh sahifaga qaytish" onClick={onHome}><Mark/></button>
      <div className="room-head-actions">
        <button type="button" className="r-icon" onClick={onSettings} aria-label="Sozlamalar" title="Sozlamalar"><Settings2 size={20}/></button>
        {user&&<button type="button" className="r-plain" aria-label="Hisobdan chiqish" onClick={onSignOut}><span>{user.name}</span><LogOut size={17}/></button>}
      </div>
    </header>
    <main id="main" className="lobby-layout">
      <section className={'lobby-preview '+(voice?'is-voice':'is-sign')} aria-label="Tanlangan rejim ko‘rinishi">
        <div className="lobby-demo">
          {voice?<img className="microphone-picture" src="/assets/room-microphone.png" alt=""/>:<SignPlayback utterance={null}/>}
        </div>
        <div className="lobby-legend">
          <h2>{voice?'Ovoz bilan':'Imo-ishora bilan'}</h2>
          <p>{voice?'Siz gapirasiz. Suhbatdoshingizning ishoralarini AI ovozida eshitasiz.':'Siz ishora qilasiz. Suhbatdoshingizning gaplarini 3D tarjimon ko‘rsatadi.'}</p>
        </div>
      </section>
      <section className="lobby-form-panel">
        <h1>{joining?'Suhbatga qo‘shiling':'Suhbatni boshlang'}</h1>
        {user&&<div className="lobby-switch" role="group" aria-label="Xona tanlash">
          <button aria-pressed={!joining} onClick={()=>chooseJoin(false)} disabled={busy}>Yangi xona</button>
          <button aria-pressed={joining} onClick={()=>chooseJoin(true)} disabled={busy}><KeyRound size={16}/> Kod bilan kirish</button>
        </div>}
        <form onSubmit={start}>
          <fieldset disabled={busy} className="lobby-fields">
            <label className="lobby-field" htmlFor="participant-name">Ismingiz</label>
            <div className="lobby-input"><UserRound size={18}/><input id="participant-name" autoComplete="given-name" maxLength={40} required
              placeholder="Ismingizni kiriting" value={name} onChange={e=>setName(e.target.value)}/></div>
            <fieldset className="role-pick"><legend>Qanday suhbatlashasiz?</legend>
              <div className="role-options">
                {['voice','sign'].map(option=>{
                  const isVoice=option==='voice', Icon=isVoice?Mic:Hand;
                  return <label key={option} className={mode===option?'chosen':''}>
                    <input type="radio" name="mode" value={option} checked={mode===option} onChange={()=>setMode(option)}/>
                    <Icon size={24}/><strong>{isVoice?'Ovoz bilan':'Imo-ishora bilan'}</strong>
                    <span className="choice-mark">{mode===option&&<Check strokeWidth={3} size={13}/>}</span>
                  </label>;
                })}
              </div>
            </fieldset>
            {joining?<><label className="lobby-field" htmlFor="room-code">Xona kodi</label>
              <div className="lobby-input"><KeyRound size={18}/><input id="room-code" autoCapitalize="characters" autoComplete="off" spellCheck="false" required
                placeholder="XXXXX-XXXXX" value={formatCode(invite||'')} onChange={e=>{
                  const value=e.target.value;
                  const fromUrl=value.includes('?room=')?value.split('?room=')[1].split(/[&#]/)[0]:value;
                  setInvite(cleanCode(fromUrl).slice(0,10));setError('');
                }}/></div></>:
              <fieldset className="capacity-pick">
                <legend>Necha kishi qatnashadi?</legend>
                <div>
                  {[[2,'Ikki kishi'],[8,'Guruh · 8 kishigacha']].map(([value,title])=>
                    <label className={capacity===value?'chosen':''} key={value}>
                      <input type="radio" name="capacity" value={value} checked={capacity===value} onChange={()=>setCapacity(value)}/>{title}
                    </label>)}
                </div>
              </fieldset>}
            {error&&<p className="room-warning" role="alert"><Info size={17}/>{error}</p>}
            <button className="r-primary create-room" type="submit">{busy?<><LoaderCircle size={19} className="spin"/> Ulanmoqda…</>:<>{joining?'Xonaga kirish':'Xona yaratish'} <ArrowRight size={20}/></>}</button>
          </fieldset>
        </form>
        <p className="lobby-privacy">{voice?<Mic size={15}/>:<Camera size={15}/>}
          {voice?'Mikrofonni yoqsangiz, ovozli rejimdagi suhbatdoshlar sizni eshitadi. '+transcriptionNotice:'Kirgach, kamerani yoqishingiz mumkin. Tasvir qurilmangizda qoladi.'}</p>
        {user&&!joining&&<button className="lobby-local" onClick={()=>{prepareSpeech();setShared(true);}} disabled={busy}><Monitor size={18}/> Bir qurilmada suhbat <ArrowRight size={16}/></button>}
        {!user&&<button className="lobby-local" onClick={onHome} disabled={busy}><Users size={18}/> Yangi xona yaratish uchun hisobga kiring</button>}
      </section>
    </main>
  </div>;
}
