import {transcriptionNotice} from './tinyasr.js';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {AudioLines,Check,Clock3,Copy,Hand,Info,MessageCircle,Mic,MicOff,PhoneOff,
  RefreshCw,Send,Settings2,Sparkles,UserRoundPlus,Users,Video,VideoOff,Volume2,VolumeX,X} from 'lucide-react';
import UzbekSignCamera from './UzbekSignCamera.jsx';
import SignPlayback from './SignPlayback.jsx';
import {formatCode,inviteUrl} from './room-client.js';
import {useRoom} from './use-room.js';
import {prepareSpeech} from './backend.js';

const sources={voice:'Ovoz',sign:'Imo-ishora',text:'Matn'};
const timeFormat=new Intl.DateTimeFormat('uz-UZ',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

function Invitation({room}) {
  const link=inviteUrl(room.code);
  const local=['localhost','127.0.0.1','[::1]'].includes(new URL(link).hostname);
  const lan=!!document.querySelector('meta[name="imkon-lan-origin"]');
  const [qr,setQr]=useState(''),[copied,setCopied]=useState('');
  const field=useRef(null);
  useEffect(()=>{
    if(local)return;
    let alive=true;
    import('qrcode').then(q=>q.default.toDataURL(link,{width:300,margin:2,color:{dark:'#201840'}}))
      .then(data=>{if(alive)setQr(data);}).catch(()=>{});
    return ()=>{alive=false;};
  },[link,local]);
  async function copy() {
    try {await navigator.clipboard.writeText(link);setCopied('Havola nusxalandi');}
    catch {field.current?.select();setCopied('Havolani belgiladik. Uni nusxalang.');}
  }
  return <div className="room-dialog">
    <h2>Suhbatga taklif qiling</h2>
    <p>{local?'Bu xona faqat shu kompyuterda ochiladi. Telefon bilan ulanish uchun mahalliy HTTPS serverini ishga tushiring va uning manzilida yangi xona yarating.':
      qr?'QR kodni skanerlang yoki suhbatdoshingizga havolani yuboring.':'Suhbatdoshingizga havolani yuboring.'}</p>
    {lan&&!local&&<p>Ikkala qurilma bir Wi-Fi tarmog‘ida bo‘lsin. Kamera va mikrofon uchun qurilmalar HTTPS sertifikatiga ishonishi kerak. Sertifikat haqida ogohlantirish chiqsa, ulanishni davom ettirmang.</p>}
    {qr&&<img className="room-qr" src={qr} alt="Xonaga kirish uchun QR kod"/>}
    <strong className="invite-code">{formatCode(room.code)}</strong>
    <input aria-label="Taklif havolasi" readOnly value={link} ref={field} onFocus={e=>e.target.select()}/>
    <button className="r-primary" onClick={copy}>{copied?<Check size={18}/>:<Copy size={18}/>} {copied||'Havolani nusxalash'}</button>
    <p>Kodni faqat suhbatdoshingizga bering. Kirgan odam oxirgi 50 ta xabarni ko‘radi. {transcriptionNotice} Ovozli rejimdagilar bir-birini eshitadi. O‘qiladigan matn ElevenLabs xizmatiga yuboriladi.</p>
  </div>;
}

function ParticipantList({self,members}) {
  return <div className="room-dialog">
    <h2>Ishtirokchilar</h2>
    <ul className="room-members">{members.map(m=><li key={m.id}>
      <span>{m.mode==='voice'?<Mic size={19}/>:<Hand size={19}/>}</span>
      <div><b>{m.name}{self.id===m.id?' (siz)':''}</b><small>{m.mode==='voice'?'Ovoz bilan':'Imo-ishora bilan'}</small></div>
    </li>)}</ul>
  </div>;
}

const sourceIcons={voice:Mic,sign:Hand,text:MessageCircle};
const playbackLabels={
  queued:'Ovoz navbatda',playing:'Ovoz ijro etilmoqda',played:'Ovoz ijro etildi',
  muted:'Ovoz o‘chirilgan',blocked:'Ovoz uchun ruxsat kerak',failed:'Ovoz ijro etilmadi'
};

function RoomMessage({message:m,room,call,tone}) {
  const mine=m.author.id===room.self.id, voice=room.self.mode==='voice';
  const receivedSign=voice&&!mine&&m.kind==='sign';
  const replay=receivedSign?'Ovozda eshitish':voice?'AI ovozida o‘qish':'Ishorada ko‘rish';
  const Source=sourceIcons[m.kind]||MessageCircle;
  const confirmed=!m.pending&&!m.failed;
  const state=mine&&m.kind==='sign'&&confirmed?call.voiceStatus?.[m.id]:null;
  const status=state==='played'&&room.capacity>2?'Kamida bir qurilmada ijro etildi':playbackLabels[state];
  return <article className={'room-message'+(mine?' my-message':'')} data-kind={m.kind} data-tone={tone}>
    <div className="msg-author">
      <strong dir="auto">{mine?'Siz':m.author.name}</strong>
      <span><Source size={13} aria-hidden="true"/>{sources[m.kind]}</span>
    </div>
    <p dir="auto">{m.text}</p>
    {status&&<div className="msg-playback" data-state={state} role="status">
      {['muted','blocked','failed'].includes(state)?<VolumeX size={14}/>:<Volume2 size={14}/>}
      {status}
    </div>}
    <div className="msg-foot">
      {m.failed?<button className="msg-retry" onClick={()=>call.retry(m)}><RefreshCw size={14}/> Qayta yuborish</button>:
        m.pending?<span className="msg-pending"><Clock3 size={14}/> Yuborilmoqda</span>:<>
          <button className={receivedSign?'msg-listen':undefined} aria-label={replay} title={replay}
            onClick={()=>call.play(m)} disabled={voice?!!call.playback:call.signBusy}>
            {voice?<Volume2 size={17}/>:<Hand size={17}/>}{receivedSign&&replay}
          </button>
          {!voice&&mine&&m.kind==='sign'&&
            <button aria-label="Ishorani shu qurilmada ovozda aytish" title="Shu qurilmada ovozda aytish"
              onClick={()=>call.readSign(m)} disabled={!!call.playback}><Volume2 size={17}/></button>}
        </>}
      <time dateTime={new Date(m.time).toISOString()}>{timeFormat.format(m.time)}</time>
      {mine&&confirmed&&<Check size={15} role="img" aria-label="Yuborildi"/>}
    </div>
  </article>;
}

export function RoomChat({room,call,invite}) {
  const [draft,setDraft]=useState('');
  const feed=useRef(null), follow=useRef(true);
  const alone=call.members.length===1;
  // Keep the same colour for each author even as others join or leave.
  const tones=useRef(new Map());
  function toneFor(id) {
    if(id===room.self.id)return undefined;
    if(!tones.current.has(id))tones.current.set(id,tones.current.size%7);
    return tones.current.get(id);
  }
  useEffect(()=>{
    const list=feed.current;
    if(follow.current&&list)list.scrollTop=list.scrollHeight;
  },[call.messages,call.voiceStatus]);
  useEffect(()=>{
    const list=feed.current;
    if(typeof ResizeObserver==='undefined')return;
    const resize=new ResizeObserver(()=>{
      if(follow.current)list.scrollTop=list.scrollHeight;
    });
    resize.observe(list);
    return ()=>resize.disconnect();
  },[]);
  function send(e) {
    e.preventDefault();
    if(!draft.trim())return;
    follow.current=true;
    void call.publish('text',draft);setDraft('');
  }
  return <aside className="room-chat" aria-label="Suhbat yozishmalari">
    <header><MessageCircle size={19}/><h2>Chat</h2></header>
    <div className="room-log" ref={feed} role="log" aria-label="Xabarlar" aria-relevant="additions"
      onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<55;}}>
      {!call.messages.length&&<div className="empty-room">
        <div><MessageCircle size={26}/></div>
        <strong>{alone?'Suhbatdoshingizni kutyapsiz':'Hali xabar yo‘q'}</strong>
        <p>Gaplar va ishoralar shu yerda matn ko‘rinishida chiqadi.</p>
        {alone&&<button onClick={invite}>Taklif havolasini olish</button>}
      </div>}
      {call.messages.map(m=><RoomMessage key={m.id} message={m} room={room}
        call={call} tone={toneFor(m.author.id)}/>)}
    </div>
    <form onSubmit={send} className="room-composer">
      <input aria-label="Xabar yozish" placeholder="Xabar yozing…" maxLength={1000} value={draft}
        onChange={e=>setDraft(e.target.value)} autoComplete="off"/>
      <button type="submit" aria-label="Xabarni yuborish" disabled={!draft.trim()}><Send size={19}/></button>
    </form>
  </aside>;
}

