import {speechParts} from './speech-text.js';
import {localAsr,transcriptionNotice} from './tinyasr.js';
import {speechTrace} from './speech-diagnostics.js';
import React,{useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {Eye,EyeOff,UserRound,LockKeyhole,LogIn,AlertCircle,Camera,Square,Sparkles,Star,Smile,Cloud,AudioLines,MessageCircle,Mic,MicOff,Video,VideoOff,Volume2,VolumeX,Play,Pause,Check,ChevronLeft,ChevronRight,ChevronDown,Plus,Minus,X,Menu,Settings2,ShieldCheck,Keyboard,Hand,Globe,Heart,Send,Copy,LogOut,Maximize,Headphones,Subtitles,Monitor,CheckCheck,Link2,LoaderCircle,ExternalLink,Accessibility,Download} from 'lucide-react';
import {getSession,login,logout,speak,stopSpeech,prepareSpeech,releaseSpeech,resumeSpeech,transcribe} from './backend';
import UzbekSignCamera from './UzbekSignCamera';
import SignVideo from './SignVideo';
import SignPlayback from './SignPlayback';
import {listenForTurns, recordOneTurn} from './live-voice';
import './styles.css';
import './playful.css';
import './conversation.css';
import Scene from './Scene';
import MeetingHub,{requestedRoom} from './MeetingHub';
const SpeechCheck=React.lazy(()=>import('./SpeechCheck.jsx'));
const cn=(...v)=>v.filter(Boolean).join(' ');
function Mark({small=false}){return <span className={cn('brand',small&&'small')}><span className="brand-icon"><img src="/brand/imkon-logo.webp" alt="Imkon AI logotipi" width="48" height="48"/></span><span>imkon<span className="brand-ai">ai</span><span className="brand-period">.</span></span></span>}
function Wave({active=false}){return <div className={cn('wave',active&&'active')} aria-hidden="true">{Array.from({length:29},(_,i)=><i key={i} style={{'--h':`${12+Math.sin(i*1.1)**2*32}px`,'--d':`${i*.047}s`}}/>)}</div>}
function Modal({children,onClose,label,wide=false}){
 const ref=useRef();useEffect(()=>{const previous=document.activeElement;const old=document.body.style.overflow;document.body.style.overflow='hidden';ref.current?.focus();const handler=e=>{if(e.key==='Escape')onClose();if(e.key==='Tab'){const els=[...ref.current.querySelectorAll('button,a[href],input,select,textarea,video[controls],[tabindex="0"]')].filter(el=>!el.disabled&&el.getClientRects().length);if(!els.length){e.preventDefault();return;}if(e.shiftKey&&document.activeElement===els[0]){e.preventDefault();els.at(-1).focus();}else if(!e.shiftKey&&document.activeElement===els.at(-1)){e.preventDefault();els[0].focus();}}};document.addEventListener('keydown',handler);return()=>{document.body.style.overflow=old;document.removeEventListener('keydown',handler);previous?.focus();};},[]);
 return <div className="modal-shade" onClick={e=>e.target===e.currentTarget&&onClose()}><section className={cn('modal',wide&&'wide')} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref}><button className="icon-button modal-close" onClick={onClose} aria-label="Yopish"><X size={21}/></button>{children}</section></div>;
}
const slides=[
 {label:'Davlat xizmatlarida',title:'Xizmat olishda ham\nteng imkoniyat.',text:'Xodimning gapini o‘qing. Savolingizni yozing. Javobingizni ovozda yetkazing. O‘zingizga qulay muloqot usulini tanlang.',icon:Monitor,tag:'DXM uchun dastlabki ssenariy',image:true},
 {label:'Kundalik suhbatda',title:'Oddiy suhbat.\nKatta yaqinlik.',text:'Yaqinlaringiz bilan bir xonada suhbatlashing. Matn, ovoz va video orasida o‘zingizga mos usuldan foydalaning.',icon:Heart,tag:'Kundalik hayot uchun imkoniyat',image:false},
 {label:'Birgalikda ishlashda',title:'Har bir fikr\neshitilsin.',text:'Jamoaviy suhbatda yozma javoblar va subtitrlar yonma-yon. Muloqotning markazida texnologiya emas, inson turadi.',icon:MessageCircle,tag:'Hamkorlik uchun ssenariy',image:false}
];
const phrases=['Salom! Yordam bera olasizmi?','Iltimos, sekinroq gapiring.','Kerakli hujjatlar qaysilar?','Rahmat, tushunarli.'];
function App(){
 const [user,setUser]=useState(null),[modal,setModal]=useState(null),[view,setView]=useState(()=>requestedRoom()!==null?'workspace':'landing'),[slide,setSlide]=useState(0),[nav,setNav]=useState(false),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[settings,setSettings]=useState(()=>{try{return {...{fontSize:18,contrast:false,reduceMotion:false,autoSpeak:false},...JSON.parse(localStorage.getItem('imkon-preferences')||'{}')}}catch{return {fontSize:18,contrast:false,reduceMotion:false,autoSpeak:false}}});
 const toast=text=>setNotice(text);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(''),5500);return()=>clearTimeout(timer);},[notice]);
 useEffect(()=>{document.documentElement.dataset.contrast=String(settings.contrast);document.documentElement.dataset.motion=settings.reduceMotion?'reduced':'normal';try{localStorage.setItem('imkon-preferences',JSON.stringify(settings));}catch{}},[settings]);
 useEffect(()=>{let alive=true;getSession().then(data=>{if(alive&&data?.user)setUser(data.user);}).catch(()=>{});return()=>{alive=false;};},[]);
 const openAccount=()=>{setNav(false);if(!user){setModal('login');return;}setModal(null);setView('workspace');window.scrollTo({top:0});};
 const signedIn=data=>{setUser(data.user);setModal(null);setView('workspace');setNav(false);window.scrollTo(0,0);};
 const signOut=async()=>{try{await logout();history.replaceState({},'',location.pathname);stopSpeech();setUser(null);setView('landing');setModal(null);}catch(e){toast(e.message);}};
 const expired=()=>{history.replaceState({},'',location.pathname);stopSpeech();setUser(null);setView('landing');setModal('login');toast('Sessiya tugadi. Hisobingizga qayta kiring.');};
 const joinInvite=()=>{setModal(null);history.replaceState({},'',location.pathname+'?room=');setView('workspace');setNav(false);window.scrollTo(0,0);};
 const goHome=()=>{setView('landing');history.replaceState({},'',location.pathname);window.scrollTo(0,0);};
 if(user && localAsr && speechTrace && new URLSearchParams(location.search).get('speechCheck')==='1'){
   return <React.Suspense fallback={<p>Sinov tayyorlanmoqda…</p>}><SpeechCheck/></React.Suspense>;
 }
 const current=slides[slide];
 return <>
 <a className="skip-link" href="#main">Asosiy mazmunga o‘tish</a>
 {view==='workspace'?<MeetingHub Mark={Mark} Modal={Modal} LocalConversation={Workspace} user={user} onHome={goHome} onSignOut={signOut} onExpired={expired} onSettings={()=>setModal('settings')} settings={settings} toast={toast}/>:<>
 <div className={cn('hero-shell',modal&&'behind-dialog')}>
 <header className="nav-wrap"><a href="#" aria-label="Imkon AI bosh sahifa"><Mark/></a><nav className={cn('nav-links',nav&&'open')} aria-label="Asosiy menyu"><a href="#imkoniyatlar" onClick={()=>setNav(false)}>Imkoniyatlar</a><a href="#qanday" onClick={()=>setNav(false)}>Qanday ishlaydi?</a><a href="#hayotda" onClick={()=>setNav(false)}>Hayotda</a><a href="#jamoa" onClick={()=>setNav(false)}>Jamoa</a></nav><div className="nav-actions"><button className="language" onClick={()=>toast('Hozir o‘zbekcha versiyadan foydalanmoqdasiz.')} aria-label="Til: o‘zbekcha"><Globe size={16}/> UZ</button><button className="nav-login" onClick={()=>user?openAccount():setModal('login')}>{user?'Suhbatga o‘tish':'Kirish'}<span className="login-dot"/></button><button className="mobile-menu icon-button" aria-label="Menyuni ochish" aria-expanded={nav} onClick={()=>setNav(!nav)}>{nav?<X/>:<Menu/>}</button></div></header>
 <main id="main">
 <section className="hero container">
 <div className="hero-copy"><div className="eyebrow hero-eyebrow"><span className="pill-spark"><AudioLines size={14}/></span> KATTA-KICHIKKA QULAY MULOQOT</div><h1>Bir-birimizni<br/><span>tushunaylik.</span></h1><p>Har bir insonning aytadigan gapi bor.<br/>O‘qing, yozing yoki gapiring — birga<br className="desktop-br"/> suhbatlashish yanada qiziqarli!</p><div className="hero-ctas"><button className="button lime" onClick={openAccount}>Suhbatni boshlash <MessageCircle size={19}/></button><button className="watch-button" onClick={joinInvite}><Link2 size={19}/> Kod bilan kirish</button><button className="watch-button" onClick={()=>setModal('video')}><span className="play-circle"><Play size={15} fill="currentColor"/></span> Tanishing <span className="duration">0:24</span></button></div><div className="hero-note"><ShieldCheck size={15}/><span>Shaxsiy akkaunt orqali xavfsiz kirish</span></div></div>
 <div className="hero-visual"><div className="mascot-halo"/><img className="hero-mascots" src="/assets/imkon-friends.webp" alt="Salomlashayotgan do‘stona Imkon AI qahramonlari: bola, qiz va kichik muloqot roboti"/><span className="hero-decoration star-one"><Star size={26} fill="currentColor"/></span><span className="hero-decoration star-two"><Sparkles size={25}/></span><span className="hero-decoration smile"><Smile size={29}/></span><div className="orbit-ring one"/><div className="orbit-ring two"/><Scene/><span className="floating-chip top"><span className="chip-icon"><Hand size={18}/></span> To‘siqlarsiz muloqot</span><div className="conversation-card"><div className="conv-head"><span className="tiny-brand"><img src="/brand/imkon-logo.webp" alt="" width="28" height="28"/></span><div><strong>Bir suhbat. Turli imkoniyat.</strong><span>Ovoz va matn, yonma-yon</span></div><span className="account-label"><ShieldCheck size={13}/></span></div><div className="conv-person"><div className="avatar blue">A</div><div><strong>Assalomu alaykum!</strong><span>Sizga qanday yordam bera olaman?</span></div><div className="small-wave"><i/><i/><i/><i/><i/></div></div><div className="caption-label"><Subtitles size={15}/> OVOZDAN MATNGA</div><div className="caption-box">«Menga kerakli hujjatlar haqida<br/>ma’lumot bera olasizmi?»</div><div className="conv-reply"><span>Albatta, marhamat!</span><span className="avatar green">S</span></div><div className="conv-bottom"><span><CheckCheck size={15}/> Matndan ovozga</span><button onClick={()=>{openAccount();}} aria-label="Namuna javobni tinglash"><Volume2 size={17}/></button></div></div><div className="floating-chip bottom"><span className="chip-icon light"><Check size={17}/></span><div><strong>Sizga qulay usulda.</strong><small>O‘qing. Yozing. Gapiring.</small></div></div><span className="visual-caption">TEXNOLOGIYA YAQINLASHTIRADI.</span></div>
 </section>
 <div className="hero-bottom container"><span>INSON UCHUN YARATILGAN</span><div><span><Mic size={16}/> Ovoz</span><i/><span><MessageCircle size={16}/> Matn</span><i/><span><Video size={17}/> Video</span></div><a href="#imkoniyatlar" aria-label="Imkoniyatlarga o‘tish"><ChevronDown size={19}/></a></div>
 </main></div>
 <section className="purpose-strip"><div className="container"><p>Muloqot usullarimiz turlicha.<br/><strong>Tushunilish istagimiz esa bir xil.</strong></p><span>Imkon AI — eshitishida yoki nutqida cheklovi bo‘lgan insonlar va ularning suhbatdoshlari uchun inklyuziv muloqot platformasi.</span><span className="purpose-icon"><Smile size={35}/><Heart size={14}/></span></div></section>
 <section className="features container section" id="imkoniyatlar"><div className="section-heading"><div><div className="eyebrow teal">BIR PLATFORMA. SIZGA MOS MULOQOT.</div><h2>Imkoniyatlar sizdan<br/>boshlanadi.</h2></div><p>Bir usul bilan cheklanmang.<br/>Suhbat davomida sizga qulay<br/>formatdan foydalaning.</p></div><div className="feature-grid"><article className="feature-card voice-card"><span className="feature-icon"><Mic size={22}/></span><div className="feature-art voice-art"><Wave active/><div className="transcript-mini"><span><Subtitles size={14}/> Jonli subtitr</span><p>Har bir so‘z —<br/><b>endi ko‘z o‘ngingizda.</b></p></div></div><div className="feature-content"><span>OVOZ → ISHORA</span><h3>Javobni ishorada ko‘ring.</h3><p>Suhbatdoshingizning o‘zbekcha gapi matnda chiqadi. Lug‘atdagi ishoralarni tomosha qiling yoki ularni qayta ijro eting.</p><button className="text-button" onClick={openAccount}>Sinab ko‘rish <Plus size={17}/></button></div></article><article className="feature-card text-card"><span className="feature-icon"><Keyboard size={22}/></span><div className="feature-art text-art"><div className="typing-bubble">Menga yordam kerak<span/></div><div className="speak-mini"><Volume2 size={21}/><Wave active/></div><span className="art-caption">Fikringizga ovoz bering</span></div><div className="feature-content"><span>MATN → OVOZ</span><h3>Yozing. Javobingiz eshitilsin.</h3><p>Matn yoki tayyor ibora bilan javob bering. Davronbek — Journalist ovozi fikringizni o‘zbekcha o‘qib beradi.</p><button className="text-button" onClick={openAccount}>Sinab ko‘rish <Plus size={17}/></button></div></article><article className="feature-card video-card"><span className="feature-icon"><Video size={22}/></span><div className="feature-art video-art"><div className="video-mosaic"><span><Hand size={46} strokeWidth={1.1}/></span><span><MessageCircle size={40} strokeWidth={1.1}/></span><span><AudioLines size={40} strokeWidth={1.2}/></span><span><Heart size={36} strokeWidth={1.1}/></span></div><span className="art-caption"><span className="online-dot"/> Bir xonada, birga</span></div><div className="feature-content"><span>ISHORA → OVOZ</span><h3>Ishorangizni ayting.</h3><p>Kameraga ishorani ko‘rsating. Tanilgan so‘zni tekshirib, uni suhbatdoshingizga ovozda yetkazing.</p><button className="text-button" onClick={openAccount}>Kamerani ochish <Plus size={17}/></button></div></article></div><div className="feature-footnote"><ShieldCheck size={16}/><p>Kamera ikki model yordamida alohida o‘zbekcha ishoralarni tahlil qiladi. Tanlangan so‘zlardan gap tuzib, uni o‘zbekcha tinglashingiz mumkin.</p></div></section>
 <section className="how-section" id="qanday"><div className="container how-grid"><div className="how-copy"><img className="how-guide" src="/assets/guide-boy.webp" alt="Suhbatga chorlayotgan do‘stona yordamchi qahramon" loading="lazy"/><div className="eyebrow teal">QULAYLIK — ODDIYLIKDAN</div><h2>Suhbatgacha<br/>uchta oson qadam.</h2><p>Murakkab sozlamalarsiz. O‘zingizga qulay usulni tanlang va muloqotni boshlang.</p><button className="button dark" onClick={openAccount}>Hozir sinab ko‘rish <MessageCircle size={18}/></button></div><div className="steps">{[{icon:LogIn,title:'Hisobga kiring',text:'Xona yarating yoki taklif kodi bilan kiring. Ovoz yoki imo-ishorani tanlang.'},{icon:Hand,title:'Kameraga ishorani ko‘rsating',text:'Yuz va qo‘llar ko‘rinsin. Taklif qilingan so‘zni tekshirishingiz yoki ovozda aytishingiz mumkin.'},{icon:Mic,title:'Og‘zaki javobni ishorada ko‘ring',text:'Suhbatdoshingiz gapirib bo‘lgach, javobi yozuvda ko‘rinadi va ishoralar ijrosi boshlanadi.'}].map((x,i)=><article key={x.title}><span className="step-icon"><x.icon size={24}/></span><div><h3>{x.title}</h3><p>{x.text}</p></div><span className="step-line"/></article>)}</div></div></section>
 <section className="life-section container section" id="hayotda"><div className="section-heading"><div><div className="eyebrow teal">HAQIQIY HAYOTGA YAQIN</div><h2>Kichik qulaylik.<br/>Katta mustaqillik.</h2></div><div className="carousel-controls"><button className="circle-button" aria-label="Oldingi ssenariy" onClick={()=>setSlide((slide+2)%3)}><ChevronLeft size={20}/></button><button className="circle-button" aria-label="Keyingi ssenariy" onClick={()=>setSlide((slide+1)%3)}><ChevronRight size={20}/></button></div></div><div className="scenario-tabs" role="tablist" aria-label="Hayotiy ssenariylar">{slides.map((s,i)=><button key={i} role="tab" id={`scenario-tab-${i}`} aria-controls="scenario-panel" aria-selected={slide===i} tabIndex={slide===i?0:-1} onKeyDown={e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();const next=(slide+(e.key==='ArrowRight'?1:2))%3;setSlide(next);document.getElementById(`scenario-tab-${next}`).focus();}}} className={cn(slide===i&&'selected')} onClick={()=>setSlide(i)}>{s.label}</button>)}</div><div className="scenario" role="tabpanel" id="scenario-panel" aria-labelledby={`scenario-tab-${slide}`}><div className="scenario-image">{current.image?<><img src="/assets/muloqot-editorial.webp" alt="Davlat xizmatlari markazida xodim va tashrifchining muloqotini tasvirlovchi illustrativ sahna" loading="lazy"/><span className="photo-label">AI yordamida yaratilgan illustratsiya</span></>:<div className={cn('scenario-illustration',slide===2&&'work-illustration')}><div className="illustration-orbit"/><current.icon size={92} strokeWidth={1}/><span className="illustration-bubble">{slide===1?'Salom, yaxshimisiz?':'Fikringiz biz uchun muhim.'}</span><span className="illustration-bubble second">{slide===1?'Yaxshi, rahmat!':'Birga uddalaymiz.'}</span></div>}<span className="scenario-image-tag"><current.icon size={16}/>{current.label}</span></div><div className="scenario-copy" key={slide}><span className="eyebrow teal">{current.tag}</span><h3>{current.title.split('\n').map((v,i)=><React.Fragment key={i}>{v}{i===0&&<br/>}</React.Fragment>)}</h3><p>{current.text}</p><button className="text-button" onClick={openAccount}>Muloqotni sinab ko‘rish <Plus size={18}/></button><div className="carousel-dots">{slides.map((_,i)=><button key={i} className={cn(slide===i&&'active')} aria-label={`${i+1}-ssenariy`} aria-current={slide===i?'true':undefined} onClick={()=>setSlide(i)}/>)}</div></div></div></section>
 <section className="film-section container"><button className="film-cover" onClick={()=>setModal('video')} aria-label="Imkon AI tanishtiruv videosini ko‘rish"><div className="film-grid"/><span className="film-word">Salom,<br/><span>yangi imkon!</span></span><img className="film-mascot" src="/assets/guide-boy.webp" alt="" loading="lazy"/><div className="film-ring"/><div className="film-overlay"><span className="film-play"><Play size={26} fill="currentColor"/></span><div><span>24 SONIYADA TANISHING</span><h3>Muloqotning yangi imkoniyati.</h3></div><span className="film-subtitles"><Subtitles size={18}/> Subtitrli</span></div></button></section>
 <section className="team-section container section" id="jamoa"><div className="section-heading"><div><div className="eyebrow teal">G‘OYADAN — IMKONIYATGA</div><h2>Texnologiya ortida<br/>insonlar bor.</h2></div><p>Biz — Namangan davlat texnika<br/>universitetining Zuild Team jamoasi.<br/>Maqsadimiz: muloqotdagi to‘siqlarni kamaytirish.</p></div><div className="team-grid">{[{name:'Zayniddin Mamadaliyev',role:'Loyiha va frontend',img:'zayniddin'},{name:'Hojiakbar Inomov',role:'Integratsiya va ma’lumotlar tahlili',img:'hojiakbar'},{name:'Asadbek Azimov',role:'Backend va Android',img:'asadbek'}].map(m=><article className="team-card" key={m.img}><div className="team-photo"><img loading="lazy" src={`/assets/${m.img}.webp`} alt={m.name}/><span className="team-photo-tag">ZUILD TEAM</span></div><h3>{m.name}</h3><p>{m.role}</p></article>)}</div><p className="team-note">Portretlar AI yordamida bir xil uslubga moslashtirilgan.</p></section>
 <section className="faq-section container"><div><div className="eyebrow teal">BILISH FOYDALI</div><h2>Savollaringizga<br/>ochiq javoblar.</h2></div><div className="faq-list">{[{q:'Imkon AI kimlar uchun?',a:'Eshitishida yoki nutqida cheklovi bo‘lgan insonlar va ularning suhbatdoshlari uchun. Dastlabki ssenariy Namangandagi davlat xizmatlari markazida o‘zbekcha qisqa matnni o‘qiy oladigan 18 yoshdan katta tashrifchilarga qaratilgan.'},{q:'Imo-ishorani avtomatik tarjima qiladimi?',a:'Kamera lug‘atdagi ishoralarni bittadan tahlil qiladi. Jonli rejimda qo‘shimcha tekshiruvdan o‘tgan so‘z ovozda aytiladi. Qolgan takliflarni tasdiqlashingiz yoki tahrirlashingiz mumkin. Erkin imo-ishora nutqini tanish hozircha cheklangan.'},{q:'Hisobga kirgach nimalar ishlaydi?',a:'Ishorani ovozga aylantirish, og‘zaki javobni yozuvda va ishorada ko‘rish, tayyor iboralar va videofayl tahlili mavjud. Har bir suhbat xabarini ovozda yoki ishorada qayta ijro etish mumkin.'},{q:'Shaxsiy ma’lumotlar qanday saqlanadi?',a:'Akkaunt sessiyasi server tekshiradigan maxfiy cookie orqali saqlanadi. Xabarlar sahifa xotirasida qoladi. Kamera kadrlari qo‘lni tanish uchun qurilmangizda qayta ishlanadi. '+transcriptionNotice+' Ovoz chiqarish uchun matn ElevenLabs xizmatiga yuboriladi.'}].map(x=><details key={x.q}><summary>{x.q}<Plus className="faq-plus" size={19}/><Minus className="faq-minus" size={19}/></summary><p>{x.a}</p></details>)}</div></section>
 <section className="cta-section container"><div className="cta-glow"/><img className="cta-mascots" src="/assets/imkon-friends.webp" alt="" loading="lazy"/><span className="eyebrow">HAR BIR OVOZ. HAR BIR FIKR. HAR BIR INSON.</span><h2>Gaplashish uchun<br/><span>bir sababning o‘zi yetarli.</span></h2><button className="button lime" onClick={openAccount}>Birinchi suhbatni boshlash <MessageCircle size={19}/></button><span className="cta-note">Qulay muloqot shu yerdan boshlanadi.</span></section>
 <footer className="footer container"><div><Mark/><p>Muloqotda teng imkoniyatlar.</p></div><div className="footer-links"><a href="https://github.com/zuildlabuz/imkon-ai-hackathon" target="_blank" rel="noreferrer">GitHub <ExternalLink size={13}/></a><button onClick={()=>setModal('privacy')}>Maxfiylik</button><button onClick={()=>setModal('settings')}><Accessibility size={16}/> Qulaylik sozlamalari</button></div><div className="footer-bottom"><span>© {new Date().getFullYear()} Imkon AI · Zuild Team</span><span>Namangan, O‘zbekiston <span className="uz-flag"/></span></div></footer>
 </>}
 {modal==='login'&&<Modal onClose={()=>setModal(null)} label="Hisobga kirish"><LoginForm onSuccess={signedIn} onJoin={joinInvite}/></Modal>}
 {modal==='video'&&<Modal onClose={()=>setModal(null)} label="Imkon AI tanishtiruv videosi" wide><div className="video-modal"><span className="eyebrow teal">IMKON AI BILAN TANISHING</span><h2>Bir-birimizni tushunaylik.</h2><video controls autoPlay playsInline preload="metadata" poster="/assets/video-poster.webp"><source src="/assets/imkon-intro.mp4" type="video/mp4"/><track default kind="captions" src="/assets/imkon-intro.vtt" srcLang="uz" label="O‘zbekcha"/>Brauzeringiz videoni qo‘llab-quvvatlamaydi.</video><p>Ovozsiz, matnli tanishtiruv. Amaldagi pilotning ekran yozuvi emas.</p><button className="button dark" onClick={openAccount}>O‘zim sinab ko‘raman <MessageCircle size={18}/></button></div></Modal>}
 {modal==='settings'&&<Modal onClose={()=>setModal(null)} label="Qulaylik sozlamalari"><div className="settings-content"><span className="modal-icon"><Accessibility size={28}/></span><h2>Sizga qulay bo‘lsin.</h2><p>Muloqot ko‘rinishini o‘zingizga moslang.</p><label className="setting-row"><span><strong>Suhbat matni</strong><small>{settings.fontSize}px</small></span><select value={settings.fontSize} onChange={e=>setSettings({...settings,fontSize:Number(e.target.value)})}><option value={18}>Oddiy</option><option value={22}>Katta</option><option value={26}>Juda katta</option></select></label>{[{key:'contrast',title:'Yuqori kontrast',desc:'Matn va chegaralarni yaqqolroq ko‘rsatish'},{key:'reduceMotion',title:'Kamroq animatsiya',desc:'Harakatlanuvchi bezaklarni to‘xtatish'},{key:'autoSpeak',title:'Javoblarni ovozda o‘qish',desc:'Yangi matnni Davronbek ovozida tinglash'}].map(s=><label className="setting-row" key={s.key}><span><strong>{s.title}</strong><small>{s.desc}</small></span><input type="checkbox" checked={settings[s.key]} onChange={e=>setSettings({...settings,[s.key]:e.target.checked})}/></label>)}<button className="button dark full" onClick={async()=>{setModal(null);toast('Sozlamalar shu qurilmada saqlandi.');}}>Saqlash <Check size={18}/></button></div></Modal>}
 {modal==='privacy'&&<Modal onClose={()=>setModal(null)} label="Maxfiylik ma’lumotlari"><div className="privacy-content"><ShieldCheck size={32}/><h2>Muloqotingiz — sizniki.</h2><p>Hisobga kirish serverda tekshiriladi. Sessiya HttpOnly maxfiy cookie orqali saqlanadi; API kaliti brauzerga berilmaydi.</p><p>Kamerani yoki jonli suhbatni yoqsangiz, brauzer kamera ruxsatini so‘raydi. Qo‘l holatlarini tanish qurilmangizda ishlaydi: kamera kadrlari ElevenLabs’ga yuborilmaydi.</p><p>{transcriptionNotice} Ovoz chiqarish uchun o‘qiladigan matn ElevenLabs xizmatiga yuboriladi. Ovoz yaratish API kreditini sarflaydi.</p><p>Bir qurilmali suhbat xabarlari sahifa xotirasida qoladi. Umumiy xonada oxirgi 50 ta xabar server xotirasida vaqtincha saqlanadi va xonaga kirganlarga ko‘rinadi. Ovoz rejimida mikrofon yoqilsa, ovoz boshqa ovozli qatnashchilarga ham uzatiladi. Qulaylik sozlamalari shu brauzerda saqlanadi.</p><button className="button dark full" onClick={()=>setModal(null)}>Tushunarli <Check size={18}/></button></div></Modal>}
 {modal==='pilot'&&<Modal onClose={()=>setModal(null)} label="Amaldagi pilot"><div className="privacy-content"><Video size={32}/><h2>Amaldagi pilot.</h2><p>To‘liq audio/video xona jamoaning alohida pilotida joylashgan. U yangi sahifada ochiladi.</p><p>Ushbu interfeysdagi kamera ko‘rinishi faqat o‘z qurilmangizda ishlaydi. Masofaviy videoaloqani pilotda sinashingiz mumkin.</p><a className="button dark full" href="https://imkon.terantrade.uz" target="_blank" rel="noreferrer">Pilotni ochish <ExternalLink size={18}/></a></div></Modal>}
 {view!=='workspace'&&<button className="accessibility-button" aria-label="Qulaylik sozlamalarini ochish" onClick={()=>setModal('settings')}><Accessibility size={23}/></button>}
 {notice&&<div className="toast" role="status"><span>{notice}</span><button onClick={()=>setNotice('')} aria-label="Xabarni yopish"><X size={17}/></button></div>}
 </>;
}
function LoginForm({onSuccess,onJoin}){
 const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[visible,setVisible]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const submit=async e=>{e.preventDefault();if(busy)return;setError('');setBusy(true);try{onSuccess(await login(username,password));}catch(e){setError(e.message);}finally{setBusy(false);}};
 return <div className="login-content"><Mark/><span className="modal-illustration"><img src="/assets/guide-boy.webp" alt=""/><span><ShieldCheck size={20}/></span></span><h2>Yana ko‘rishganimizdan<br/>xursandmiz!</h2><p>O‘zingizga qulay muloqot uchun<br/>hisobingizga kiring.</p><form className="login-form" onSubmit={submit}><label htmlFor="username">Login</label><div className="login-field"><UserRound size={20}/><input id="username" name="username" autoComplete="username" placeholder="Loginingizni kiriting" value={username} onChange={e=>setUsername(e.target.value)} required maxLength={80}/></div><label htmlFor="password">Parol</label><div className="login-field"><LockKeyhole size={20}/><input id="password" name="password" type={visible?'text':'password'} autoComplete="current-password" placeholder="Parolingizni kiriting" value={password} onChange={e=>setPassword(e.target.value)} required maxLength={200}/><button type="button" aria-label={visible?'Parolni yashirish':'Parolni ko‘rsatish'} onClick={()=>setVisible(!visible)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button></div>{error&&<p className="login-error" role="alert"><AlertCircle size={17}/>{error}</p>}<button className="button dark full" disabled={busy||!username||!password} type="submit">{busy?<><LoaderCircle className="spin" size={19}/>Tekshirilmoqda…</>:<>Hisobga kirish <LogIn size={20}/></>}</button></form><small><ShieldCheck size={13}/> Hisobingiz server orqali himoyalangan.</small><button type="button" className="login-invite" onClick={onJoin}>Xona kodi bilan qo‘shilish</button></div>;
}
function ConversationMessage({message, speakingId, onSigns, onVoice}) {
  const {id, text, source, time} = message;
  // Both people share the same login. Keep replies typed beside the
  // microphone on that side of the conversation too.
  const signer = source==='Imo-ishora' || source==='Tayyor ibora';
  const author = signer?'Imo-ishora qilgan suhbatdosh':source==='Matn'?'Ovozli suhbatdosh':'Gapirgan suhbatdosh';
  const Source = source==='Imo-ishora'?Hand:source==='Matn'||source==='Tayyor ibora'?MessageCircle:Mic;
  return <article className={cn('chat-message',signer?'own':'heard')} data-source={source}>
    <div className="message-bubble">
      <div className="message-author"><Source size={15} aria-hidden="true"/>{author}</div>
      <p dir="auto">{text}</p>
      <div className="message-actions">
        <time>{time}</time>
        <button aria-label="Xabarni ishorada ko‘rsatish" onClick={()=>onSigns(text)}><Hand size={17}/></button>
        <button aria-label="Xabarni ovozda o‘qish" disabled={Boolean(speakingId)} onClick={()=>onVoice(text,id)}>
          {speakingId===id?<LoaderCircle className="spin" size={17}/>:<Volume2 size={17}/>}
        </button>
      </div>
    </div>
  </article>;
}

function Workspace({user,onHome,onSignOut,onExpired,onSettings,settings,toast}){
 const [messages,setMessages]=useState([]),[input,setInput]=useState(''),[recording,setRecording]=useState(false),[transcribing,setTranscribing]=useState(false),[draft,setDraft]=useState(null),[speakingId,setSpeakingId]=useState(null),[micPending,setMicPending]=useState(false);
 const end=useRef(), mounted=useRef(true), speechBusy=useRef(false), audioPlaying=useRef(false);
 const manualMic=useRef(null), liveMic=useRef(null), stopRecording=useRef(null), capture=useRef(null);
 const [micError,setMicError]=useState(''), [voiceStatus,setVoiceStatus]=useState('');
 const [finishingMic,setFinishingMic]=useState(false);
 const [voiceError,setVoiceError]=useState('');
 const [voiceBlocked,setVoiceBlocked]=useState(false);
 const [live,setLive]=useState(false),[liveStatus,setLiveStatus]=useState(''),[cameraMode,setCameraMode]=useState('camera'),[utterance,setUtterance]=useState(null);
 const [cameraActive,setCameraActive]=useState(false);
 const [pendingSigns,setPendingSigns]=useState(0);
 const voiceQueue=useRef([]), signsQueue=useRef([]), activeSigns=useRef(null);
 function showSigns(text,queue=false) {
   const item={id:crypto.randomUUID(),text,live:queue};
   if(queue && activeSigns.current){
     signsQueue.current.push(item);setPendingSigns(signsQueue.current.length);return;
   }
   setPendingSigns(0);
   if(!queue)signsQueue.current=[];
   activeSigns.current=item.id;setUtterance(item);
 }
 function finishSigns(id) {
   if(id!==activeSigns.current)return;
   const next=signsQueue.current.shift();activeSigns.current=next?.id;
   setPendingSigns(signsQueue.current.length);
   if(next)setUtterance(next);
 }
 function stopLive() {
   stopSpeech();
   capture.current=null;
   liveMic.current?.abort();
   liveMic.current=null;
   setFinishingMic(false);
   setMicError('');
   setVoiceStatus('');setVoiceError('');
   setLive(false);setPendingSigns(0);voiceQueue.current=[];signsQueue.current=[];activeSigns.current=null;setUtterance(null);
 }
 const error=e=>{if(e.status===401)onExpired();else toast(e.message);};
 useEffect(()=>{
   mounted.current=true;
   return ()=>{
     mounted.current=false;
     releaseSpeech();
     capture.current=null;
     liveMic.current?.abort();
     manualMic.current?.abort();
   };
 },[]);
 useEffect(()=>{const list=end.current?.parentElement;if(list)list.scrollTop=list.scrollHeight;},[messages,draft]);
 const playVoice = async (text, id, queue = false, timing) => {
   if (speechBusy.current) {
     if(!queue)toast('Avvalgi xabar o‘qilmoqda.');
     else if(voiceQueue.current.length>=24) {
       timing?.({state:'OVERFLOW'});
       toast('Ovoz navbati to‘ldi. Xabar chatda saqlandi.');
     } else voiceQueue.current.push({text,id,timing});
     return;
   }
   if (text.length > 1000) { toast('Bitta ovozli matn 1000 belgidan oshmasin.'); return; }
   speechBusy.current = true;
   setSpeakingId(id);
   setVoiceError('');
   setVoiceStatus('Ovoz tayyorlanmoqda…');
   try {
     timing?.({state:'REQUESTING'});
     await speak(text,()=>{
       audioPlaying.current = true;
       if(mounted.current) setVoiceStatus(text.length<=50?'Aytilmoqda · '+text:'Ovozda aytilmoqda…');
     },undefined,setHeld=>{
       const unsubscribe=capture.current?.holdForTurn(setHeld);
       if(unsubscribe)setVoiceStatus('Suhbatdoshingiz gapini tugatishini kutyapman…');
       return unsubscribe;
     },blocked=>{
       if(mounted.current){
         setVoiceBlocked(blocked);
         if(blocked)setVoiceStatus('Ovozni eshitish uchun ruxsat bering.');
       }
     },timing);
   } catch (e) {
     if (mounted.current && e.name !== 'AbortError') {
       if (e.status===401) onExpired();
       else setVoiceError({message:e.message,text,id});
     }
   } finally {
     audioPlaying.current = false;
     speechBusy.current = false;
     if(mounted.current){
       setSpeakingId(null);
       setVoiceStatus('');
       const next=voiceQueue.current.shift();
       if(next) playVoice(next.text,next.id,true,next.timing);
     }
   }
 };
 const addMessage = (text = input, source = 'Matn', readAloud = settings.autoSpeak, queue = false, timing) => {
   const body = text.trim();
   if (!body) return;
   if (body.length > 2000) { toast('Xabar 2000 belgidan oshmasin.'); return; }
   const id = crypto.randomUUID();
   setMessages(history => [...history, {id, text:body, source, time:new Date().toLocaleTimeString('uz',{hour:'2-digit',minute:'2-digit'})}]);
   if (text === input && source === 'Matn') setInput('');
   if (readAloud) playVoice(body, id, queue,timing);
 };
 const signMessage=(text,voice,queue=false,timing)=>addMessage(text,'Imo-ishora',voice,queue,timing);
 function startLiveMicrophone() {
   capture.current=null;
   liveMic.current?.abort();
   const controller=new AbortController();
   liveMic.current=controller;
   setMicError('');
   setLiveStatus('Mikrofon ochilmoqda…');
   function failed(e) {
     if(controller.signal.aborted) return;
     capture.current=null;
     controller.abort();
     liveMic.current=null;
     setFinishingMic(false);
     if(e.status===401) { onExpired(); return; }
     setLiveStatus('Mikrofon to‘xtadi.');
     setMicError(e.message || 'Mikrofonni qayta yoqing.');
   }
   // Run directly from the button so Web Audio can use the user's activation.
   listenForTurns({
     signal:controller.signal,
     speakerBusy:()=>audioPlaying.current,
     onStatus:setLiveStatus,
     onText(text){
       for(const part of speechParts(text)){
         addMessage(part,'Ovoz',false);
         showSigns(part,true);
       }
     },
     onTranscriptionError(e){
       if(controller.signal.aborted)return;
       if(e.status===401)failed(e);
       else toast('Nutq matnga aylanmadi. '+e.message);
     },
     onError:failed
   }).then(session=>{
     if(!controller.signal.aborted)capture.current=session;
   }).catch(failed);
 }
 function startLive() {
   prepareSpeech();
   setCameraMode('camera');
   signsQueue.current=[];activeSigns.current=null;setUtterance(null);
   setLiveStatus('');
   setLive(true);
 }
 async function stopLiveMicrophone() {
   const controller=liveMic.current, session=capture.current;
   capture.current=null;
   setLiveStatus('');
   setMicError('');
   if(session) {
     setFinishingMic(true);
     await session.finish();
     if(controller!==liveMic.current || controller.signal.aborted)return;
     setFinishingMic(false);
   }
   controller?.abort();
   liveMic.current=null;
 }
 async function recordAudio() {
   if (stopRecording.current) { stopRecording.current(); return; }
   if (manualMic.current) { manualMic.current.abort(); return; }
   const controller=new AbortController();
   manualMic.current=controller;
   setMicPending(true);
   try {
     const blob=await recordOneTurn(controller.signal,stop=>{
       stopRecording.current=stop;
       setMicPending(false);
       setRecording(true);
     });
     controller.signal.throwIfAborted();
     stopRecording.current=null;
     setRecording(false);
     if (blob.size<100) { toast('Qisqa gap aytib, qayta urinib ko‘ring.'); return; }
     setTranscribing(true);
     const text=(await transcribe(blob,controller.signal)).trim();
     controller.signal.throwIfAborted();
     if (!text) { toast('Nutq topilmadi. Qayta aniqroq gapiring.'); return; }
     setDraft(text);
     showSigns(text);
   } catch(e) {
     if (!controller.signal.aborted && mounted.current) error(e);
   } finally {
     manualMic.current=null;
     stopRecording.current=null;
     if (mounted.current) {
       setRecording(false);
       setMicPending(false);
       setTranscribing(false);
     }
   }
 }
 const manualBusy = recording || micPending || transcribing;
 const lastSign = messages.findLast(m=>m.source==='Imo-ishora');
 const micState = micError ? 'Mikrofon o‘chiq' : recording ? 'Yozilmoqda' : transcribing ? 'Aniqlanmoqda' :
   micPending ? 'Kutilmoqda' : !live||!liveStatus ? 'Mikrofon o‘chiq' : liveStatus==='Javobingizni ayting.' ? 'Tinglayapman' :
   liveStatus.includes('eshitilmoqda') ? 'Ovoz bor' : liveStatus.includes('ochilmoqda') ? 'Ulanmoqda' : 'Mikrofon yoniq';
 const hasDraft = !live && draft!==null;
 const typedText = hasDraft ? draft : input;
 const [expandReply,setExpandReply]=useState(false);
 const replyPane=useRef(null);
 useEffect(()=>{
   if(!utterance||!window.matchMedia('(max-width: 800px)').matches)return;
   // Keep the sign in view when the two panes change order. Do not let
   // scroll anchoring on the composer hide the beginning of a short reply.
   const frame=requestAnimationFrame(()=>{
     const pane=replyPane.current;
     if(!pane)return;
     const rect=pane.getBoundingClientRect();
     if(rect.top<0 || rect.top+Math.min(rect.height,420)>window.innerHeight)
       pane.scrollIntoView({block:'start',behavior:'instant'});
   });
   return ()=>cancelAnimationFrame(frame);
 },[utterance]);
 function sendReply() {
   if (!typedText.trim()) return;
   showSigns(typedText.trim());
   addMessage(typedText,hasDraft?'Mikrofon':'Matn',false);
   if (hasDraft) setDraft(null);
 }
 return <div className={cn('workspace meeting',live&&'meeting-live')} style={{'--message-size':settings.fontSize+'px'}}>
   <header className="workspace-header">
     <button className="plain" onClick={onHome} aria-label="Bosh sahifaga qaytish"><Mark/></button>
     <div>
       <button className="room-link" onClick={onSettings} aria-label="Sozlamalar"><Settings2 size={19}/><span>Sozlamalar</span></button>
       <button className="room-link sign-out" onClick={onSignOut} aria-label="Hisobdan chiqish"><span>{user.name}</span><LogOut size={18}/></button>
     </div>
   </header>
   <main id="main" className="meeting-main">
     <section className="meeting-head" aria-label="Ikki tomonlama jonli suhbat">
       <div>
         <h1>{live?'Suhbat davom etmoqda':'Jonli suhbat'}</h1>
         <p>{live?'So‘zni tekshiring yoki avtomatik ovozni yoqing. Ovozli javob uchun mikrofonni yoqing.':'Ishora qilish uchun faqat kameraga ruxsat bering.'}</p>
       </div>
       <button className="meeting-start" disabled={manualBusy} aria-pressed={live}
         aria-label={live?'Suhbatni to‘xtatish':'Jonli suhbatni boshlash'} onClick={live?stopLive:startLive}>
         {live?<Square size={16} fill="currentColor"/>:<Play size={18} fill="currentColor"/>}
         {live?'Suhbatni to‘xtatish':'Suhbatni boshlash'}
       </button>
     </section>
     {voiceBlocked&&<div className="voice-error" role="alert">
       <Volume2 size={19}/><span>Brauzer ovozni to‘xtatdi.</span>
       <button className="room-link" onClick={resumeSpeech}>Ovozni eshitish uchun bosing</button>
       <button className="room-link" onClick={stopSpeech}>Bekor qilish</button>
     </div>}
     {voiceError&&<div className="voice-error" role="alert"><VolumeX size={19}/><span>{voiceError.message}</span>
       <button className="room-link" disabled={!!speakingId} onClick={()=>playVoice(voiceError.text,voiceError.id)}>Qayta aytish</button>
       <button className="room-link" onClick={()=>setVoiceError('')} aria-label="Ovoz xatosini yopish"><X size={19}/></button>
     </div>}
     <div className={cn('meeting-pair',utterance&&'has-sign-reply')}>
       <section className="meeting-panel workspace-sidebar">
         {cameraMode==='camera'?
           <UzbekSignCamera speaking={Boolean(speakingId)} live={live} autoVoice onPhrase={signMessage}
             onCameraActiveChange={setCameraActive}
             voiceStatus={voiceStatus} lastSign={live && !speakingId ? null : lastSign} replay={()=>playVoice(lastSign.text,lastSign.id)}
             onSample={text=>showSigns(text,live)} onFile={()=>setCameraMode('file')}/>:
           <><button className="room-link return-camera" onClick={()=>setCameraMode('camera')}><ChevronLeft size={18}/> Kameraga qaytish</button>
             <SignVideo speaking={Boolean(speakingId)} onPhrase={signMessage}/></>}
       </section>
       <section ref={replyPane} className="meeting-panel workspace-reply live-conversation" aria-labelledby="reply-title">
         <header className="turn-heading">
           <div><span className="turn-icon"><Mic size={22}/></span><h2 id="reply-title">Ovozdan ishoraga</h2></div>
           <span className={cn('device-state',(live&&liveStatus&&!micError||recording)&&'is-on')}>{micState}</span>
         </header>
         <div className="reply-stage">
           <SignPlayback cameraActive={live || cameraActive} utterance={utterance} onFinish={finishSigns}
             queued={pendingSigns} onRest={id=>setUtterance(item=>item?.id===id?null:item)}/>
         </div>
         <div className="turn-status">
           {micError?<div role="alert">{micError} <button className="room-link" onClick={startLiveMicrophone}>Mikrofonni qayta yoqish</button></div>:
             <p role="status" className="mic-status">
               {live?<><AudioLines size={20}/>{finishingMic?'Oxirgi gap matnga aylantirilmoqda…':liveStatus||'Ovozli javob uchun mikrofonni yoqing.'}</>:recording?'Gapiring. Tugatgach, yozuvni to‘xtating.':micPending?'Mikrofonga ruxsat bering.':transcribing?'Gap ishoraga aylantirilmoqda…':utterance?'Matnni o‘zgartirib, yana ko‘rishingiz mumkin.':'O‘zbekcha gapiring yoki matn kiriting.'}
             </p>}
           {live&&!micError&&<button className="room-link mic-action" aria-pressed={!!liveStatus} disabled={finishingMic}
             onClick={liveStatus?stopLiveMicrophone:startLiveMicrophone}><Mic size={17}/>
             {liveStatus?'Mikrofonni o‘chirish':'Mikrofonni yoqish'}
           </button>}
           {!live&&<button className={cn('room-link mic-action',manualBusy&&'is-recording')} onClick={recordAudio} aria-pressed={recording}>
             {manualBusy?<Square size={14} fill="currentColor"/>:<Mic size={17}/>}
             {micPending||transcribing?'Bekor qilish':recording?'Yozuvni to‘xtatish':'Mikrofonni yoqish'}
           </button>}
         </div>
         {live&&<button className="room-link expand-tools" aria-controls="reply-tools" aria-expanded={expandReply}
           onClick={()=>setExpandReply(v=>!v)}><Keyboard size={17}/> Matn kiritish <ChevronDown size={15}/></button>}
         <div id="reply-tools" className={cn('turn-tools',(expandReply||hasDraft)&&'is-expanded')}>
           {hasDraft&&<div className="draft-caption"><span>Aniqlangan gapni tekshiring</span><button className="room-link" onClick={()=>setDraft(null)}>Bekor qilish</button></div>}
           <form className="turn-form" onSubmit={e=>{e.preventDefault();sendReply();}}>
             <textarea id="message-input" value={typedText} rows={1} maxLength={2000}
               aria-label={hasDraft?'Aniqlangan nutqni tahrirlash':'Ishorada ko‘rish uchun matn'}
               placeholder="Masalan, rahmat" onChange={e=>(hasDraft?setDraft:setInput)(e.target.value)}
               onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();sendReply();}}}/>
             <button className="turn-send" disabled={!typedText.trim()}><Hand size={18}/> Ishorada ko‘rsatish</button>
           </form>
           <div className="turn-extras">
             <button className="room-link" onClick={()=>showSigns('Rahmat',live)}><Play size={15}/> «Rahmat» ishorasini ko‘rish</button>
             <button className="room-link" aria-label="Xabarni yuborish" disabled={!typedText.trim()} onClick={()=>{
               if(hasDraft){addMessage(draft,'Mikrofon',false);setDraft(null);}else addMessage();
             }}><Send size={15}/> Faqat matn</button>
           </div>
         </div>
       </section>
     </div>
     <section className="meeting-history">
       <details onToggle={e=>{if(e.currentTarget.open&&end.current)end.current.parentElement.scrollTop=end.current.parentElement.scrollHeight;}}>
         <summary><MessageCircle size={20}/> Suhbat tarixi {messages.length>0&&<span>{messages.length}</span>}<ChevronDown size={17}/></summary>
         <div className="messages" role="log" aria-label="Suhbat xabarlari">
           {!messages.length&&<p>Aytilgan gaplar va yuborilgan matnlar shu yerda ko‘rinadi.</p>}
           {messages.map(message=><ConversationMessage key={message.id} message={message}
             speakingId={speakingId} onSigns={showSigns} onVoice={playVoice}/>)}
           <div ref={end}/>
         </div>
       </details>
       <details>
         <summary><AudioLines size={20}/> Tayyor iboralar<ChevronDown size={17}/></summary>
         <div className="preset-list">{phrases.map(p=><button className="room-link" key={p} disabled={!!speakingId} onClick={()=>addMessage(p,'Tayyor ibora',true)}>{p}<Volume2 size={17}/></button>)}</div>
       </details>
     </section>
     <footer className="meeting-note">
       <p><ShieldCheck size={17}/> Kamera tasviri qurilmada qoladi. {transcriptionNotice} Ovoz chiqarish uchun matn ElevenLabs xizmatiga yuboriladi.</p>
       <p>So‘zni tekshirib ayting yoki gapga qo‘shing. Avtomatik ovoz yoqilganda tekshiruvdan o‘tgan so‘z darhol aytiladi.</p>
       <p><span className="voice-badge">Davronbek · Eleven v4 · O‘zbekcha</span>
         <a href="https://imkon.terantrade.uz" target="_blank" rel="noreferrer">Masofaviy videoaloqa <ExternalLink size={14}/></a>
       </p>
     </footer>
   </main>
 </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
