import React,{useEffect,useRef,useState} from 'react';
import {Mic,Square} from 'lucide-react';
import {listenForTurns} from './live-voice.js';
import {tinyAsr} from './tinyasr.js';
import {compareWords} from './speech-alignment.js';
import {expandSpokenClock} from './uzbek-clock.js';

// References are only used by this local diagnostic. Switch sets after a
// completed run so retesting also covers unfamiliar speech.
const sets=[
  ['Assalomu alaykum, ishlar yaxshimi?', 'Nima gap, tuzukmisiz?', 'Bugun soat sakkiz yarimda bozorga boraman.'],
  ['Ertaga uchrashuv qayerda bo‘ladi?', 'Derazani yopib qo‘ya olasizmi?', 'Hozir bekatda avtobus kutib turibman.'],
  ['Ismingiz nima?', 'Telefonimni uyda qoldiribman.', 'Yomg‘ir tinishi bilan yo‘lga chiqamiz.']
];

function WordDifferences({errors}) {
  return errors.map(([a,b],i)=><div key={i} style={{color:'#943e16'}}>{a||'Qo‘shimcha so‘z'} → {b||'Tushib qoldi'}</div>);
}

export default function SpeechCheck() {
  const [rows,setRows]=useState([]),[status,setStatus]=useState('Mikrofon o‘chiq'),[active,setActive]=useState(false);
  const [round,setRound]=useState(0);
  const prompts=sets[round];
  const current=useRef();
  const stop=()=>{
    current.current?.abort();
    current.current=null;
    setActive(false);
    setStatus('Mikrofon o‘chiq');
  };
  useEffect(()=>{
    const clear=()=>{current.current?.abort();current.current=null;tinyAsr.close();};
    const hide=()=>{stop();tinyAsr.close();};
    window.addEventListener('pagehide',hide);
    return ()=>{window.removeEventListener('pagehide',hide);clear();};
  },[]);
  function start() {
    if(current.current)return;
    const next=rows.length===prompts.length ? (round+1)%sets.length : round;
    setRound(next);
    const reference=sets[next];
    let i=0;
    const controller=new AbortController();
    current.current=controller;
    setRows([]);setActive(true);setStatus('Mikrofon ochilmoqda…');
    const fail=error=>{
      if(controller.signal.aborted)return;
      stop();setStatus(error.message);
    };
    listenForTurns({
      signal:controller.signal,speakerBusy:()=>false,onStatus:setStatus,onError:fail,
      onText(text,metrics,raw=text) {
        if(controller.signal.aborted)return;
        const prompt=reference[i++];
        const errors=compareWords(prompt,raw);
        const remaining=raw===text ? errors : compareWords(prompt,text);
        setRows(list=>[...list,{prompt,raw,text,metrics,errors,remaining}]);
        if(i===reference.length)stop();
      }
    }).catch(fail);
  }
  return <main style={{maxWidth:760,margin:'4vh auto',padding:'1.5rem',lineHeight:1.55}}>
    <a href="/" className="room-link">Imkon AI · Suhbatga qaytish</a>
    <h1 style={{fontSize:'2rem',margin:'1rem 0'}}>Mikrofon sinovi</h1>
    <p>Har bir gapni bir marta o‘qing. Keyingi gap ekranda chiqquncha kuting. Yozuv qurilmada tahlil qilinadi va chatga yuborilmaydi.</p>
    <section style={{background:'#edf8f5',color:'#123f38',padding:'1.5rem',borderRadius:18,margin:'1.3rem 0'}}>
      <strong role="status">{status}</strong>
      <h2 aria-live="polite" style={{fontSize:'1.6rem',lineHeight:1.4,margin:'.8rem 0 1rem'}}>{prompts[rows.length]||'Sinov tugadi'}</h2>
      <button className="button dark" onClick={active?stop:start}>{active?<><Square size={16}/>Sinovni to‘xtatish</>:<><Mic size={18}/>{rows.length===prompts.length?'Boshqa gaplar bilan sinash':rows.length?'Qayta sinash':'Mikrofonni yoqish'}</>}</button>
    </section>
    {rows.map(({prompt,raw,text,metrics,errors,remaining})=><section key={prompt} style={{padding:'1rem 0',borderBottom:'1px solid #dae2df'}}>
      <strong>{prompt}</strong><p>TinyASR eshitgan gap — {raw}</p>
      <WordDifferences errors={errors}/>
      {raw!==text && <>
        <p>Suhbatga tayyor matn — {text}</p>
        {remaining.length>0 && <><p>Qolgan farqlar</p><WordDifferences errors={remaining}/></>}
      </>}
      {!remaining.length && <p>{errors.length?'Tuzatishdan keyin so‘zlar mos tushdi.':
        expandSpokenClock(raw)!==raw?'So‘zlar mos tushdi. Vaqt raqam bilan yozilgan.':'So‘zlar mos tushdi.'}</p>}
      {metrics?.map((m,i)=><div key={i} style={{fontSize:'1rem',marginTop:8}}>
        {m.detector && <p>{m.detector==='silero'?'Silero':'Ovoz darajasi'} · Nutq boshi {(m.startMs/1000).toFixed(2)} s · Oxiri {(m.endMs/1000).toFixed(2)} s</p>}
        <p>Yozuv {(m.durationMs/1000).toFixed(1)} s · Pauza {m.pauseMs} ms · Tanish {m.recognitionMs} ms</p>
        {m.samplePeak!=null&&<p>Eng baland signal {(100*m.samplePeak).toFixed(1)}% · Chegaraga yaqin namunalar {m.nearClipSamples}</p>}
        {m.nearClipSamples>12?<p>Ovoz juda baland bo‘lishi mumkin. Mikrofondan biroz uzoqlashing.</p>:
         m.samplePeak<.02?<p>Ovoz past. Mikrofonga yaqinroq gapirib ko‘ring.</p>:
         m.background>0 && m.peak<m.background*3?<p>Fon ovozi nutqqa yaqin. Tinchroq joyda qayta sinab ko‘ring.</p>:null}
      </div>)}
    </section>)}
  </main>;
}