function VoiceStage({call,room}) {
  const {mic,remote,playback,speaking,status}=call;
  const talking=mic==='on'&&status==='Ovoz eshitilmoqda…';
  const title=call.speechBlocked?'Ovoz uchun ruxsat kerak':playback?(speaking?'AI gapiryapti':'AI ovozi tayyorlanmoqda…'):
    remote?remote.name+' gapiryapti':talking?'Siz gapiryapsiz':mic==='pending'?'Mikrofonga ruxsat bering':
    mic==='on'?'Mikrofon yoniq':'Mikrofon o‘chiq';
  const subtitle=playback?playback.text:remote?'Jonli ovoz':talking?'Gapingiz tugagach, matn chatga chiqadi.':
    mic==='finishing'?'Oxirgi gap matnga aylantirilmoqda…':mic==='on'?status:mic==='pending'?'Brauzer so‘rovini tasdiqlang.':'Gapirish uchun mikrofonni yoqing.';
  const owner=playback?.author||remote||room.self;
  return <section ref={call.preview} className={'room-stage voice-stage'+(playback?' ai-active':'')+(speaking||remote?' sound-active':'')} aria-label="Ovozli suhbat">
    <div className="room-source">{playback?<Sparkles size={17}/>:<AudioLines size={17}/>}
      <span>{playback?'AI ovozi':remote||mic==='on'?'Jonli ovoz':'Ovoz bilan'} · {owner.name}{owner.id===room.self.id?' (siz)':''}</span>
    </div>
    <button type="button" className="voice-visual" aria-label={mic==='off'||mic==='finishing'?'Gapirishni boshlash':'Tinglashni to‘xtatish'}
      disabled={mic==='finishing'||call.connection!=='online'&&mic==='off'} onClick={call.toggleMic} aria-pressed={mic==='on'}>
      <img className="microphone-picture" src="/assets/room-microphone.png" alt=""/>
    </button>
    <div className="voice-caption" role="status"><h2>{title}</h2><p>{subtitle}</p></div>
  </section>;
}

