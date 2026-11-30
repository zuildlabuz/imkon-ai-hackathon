import React,{useEffect,useRef,useState} from 'react';
import {Camera,Video,VideoOff,Hand,LoaderCircle,ShieldCheck,RefreshCw,MoveHorizontal,CheckCircle2} from 'lucide-react';
import {createHandInterpreter} from './gestures';
const connections=[[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
export default function GestureCamera({onGesture}){
 const video=useRef(),canvas=useRef(),media=useRef(),frame=useRef(),alive=useRef(false),cb=useRef(onGesture),starting=useRef(false);
 const [camera,setCamera]=useState(false),[loading,setLoading]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState(''),[result,setResult]=useState(null),[hands,setHands]=useState(0),[retry,setRetry]=useState(0),[ready,setReady]=useState(false),[fps,setFps]=useState(0),[landmarksOnly,setLandmarksOnly]=useState(false);
 useEffect(()=>{cb.current=onGesture;},[onGesture]);
 const stop=()=>{cancelAnimationFrame(frame.current);media.current?.getTracks().forEach(t=>t.stop());media.current=null;setCamera(false);setReady(false);setResult(null);setHands(0);};
 const start=async()=>{if(starting.current)return;starting.current=true;setError('');setLoading(true);try{
  if(!navigator.mediaDevices?.getUserMedia)throw new Error('Bu brauzer kamerani qo‘llamaydi. Saytni Chrome yoki Safari’da alohida oynada oching.');
  const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:640},height:{ideal:480},frameRate:{ideal:24,max:30}},audio:false});
  if(!alive.current){stream.getTracks().forEach(t=>t.stop());return;}media.current=stream;setCamera(true);
 }catch(e){if(alive.current)setError(e.name==='NotAllowedError'?'Kameraga ruxsat berilmadi. Brauzer sozlamasidan ruxsat berib, qayta yoqing.':e.name==='NotFoundError'?'Qurilmada kamera topilmadi.':e.name==='NotReadableError'?'Kamera boshqa ilovada band. Uni yopib, qayta urinib ko‘ring.':e.message||'Kamerani ochib bo‘lmadi.');}
 finally{starting.current=false;if(alive.current)setLoading(false);}};
 useEffect(()=>{alive.current=true;start();return()=>{alive.current=false;cancelAnimationFrame(frame.current);media.current?.getTracks().forEach(t=>t.stop());};},[]);
 useEffect(()=>{
  if(!camera||!video.current)return;
  let canceled=false,task=null,failures=0,greetingUntil=0,engine='gesture';const abort=new AbortController(),interpret=createHandInterpreter();
  setReady(false);setResult(null);setHands(0);setError('');setStatus('Kamera tasviri tayyorlanmoqda…');
  const setup=async()=>{try{
   const v=video.current;v.srcObject=media.current;await v.play();
   if(v.readyState<2)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{v.removeEventListener('loadeddata',done);reject(new Error('Kameradan tasvir kelmadi. Qayta yoqing.'));},12000);const done=()=>{clearTimeout(timer);resolve();};v.addEventListener('loadeddata',done,{once:true});});
   if(canceled)return;setStatus('Qo‘lni tanish modeli yuklanmoqda…');
   const [{FilesetResolver,GestureRecognizer,HandLandmarker},response]=await Promise.all([import('@mediapipe/tasks-vision'),fetch('/vision/gesture_recognizer.task',{signal:abort.signal,cache:'no-cache'})]);
   if(!response.ok)throw new Error('Model fayli yuklanmadi ('+response.status+').');
   const bytes=new Uint8Array(await response.arrayBuffer());
   if(bytes.length<1000000||bytes[0]!==0x50||bytes[1]!==0x4b)throw new Error('Model fayli noto‘g‘ri. Sahifani yangilab, qayta urinib ko‘ring.');
   if(canceled)return;setStatus('Tanish dvigateli ishga tushmoqda…');
   let lastError;
   for(const attempt of landmarksOnly?[]:[{module:true,delegate:'GPU'},{module:false,delegate:'CPU'}]){
    if(canceled)return;
    try{const vision=await FilesetResolver.forVisionTasks('/vision/wasm',attempt.module);task=await GestureRecognizer.createFromOptions(vision,{baseOptions:{modelAssetBuffer:bytes,delegate:attempt.delegate},runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.45,minHandPresenceConfidence:.45,minTrackingConfidence:.45,cannedGesturesClassifierOptions:{scoreThreshold:.4}});break;}
    catch(e){lastError=e;}
   }
   if(!task){
    setStatus('Qo‘l nuqtalari modeli ishga tushmoqda…');
    const handResponse=await fetch('/vision/hand_landmarker.task',{signal:abort.signal,cache:'no-cache'});
    if(!handResponse.ok)throw lastError||new Error('Qo‘l modeli yuklanmadi.');
    const handBuffer=new Uint8Array(await handResponse.arrayBuffer());
    const vision=await FilesetResolver.forVisionTasks('/vision/wasm',false);
    task=await HandLandmarker.createFromOptions(vision,{baseOptions:{modelAssetBuffer:handBuffer,delegate:'CPU'},runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.45,minHandPresenceConfidence:.45,minTrackingConfidence:.45});engine='landmarks';
   }
   if(canceled){task.close();task=null;return;}
   setReady(true);setStatus('Tayyor. Kaftingizni kameraga ko‘rsating.');
   let lastVideoTime=-1,lastRun=-Infinity,lastUi=0,fpsStart=performance.now(),frames=0;
   const tick=now=>{
    if(canceled)return;frame.current=requestAnimationFrame(tick);
    if(document.hidden||v.readyState<2||v.currentTime===lastVideoTime||now-lastRun<75)return;
    lastVideoTime=v.currentTime;lastRun=now;
    try{
     const recognition=engine==='landmarks'?task.detectForVideo(v,now):task.recognizeForVideo(v,now);failures=0;const output=interpret(recognition,now);frames++;
     if(now-fpsStart>1000){setFps(Math.round(frames*1000/(now-fpsStart)));frames=0;fpsStart=now;}
     if(output.event){if(output.candidate?.category==='Wave')greetingUntil=now+2500;setResult(output.candidate);cb.current(output.event);}
     if(now-lastUi>180){setHands(output.handCount);if(now>greetingUntil)setResult(output.candidate);setStatus(output.handCount?(output.moving?'Salomlashish harakati kuzatilmoqda…':output.candidate?'Belgi aniqroq bo‘lishi uchun bir oz tutib turing.':'Qo‘l ko‘rindi. Barmoqlarni to‘liq ko‘rsating.'):'Qo‘l topilmadi. Kaftni yorug‘ joyda, kameradan 40–90 sm masofada tuting.');lastUi=now;}
     const surface=canvas.current;
     if(surface){if(surface.width!==v.videoWidth||surface.height!==v.videoHeight){surface.width=v.videoWidth;surface.height=v.videoHeight;}const ctx=surface.getContext('2d');if(ctx){ctx.clearRect(0,0,surface.width,surface.height);ctx.lineWidth=Math.max(2,surface.width/260);for(let i=0;i<(recognition.landmarks||[]).length;i++){ctx.strokeStyle=i===0?'#52dbff':'#c199ff';ctx.fillStyle='#ffffff';const points=recognition.landmarks[i];for(const [a,b]of connections){ctx.beginPath();ctx.moveTo(points[a].x*surface.width,points[a].y*surface.height);ctx.lineTo(points[b].x*surface.width,points[b].y*surface.height);ctx.stroke();}for(const p of points){ctx.beginPath();ctx.arc(p.x*surface.width,p.y*surface.height,3.5,0,Math.PI*2);ctx.fill();}}}}
    }catch(e){failures++;if(failures>=3){cancelAnimationFrame(frame.current);if(engine==='gesture'){setLandmarksOnly(true);return;}setReady(false);setError('Tanish to‘xtadi: '+String(e.message||e).slice(0,180));setStatus('Qayta yuklash tugmasini bosing.');}}
   };
   frame.current=requestAnimationFrame(tick);
  }catch(e){if(!canceled&&e.name!=='AbortError'){setReady(false);setError('Qo‘lni tanish ishga tushmadi: '+String(e.message||e).slice(0,220));setStatus('Internetni tekshiring yoki qayta yuklang.');}}};
  setup();return()=>{canceled=true;abort.abort();cancelAnimationFrame(frame.current);task?.close();task=null;};
 },[camera,retry,landmarksOnly]);
 return <div className="camera-wrap"><section className="camera-preview enhanced-camera">
  {camera?<><video ref={video} autoPlay muted playsInline aria-label="Kamera: qo‘l holatlarini tanish"/><canvas ref={canvas} aria-hidden="true"/>{result&&<div className={'gesture-result'+(result.category==='Wave'?' greeting-result':'')}><Hand size={17}/><span>{result.label}<small>{result.source==='motion'?'Salomlashish harakati':result.source==='landmarks'?'Qo‘l nuqtalari bo‘yicha':Math.round(result.score*100)+'% · Model ishonchi'}</small></span></div>}{!ready&&!error&&<div className="vision-loading"><LoaderCircle className="spin" size={29}/><strong>Model tayyorlanmoqda</strong><small>Birinchi yuklashda biroz vaqt oladi</small></div>}</>:<div className="camera-off"><span>{loading?<LoaderCircle className="spin" size={30}/>:<VideoOff size={31}/>}</span><strong>{loading?'Ruxsat kutilmoqda…':'Kamera o‘chirilgan'}</strong><small>Matn va ovoz funksiyalaridan foydalanishingiz mumkin.</small></div>}
  <div className="camera-bottom"><span>{camera?(hands?`${hands} ta qo‘l ko‘rindi`:'Qo‘lingizni ko‘rsating'):'Sizning kamerangiz'}</span><button className={'round-control'+(camera?' on':'')} onClick={camera?stop:start} disabled={loading} aria-label={camera?'Kamerani o‘chirish':'Kamerani yoqish'} aria-pressed={camera}>{camera?<Video size={18}/>:<Camera size={18}/>}</button></div>
 </section>
 {camera&&<div className="vision-state"><p className="camera-model-status">{ready?<CheckCircle2 size={15}/>:error?<RefreshCw size={15}/>:<LoaderCircle className="spin" size={15}/>}<span>{status}</span></p>{ready&&<small className="vision-fps">{fps} kadr/s · 2 qo‘lgacha</small>}<button className="text-button vision-retry" onClick={()=>{setLandmarksOnly(false);setRetry(n=>n+1);}} aria-label="Qo‘l modelini qayta yuklash"><RefreshCw size={14}/> Qayta yuklash</button></div>}
 {error&&<p className="camera-error" role="status">{error}</p>}
 <div className="gesture-guide"><span><MoveHorizontal size={20}/><strong>Salomlashish</strong></span><p>Ochiq kaftingizni kameraga qaratib, chap-o‘ngga 2–3 marta tebrating.</p><div><span>Ochiq kaft</span><span>Musht</span><span>Bosh barmoq</span><span>Ikki barmoq</span></div></div>
 </div>;
}
