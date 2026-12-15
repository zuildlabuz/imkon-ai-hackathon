import React,{useEffect,useRef,useState} from 'react';
import {Camera,VideoOff,LoaderCircle,RefreshCw,CheckCircle2,Hand,ShieldCheck} from 'lucide-react';
import {SIGN_LABELS,signText,createSignCollector} from './uzsl';
import {createUzslEngine} from './uzsl-runtime';
import './uzsl.css';
const LINKS=[[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
export default function UzbekSignCamera({onGesture}){
 const video=useRef(),canvas=useRef(),collector=useRef(createSignCollector());
 const [enabled,setEnabled]=useState(true),[retry,setRetry]=useState(0),[ready,setReady]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('Kamera ruxsati kutilmoqda…'),[progress,setProgress]=useState(0),[candidate,setCandidate]=useState(null),[confirmed,setConfirmed]=useState(false),[sample,setSample]=useState(SIGN_LABELS[0]);
 useEffect(()=>{
  if(!enabled)return;
  let canceled=false,stream=null,engine=null,raf=0,lastVideo=-1,busy=false,predicting=false,lastUi=0,lastTrack=0,failures=0;
  collector.current.reset();setReady(false);setError('');setCandidate(null);setProgress(0);setStatus('Kamera ruxsati kutilmoqda…');
  const draw=result=>{
   const v=video.current,surface=canvas.current;if(!v||!surface)return;
   surface.width=v.videoWidth||640;surface.height=v.videoHeight||480;const ctx=surface.getContext('2d');if(!ctx)return;
   ctx.clearRect(0,0,surface.width,surface.height);ctx.lineWidth=3;
   for(const [points,color] of [[result.leftHandLandmarks,'#52dbff'],[result.rightHandLandmarks,'#c199ff']]){
    if(!points)continue;ctx.strokeStyle=color;ctx.fillStyle='#fff';
    for(const [a,b]of LINKS){ctx.beginPath();ctx.moveTo(points[a].x*surface.width,points[a].y*surface.height);ctx.lineTo(points[b].x*surface.width,points[b].y*surface.height);ctx.stroke();}
    for(const p of points){ctx.beginPath();ctx.arc(p.x*surface.width,p.y*surface.height,3,0,Math.PI*2);ctx.fill();}
   }
  };
  const onResults=result=>{
   if(canceled||document.hidden)return;draw(result);if(predicting)return;
   const now=performance.now(),output=collector.current.push(result,now);
   if(output.size===1){setCandidate(null);setConfirmed(false);}
   if(now-lastUi>150){setProgress(output.size);if(!output.locked)setStatus(output.size?'Ishorani bajaring…':'Yuzingiz va ikki qo‘lingiz kameraga tushsin.');lastUi=now;}
   if(output.sequence){
    predicting=true;setStatus('Harakat tahlil qilinmoqda…');setCandidate(null);setConfirmed(false);
    engine.predict(output.sequence).then(value=>{
     if(canceled)return;setCandidate(value);setProgress(0);
     setStatus(value?'Natijani tekshiring va tasdiqlang. Keyingi ishora oldidan qo‘llarni tushiring.':'Ishora aniq tanilmadi. Qo‘llarni tushirib, lug‘atdagi namunaga qarab takrorlang.');
    }).catch(()=>{if(!canceled){setProgress(0);setError('Ishorani tahlil qilib bo‘lmadi. Qayta yuklang.');}}).finally(()=>{predicting=false;});
   }
  };
  const setup=async()=>{
   try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('Kamerani ishlatish uchun Chrome yoki Safari’da oching.');
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640},height:{ideal:480}},audio:false});
    if(canceled){stream.getTracks().forEach(t=>t.stop());return;}
    video.current.srcObject=stream;await video.current.play();
    setStatus('O‘zbek imo-ishora modeli yuklanmoqda…');
    engine=await createUzslEngine(onResults);
    if(canceled){await engine.close();return;}
    setReady(true);setStatus('Yuzingiz va ikki qo‘lingiz kameraga tushsin.');
    const tick=now=>{
     if(canceled)return;raf=requestAnimationFrame(tick);const v=video.current;
     if(document.hidden||busy||v.readyState<2||v.currentTime===lastVideo||now-lastTrack<65)return;
     lastVideo=v.currentTime;lastTrack=now;busy=true;
     engine.track(v).then(()=>{failures=0;}).catch(()=>{if(!canceled&&++failures>=3){cancelAnimationFrame(raf);setReady(false);setError('Kuzatuv to‘xtadi. Kamerani qayta yuklang.');}}).finally(()=>{busy=false;});
    };raf=requestAnimationFrame(tick);
   }catch(e){if(!canceled){setReady(false);setError(e.name==='NotAllowedError'?'Kameraga ruxsat berilmadi. Brauzer sozlamasidan ruxsat bering.':e.name==='NotFoundError'?'Kamera topilmadi.':e.name==='NotReadableError'?'Kamera boshqa ilovada band.':String(e.message||e).slice(0,200));setStatus('Kamera tayyor emas.');}}
  };setup();
  const resetOnVisibility=()=>{collector.current.reset();if(!canceled){setProgress(0);setCandidate(null);}};
  document.addEventListener('visibilitychange',resetOnVisibility);
  return()=>{canceled=true;cancelAnimationFrame(raf);document.removeEventListener('visibilitychange',resetOnVisibility);stream?.getTracks().forEach(t=>t.stop());if(engine)engine.close().catch(()=>{});};
 },[enabled,retry]);
 return <div className="uzsl-camera">
  <section className="camera-preview enhanced-camera">
   <video ref={video} autoPlay muted playsInline aria-label="O‘zbek imo-ishora tili kamerasi" style={{visibility:enabled?'visible':'hidden'}}/><canvas ref={canvas} aria-hidden="true"/>
   {enabled&&!ready&&!error&&<div className="vision-loading"><LoaderCircle className="spin" size={28}/><strong>O‘zbek modeli tayyorlanmoqda</strong><small>Birinchi yuklashda biroz vaqt oladi</small></div>}
   {!enabled&&<div className="camera-off"><VideoOff size={30}/><strong>Kamera o‘chirilgan</strong></div>}
   <div className="camera-bottom"><span>O‘zbek tili · 50 ishora</span><button className="round-control" onClick={()=>{setEnabled(v=>!v);setReady(false);setCandidate(null);}} aria-label={enabled?'Kamerani o‘chirish':'Kamerani yoqish'}>{enabled?<VideoOff size={18}/>:<Camera size={18}/>}</button></div>
  </section>
  {enabled&&<div className="vision-state"><p className="camera-model-status">{ready?<CheckCircle2 size={16}/>:<LoaderCircle size={16}/>}<span role="status">{status}</span></p><button className="text-button" onClick={()=>setRetry(v=>v+1)} aria-label="O‘zbek modelini qayta yuklash"><RefreshCw size={15}/> Qayta yuklash</button></div>}
  {error&&<p className="camera-error" role="alert">{error}</p>}
  {ready&&<progress className="uzsl-progress" value={progress} max={32} aria-label="Ishora kadrlarini yig‘ish"/>}
  {candidate&&<div className="uzsl-candidate"><Hand size={20}/><strong>{candidate.text}</strong><small>{Math.round(candidate.score*100)}% model ishonchi</small><button className="button dark" disabled={confirmed} onClick={()=>{setConfirmed(true);onGesture(candidate.text+'.');}}>{confirmed?'Tasdiqlandi':'Natijani tasdiqlash'}</button></div>}
  <div className="gesture-guide"><strong>O‘zbekcha ishorani bajaring</strong><p>Yuz va ikki qo‘l ko‘rinsin. Bitta ishorani 2–3 soniyada bajaring, so‘ng qo‘llarni kadrdan tushiring. Faqat quyidagi 50 ishora qo‘llanadi; natijani tekshirib tasdiqlang.</p>
   <label htmlFor="uzsl-sample">Ishora namunasi</label><select id="uzsl-sample" value={sample} onChange={e=>setSample(e.target.value)}>{SIGN_LABELS.map(label=><option key={label} value={label}>{signText(label)}</option>)}</select>
   <img key={sample} className="uzsl-example" src={'/vision/uzsl-examples/'+encodeURIComponent(sample)+'.gif'} alt={signText(sample)+' ishorasining namoyishi'} loading="lazy"/>
   <p className="uzsl-source">Model va namunalar: <a href="https://github.com/akkomron/uzslr-isolated-dynamic" target="_blank" rel="noreferrer">UzSLR · Komron</a>. <a href="https://imo-ishora.uz/" target="_blank" rel="noreferrer">Keng o‘zbekcha lug‘at</a></p>
  </div>
  <p className="uzsl-privacy"><ShieldCheck size={15}/> Kamera tasviri va nuqtalar qurilmangizda qayta ishlanadi.</p>
 </div>;
}