function SignStage({call}) {
  return <section className="room-stage interpreter-stage" aria-label="3D tarjimon">
    <div className="room-source"><Hand size={17}/><span>{call.signed?.example?'Namuna · faqat sizga':call.signed?call.signed.author.name+' · '+sources[call.signed.kind]:'3D tarjimon'}
      {call.queued?' · Navbatda '+call.queued:''}</span></div>
    <SignPlayback cameraActive={call.camera} utterance={call.signed} onFinish={call.finishSign} queued={call.queued} onRest={call.clearFinishedSign}/>
    {!call.signed&&<div className="sign-intro">Chatga matn yozing yoki suhbatdoshingiz gapini tugatishini kuting.</div>}
  </section>;
}

export default function LiveRoom({room,onLeave,onSettings,onExpired,settings,Mark,Modal}) {
  const voice=room.self.mode==='voice';
  const [dialog,setDialog]=useState('');
  const [cameraIssue,setCameraIssue]=useState('');
  const close=useCallback(()=>setDialog(''),[]);
  const invite=()=>setDialog('invite');
  const call=useRoom(room,onLeave,onExpired);
  const online=call.connection==='online', enabled=voice?call.mic==='on'||call.mic==='pending':call.camera;
  const Icon=voice?(enabled?Mic:MicOff):(enabled?Video:VideoOff);
  const device=voice?'Mikrofonni':'Kamerani';
  const label=call.mic==='pending'?'Bekor qilish':cameraIssue?'Kamerani qayta yoqish':device+(enabled?' o‘chirish':' yoqish');
  const localVoice=!voice&&!call.members.some(m=>m.mode==='voice');
  const voiceStatus=call.speechBlocked?'Ovozni eshitish uchun bosing.':call.playback?
    (call.speaking?'Aytilmoqda · ':'Ovoz tayyorlanmoqda · ')+call.playback.text:'';
  const warning=!online?'Xonaga ulanmoqda…':call.error||(call.peerProblem?'Jonli ovoz uzildi. Chatdan foydalanishingiz mumkin.':'');
  function toggleCamera() {
    if(!online&&!call.camera)return;
    if(!call.camera)prepareSpeech();
    setCameraIssue('');
    call.setCamera(!call.camera);
  }
  function cameraFailed(message) {
    setCameraIssue(message);
    call.setCamera(false);
  }
  return <div className={'room-ui live-room '+(voice?'voice-room':'sign-room')} style={{'--room-font':settings.fontSize+'px'}}>
    <header className="room-header">
      <div className="room-head-title"><Mark small/><h1>{room.capacity===2?'Ikki kishilik suhbat':'Guruh suhbati'}</h1></div>
      <div className="room-head-actions">
        <button className="r-plain count-members" onClick={()=>setDialog('members')} aria-label={'Ishtirokchilar '+call.members.length+'/'+room.capacity}>
          <Users size={18}/> {call.members.length}/{room.capacity}
        </button>
        <button className="r-primary" onClick={invite}><UserRoundPlus size={18}/> Taklif qilish</button>
        <button className="r-icon" aria-label="Sozlamalar" onClick={onSettings}><Settings2 size={19}/></button>
      </div>
    </header>
    <main id="main" className="room-body">
      {voice?<VoiceStage call={call} room={room}/>:<SignStage call={call}/>}
      {!voice&&<UzbekSignCamera compact live={call.camera} voiceStatus={voiceStatus} onToggle={toggleCamera} disabled={!online}
        onSample={call.signBusy&&!call.signed?.example?undefined:call.sample}
        cameraIssue={online?cameraIssue:''} onCameraError={cameraFailed} onPhrase={(text,_voice,_queue,timing)=>call.publish('sign',text,undefined,timing)}/>}
      <div className="room-dock">
        {(call.blocked||warning)&&<div className="room-warning" role="status"><Info size={16}/>
          {online&&call.blocked?<button onClick={call.resume}>Ovozni eshitish uchun bosing</button>:<>
            <span>{warning}</span>
            {online&&call.error&&<button aria-label="Xabarni yopish" onClick={()=>call.setError('')}><X size={18}/></button>}
            {online&&!call.error&&call.peerProblem&&<button onClick={call.resume}>Qayta ulanish</button>}</>}
        </div>}
        <div className="room-buttons">
          <button type="button" className={'device-button'+(enabled?' device-on':'')} aria-pressed={enabled}
            onClick={voice?call.toggleMic:toggleCamera} disabled={call.mic==='finishing'||!online&&!enabled}><Icon size={19}/> {label}</button>
          {(voice||localVoice||call.playback||call.muted)&&<button className="output-button" aria-label={call.muted?'Ovozni yoqish':'Ovozni o‘chirish'} title={call.muted?'Ovozni yoqish':'Ovozni o‘chirish'}
            aria-pressed={call.muted} onClick={call.toggleOutput}>{call.muted?<VolumeX size={19}/>:<Volume2 size={19}/>}</button>}
          <button className="leave-button" onClick={()=>onLeave()}><PhoneOff size={18}/> Chiqish</button>
        </div>
      </div>
      <RoomChat room={room} call={call} invite={invite}/>
    </main>
    {dialog&&<Modal label={dialog==='invite'?'Taklif qilish':'Ishtirokchilar'} onClose={close}>
      {dialog==='invite'?<Invitation room={room}/>:<ParticipantList self={room.self} members={call.members}/>}
    </Modal>}
  </div>;
}
