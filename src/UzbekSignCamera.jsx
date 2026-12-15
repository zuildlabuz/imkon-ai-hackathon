import React, {useEffect, useRef, useState} from 'react';
import {BookOpen, Camera, ChevronDown, Hand, LoaderCircle, Plus, RefreshCw, Send, Video, VideoOff, Volume2} from 'lucide-react';
import {createSignCollector, MAX_DURATION_MS, trackedHand} from './uzsl';
import {createSignTurn} from './sign-turn.js';
import {cameraDebug,cameraInspector,cameraMeter,traceCamera} from './camera-diagnostics.js';
import {watchFrames} from './camera-frames.js';
import {createUzslEngine} from './uzsl-runtime';
import {confirmForConversation} from './sign-playback';
import {withDeadline} from './with-deadline.js';
import SignGuide from './SignGuide.jsx';
import './uzsl.css';

const links = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
const hints = {
  ready:'Bitta ishorani ko‘rsating. Tugatgach, qo‘llaringizni pastga tushiring.',
  face:'Yuzingiz ko‘rinmayapti. Kameraga qarang va yaqinroq keling.',
  dark:'Tasvir qorong‘i. Yuz va qo‘llaringizga old tomondan yorug‘lik tushsin.',
  focus:'Barmoqlar aniq ko‘rinmayapti. Linzani arting va sekinroq ishora qiling.',
  slow:'Kamera tahlili kechikyapti. Boshqa kamera oynalarini yoping.',
  far:'Kameraga yaqinroq keling. Yuzingiz va ikkala qo‘lingiz ko‘rinsin.',
  hands:'Qo‘l ko‘rinmayapti. Qo‘lingizni ko‘krak balandligiga ko‘taring.',
  capturing:'Harakat ko‘rinyapti. Tugatgach, bir zum to‘xtang.',
  release:'Keyingi ishora uchun qo‘llaringizni qisqa vaqt kadrdan tushiring.',
  rest:'Keyingi ishorani boshlashingiz mumkin.',
  analyzing:'Ishora tahlil qilinmoqda…',
  review:'So‘z to‘g‘ri bo‘lsa, ovozda ayting yoki gapga qo‘shing.',
  sent:'Keyingi ishorani ko‘rsating.',
  unknown:'Ishora aniq tanilmadi. Namunani ko‘rib, qayta ko‘rsating.',
  short:'Harakat juda qisqa bo‘ldi. Ishorani boshidan qayta ko‘rsating.',
  still:'Qo‘l harakati ko‘rinmadi. Lug‘atdan namunani ko‘rib, yana urinib ko‘ring.'
};

function drawHands(canvas, video, result) {
  if (!canvas || !video) return;
  const w=video.videoWidth||640, h=video.videoHeight||480;
  const scale=Math.min(1,640/Math.max(w,h));
  const width=Math.round(w*scale),height=Math.round(h*scale);
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = Math.max(3, width/220);
  for (const [points, color] of [[result.leftHandLandmarks, '#52dbff'], [result.rightHandLandmarks, '#c199ff']]) {
    if (!trackedHand(points)) continue;
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (const [a, b] of links) {
      ctx.moveTo(points[a].x * width, points[a].y * height);
      ctx.lineTo(points[b].x * width, points[b].y * height);
    }
    ctx.stroke();
  }
}

export default function UzbekSignCamera({onPhrase, speaking = false, live = false, autoVoice = false, onFile, onSample, lastSign, voiceStatus, replay, compact=false, onToggle, disabled=false, cameraIssue='', onCameraError, onCameraActiveChange}) {
  const inspector=useRef(null);
  const diagnostics=cameraDebug && <details className="camera-inspector">
    <summary>Kamera diagnostikasi</summary>
    <pre ref={inspector}/>
  </details>;
  const video = useRef(null), canvas = useRef(null), review = useRef(null), capture = useRef(null);
  const [manualCamera, setManualCamera] = useState(false), [retry, setRetry] = useState(0);
  const [paused,setPaused] = useState(false), [expand,setExpand] = useState(false);
  const enabled = live ? !paused : manualCamera;
  useEffect(()=>{setPaused(false);setManualCamera(false);},[live]);
  const [ready, setReady] = useState(false), [error, setError] = useState('');
  const [status, setStatus] = useState('Kamera ruxsati kutilmoqda…'), [progress, setProgress] = useState(0);
  useEffect(()=>{
    if (!enabled || error || !onCameraActiveChange) return;
    onCameraActiveChange(true);
    return ()=>onCameraActiveChange(false);
  },[enabled,error,onCameraActiveChange]);
  const [candidate, setCandidate] = useState(null), [phrase, setPhrase] = useState(''), [editError, setEditError] = useState('');
  const [partial,setPartial]=useState('');
  const [showGuide, setShowGuide] = useState(false);
  const guiding = useRef(false);
  function toggleGuide(open) {
    if (compact) {
      guiding.current=open;
      capture.current?.clearForGuide();
      setProgress(0);
    }
    setShowGuide(open);
  }
  // An incoming turn takes precedence over a local example.
  useEffect(()=>{
    if (compact && showGuide && (!onSample || !enabled || error)) toggleGuide(false);
    if (!compact && guiding.current) {guiding.current=false;setShowGuide(false);}
  },[compact,showGuide,onSample,enabled,error]);

  const conversation = useRef(null);
  const auto = live || (autoVoice && manualCamera);
  // While composing, every new sign needs approval before it joins the draft.
  const autoSpeak = auto && !disabled && !phrase.trim();
  const epoch = (conversation.current?.epoch || 0) + (conversation.current?.autoSpeak !== autoSpeak ? 1 : 0);
  conversation.current = {live:auto, autoSpeak, onPhrase, epoch};
  useEffect(()=>{
    if (!candidate || !autoSpeak || !enabled) return;
    const timer=setTimeout(()=>{
      if (review.current===candidate) {
        review.current=null;setCandidate(null);setStatus(hint('ready'));
      }
    },4000);
    return ()=>clearTimeout(timer);
  },[candidate,autoSpeak,enabled]);
  function hint(phase) {
    if(conversation.current.autoSpeak) {
      if (phase==='capture' || phase==='capturing') return 'Ishorani kuzatyapman…';
      if (phase==='ready'||phase==='rest') return 'Ishora qiling. Gap tugaganda bir zum to‘xtang.';
      if (phase==='review') return 'Aniq tanilmadi. Qayta ko‘rsating yoki davom eting.';
    }
    if (compact && phase==='unknown') return 'Ishora tanilmadi. Qayta ko‘rsating.';
    if (compact && phase==='still') {
      return 'Ishora tanilmadi. Yuz va qo‘llaringizni kadrga olib, bitta ishorani qaytaring.';
    }
    if (conversation.current.live && phase==='release') {
      return 'Keyingi ishora uchun qo‘lingizni yarim soniya tinch tuting yoki pastga tushiring.';
    }
    if (conversation.current.live && phase==='ready') {
      return 'Bitta ishora qiling, so‘ng qo‘lingizni yarim soniya tinch tuting.';
    }
    return hints[phase];
  }
  useEffect(() => {
    setReady(false); setError(''); setCandidate(review.current); setProgress(0);
    if (!enabled) return;
    setStatus('Kamera ruxsati kutilmoqda…');
    const diagnose=cameraInspector(inspector.current);
    const collector = createSignCollector({continuous:auto,diagnose}), checks = new AbortController();
    const meter=cameraMeter();
    let frames,frameCount,captureMs,queueMs;
    const turn=createSignTurn(setPartial,text=>{
      if(!conversation.current.autoSpeak || canceled || document.hidden || guiding.current)return;
      feedbackUntil=performance.now()+900;
      setStatus(hints.sent);
      diagnose?.('automatic');
      traceCamera('automatic',{words:text.split(' ').length});
      conversation.current.onPhrase(text,true,true);
    });
    capture.current = {
      reset(){turn.reset();frames?.clear();collector.reset();},
      clearForGuide(){
        engine?.reset?.();turn.reset();frames?.clear();collector.reset();generation++;resultTimes=[];noHandsSince=null;
        lastResult=performance.now();frameTime=-Infinity;
      }
    };
    const preview = video.current, overlay = canvas.current;
    let canceled = false, generation = 0, stream, engine, tracking, predicting;
    let frameTime = -Infinity, lastUi = -Infinity, failures = 0, feedbackUntil = 0, analyzing = false;
    let lastResult = 0, trackingGeneration = 0, lastPhase, reduceInput = false;
    let resultTimes = [], noHandsSince = null, slow = false;
    let jobStart=0,overloaded=false;
    function release() {
      turn.reset();frames?.clear(); capture.current=null;
      frames?.stop();
      checks.abort();
      if (stream && preview.srcObject === stream) {
        preview.srcObject = null;
        overlay?.getContext('2d')?.clearRect(0,0,overlay.width,overlay.height);
      }
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
      const active = engine;
      engine = null;
      if (active) Promise.allSettled([tracking, predicting]).then(() => active.close()).catch(() => {});
    }
    function fail(message) {
      if (canceled) return;
      canceled = true;
      diagnose?.('camera',{status:'failed'});
      release(); setError(message); setReady(false); setProgress(0); setStatus('Kamera to‘xtadi.');
      onCameraError?.(message);
    }
    let queuedClip;
    function classify({clip,lag,issue,version,liveEpoch,started}) {
      if(canceled || version!==generation)return;
      if(review.current){review.current=null;setCandidate(null);}
      analyzing=true;setStatus(hints.analyzing);setProgress(0);
      const canSpeak=()=>lag<1200 && performance.now()-started<2200 && !guiding.current && !canceled &&
        !document.hidden && version===generation && conversation.current.autoSpeak && conversation.current.epoch===liveEpoch;
      diagnose?.('checking',false);
      predicting=engine.predict(clip.sequence,clip.body).then(async value=>{
        if(canceled)return;
        let rejection='confirmation-failed';
        if(value?.score>=.95 && !value.reviewOnly && canSpeak()) {
          diagnose?.('checking',true);
          const ok=await confirmForConversation(engine.predict,value,clip,checks.signal,
            diagnose ? reason=>{rejection=reason;} : undefined).catch(()=>false);
          if(canceled)return;
          if(ok && canSpeak()) {
            diagnose?.('decision',{accepted:true,label:value.label,ms:Math.round(performance.now()-started)});
            traceCamera('verified',{ms:Math.round(performance.now()-started),duration:Math.round(clip.elapsed)});
            turn.verified(value.text,clip,liveEpoch);
            return;
          }
        }
        // Don't join verified signs across an unintelligible gap. A missed
        // negation or other modifier could change the sense of the sentence.
        turn.reset();
        diagnose?.('decision',{accepted:false,ms:Math.round(performance.now()-started),
          reason:!value?'no-candidate':value.reviewOnly?'review-only':!(value.score>=.95)?'low-confidence':
            lag>=1200?'stale-frame':performance.now()-started>=2200?'stale-prediction':
            !canSpeak()?'inactive':rejection});
        traceCamera(value?'review':'unknown',{duration:Math.round(clip.elapsed),score:value?.score?.toFixed(2),
          agreed:!!value?.agreed,reference:!!value?.reference,reviewOnly:!!value?.reviewOnly,eligible:canSpeak()});
        if(queuedClip)return;
        review.current=value;
        setCandidate(value);
        feedbackUntil=value?0:performance.now()+1600;
        setStatus(value?hint('review'):hint(issue||'unknown'));
      }).catch(()=>{
        fail('Model ishorani tahlil qila olmadi. Kamerani qayta yuklang.');
      }).finally(()=>{
        analyzing=false;
        const next=queuedClip;
        queuedClip=null;
        if(next)classify(next);
      });
    }
    function receive(result) {
      if (canceled || document.hidden || !engine || trackingGeneration!==generation) return;
      lastResult = performance.now();
      const workMs=lastResult-jobStart;
      if (workMs>210) overloaded=true;
      else if(workMs<165) overloaded=false;
      if (workMs>340) reduceInput=true;
      resultTimes.push(lastResult);
      if (resultTimes.length>8) resultTimes.shift();
      // Ignore initialization and isolated slow frames. Avoid oscillating
      // between sizes when the smaller input just meets the target rate.
      if (resultTimes.length>=5) {
        const windowMs=lastResult-resultTimes.at(-5);
        if (windowMs>1000) slow=true;
        if (windowMs>660) reduceInput=true;
        else if (windowMs<430 && !overloaded) reduceInput=false;
      }
      const tooSlow = resultTimes.length===8 && lastResult-resultTimes[0]>MAX_DURATION_MS;
      const lag=preview.currentTime*1000-frameTime;
      // Don't draw stale landmarks over a live hand or voice a delayed guess.
      drawHands(overlay, preview, lag>550?{}:result);
      // A tentative word must not freeze a live conversation. Leave it
      // available until a complete new gesture supersedes it. Manual
      // practice and edits to a draft still wait for explicit confirmation.
      const waiting = guiding.current || ((analyzing || !!review.current) && !conversation.current.autoSpeak);
      const started=diagnose && performance.now();
      const clip = collector.push(result, frameTime, waiting, conversation.current.live);
      meter(result, clip.phase, lag, slow);
      diagnose?.('frame',{result,phase:clip.phase,time:frameTime,lag,workMs,overloaded,
        captureMs,queueMs,bufferMs:performance.now()-started,totalFrames:frameCount,
        width:preview.videoWidth,height:preview.videoHeight});
      if (result.leftHandLandmarks?.length===21 || result.rightHandLandmarks?.length===21) noHandsSince=null;
      else noHandsSince??=lastResult;
      if (waiting || clip.ignored) return;
      if (clip.sequence) {
        const job={clip,lag,issue:result.cameraIssue,version:generation,liveEpoch:conversation.current.epoch,started:lastResult};
        if(analyzing) {
          if(queuedClip) {
            generation++;queuedClip=null;turn.reset();collector.reset();
            setStatus('Tahlil kechikdi. Gapni qayta ko‘rsating.');
          } else queuedClip=job;
        } else classify(job);
      } else {
        if(analyzing)return;
        if(lag<1200)turn.observe(clip.phase,frameTime,conversation.current.epoch);
        else turn.reset();
        if (clip.phase === 'short' || clip.phase === 'still') {
          traceCamera(clip.phase);
          feedbackUntil = lastResult+2600;
          setStatus(tooSlow && clip.phase==='short'
            ? 'Kamera yetarli kadr olmadi. Ishorani sekinroq takrorlang.'
            : hint(result.cameraIssue || clip.phase));
          setProgress(0);
        }
        if (clip.phase === 'capturing') feedbackUntil = 0;
        if (lastResult >= feedbackUntil && (frameTime-lastUi >= 120 || clip.phase !== lastPhase)) {
          const missing = clip.phase==='ready' && noHandsSince!==null && lastResult-noHandsSince>1800;
          const framing = clip.phase==='face' || missing ? result.cameraIssue : null;
          setStatus(tooSlow && clip.phase==='capturing'
            ? 'Kamera sekinlashdi. Harakatni sekinroq ko‘rsating.'
            : hint(framing || (missing ? 'hands' : clip.phase)));
          setProgress(clip.elapsed);
          lastUi = frameTime; lastPhase = clip.phase;
        }
      }
    }
    function tick(input) {
      frameTime=input.time;
      frameCount=input.count;
      jobStart=performance.now();
      queueMs=jobStart-input.observedAt;
      captureMs=Number.isFinite(input.captureTime) && input.captureTime<=input.observedAt
        ? input.observedAt-input.captureTime : null;
      trackingGeneration = generation;
      tracking = withDeadline(() => engine.track(input.frame,reduceInput,slow,frameTime), checks.signal, 10000, 'Kamera tahlili kechikdi.')
        .then(() => { failures = 0; })
        .catch(() => {
          if (++failures >= 3) fail('Kuzatuv uzildi. Kamerani qayta yuklang.');
        })
        .finally(() => { tracking = null; });
      return tracking;
    }
    async function setup() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Kamera uchun localhost yoki HTTPS orqali oching.');
        stream = await withDeadline(async active => {
          const acquired = await navigator.mediaDevices.getUserMedia({
            video:{facingMode:'user',width:{ideal:640},height:{ideal:480},frameRate:{ideal:30}},audio:false
          });
          // A permission prompt can still resolve after timeout, retry or unmount.
          if (active.aborted) {
            acquired.getTracks().forEach(track => track.stop());
            active.throwIfAborted();
          }
          return acquired;
        }, checks.signal, 20000, 'Kameraga ruxsat olinmadi. Brauzer ruxsatini tekshiring va qayta urining.');
        if (canceled) { release(); return; }
        const track=stream.getVideoTracks?.()[0];
        track?.addEventListener('ended',()=>fail('Kamera uzildi. Qurilmani tekshirib, qayta yuklang.'),{once:true,signal:checks.signal});
        // Some phone cameras default to fixed or single-shot close focus.
        const modes=track?.getCapabilities?.();
        const automatic=['focusMode','exposureMode'].filter(key=>modes?.[key]?.includes('continuous'));
        if (automatic.length && track.applyConstraints) {
          track.applyConstraints({...track.getConstraints?.(),advanced:[Object.fromEntries(automatic.map(k=>[k,'continuous']))]}).catch(()=>{});
        }
        preview.srcObject = stream;
        diagnose?.('camera',{status:'starting'});
        setStatus('Kamera tasviri ochilmoqda…');
        // Load the local model while the first video frame is being decoded.
        await Promise.all([
          withDeadline(() => preview.play(), checks.signal, 10000, 'Kamera tasviri ochilmadi. Qayta urinib ko‘ring.').then(()=>{
            if (!canceled) setStatus('O‘zbek imo-ishora modeli yuklanmoqda…');
          }),
          createUzslEngine(receive, checks.signal, true,diagnose).then(active=>{
            if (canceled) return active.close();
            engine=active;
          })
        ]);
        if (canceled) { release(); return; }
        lastResult = performance.now();
        diagnose?.('camera',{status:'ready',width:preview.videoWidth,height:preview.videoHeight});
        diagnose?.('models',{status:'ready',provider:'wasm',threads:1});
        traceCamera('ready',{width:preview.videoWidth,height:preview.videoHeight});
        setReady(true); setStatus(hint('ready'));
        frames=watchFrames(preview,tick,()=>!canceled && !document.hidden && !guiding.current,
          ()=>fail('Kamera tasviri yangilanmayapti. Kamerani qayta yuklang.'));
      } catch (cause) {
        const messages = {
          NotAllowedError:'Kameraga ruxsat berilmadi. Brauzer sozlamasidan ruxsat bering.',
          NotFoundError:'Kamera topilmadi. Kamerani ulang va qayta urining.',
          NotReadableError:'Kamerani ochib bo‘lmadi. Kameradan foydalanayotgan boshqa ilovalarni yoping.'
        };
        fail(messages[cause.name] || cause.message || 'Kamerani ochib bo‘lmadi.');
      }
    }
    function visibilityChanged() {
      if (canceled) return;
      engine?.reset?.(); turn.reset(); queuedClip=null; frames?.clear(); generation++; resultTimes=[]; noHandsSince=null; collector.reset(); feedbackUntil = 0;
      lastResult = performance.now(); frameTime = -Infinity;
      setProgress(0);
      if (engine && !analyzing) setStatus(hint('ready'));
    }
    setup();
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      canceled = true; release();
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [enabled, retry, compact, auto]);

  function finishReview() {
    review.current = null; setCandidate(null); setEditError(''); setStatus(hint('release'));
  }
  function retryReview() {
    // An explicit retry starts a fresh gesture even if the previous capture
    // hit its time limit with both hands still visible.
    capture.current?.reset();
    finishReview();
    setStatus(hint('ready'));
  }
  function acceptWord(asSpeech) {
    if (!candidate || review.current !== candidate || disabled) return;
    if (conversation.current.autoSpeak) capture.current?.reset();
    if (asSpeech) onPhrase(candidate.text, true, true);
    else {
      const next = [phrase.trimEnd(), candidate.text].filter(Boolean).join(' ');
      if (next.length > 1000) { setEditError('Bu so‘z sig‘madi. Avval gapni yuboring yoki qisqartiring.'); return; }
      setPhrase(next);
    }
    finishReview();
  }
  function sendPhrase(asSpeech) {
    const text = phrase.trim();
    if (!text || disabled) return;
    onPhrase(text, asSpeech, asSpeech); setPhrase(''); setEditError('');
  }

  const problem=enabled?error:cameraIssue;
  const idle = !enabled || [hint('ready'),hint('release'),hints.rest,hints.sent].includes(status);
  const cameraStatus = partial ? partial+' …' : idle && voiceStatus ? voiceStatus : enabled ? status : 'Tanilgan ishora ovozda aytiladi.';
  if(compact)return <section className="self-camera" aria-label="Sizning kamerangiz">
    {enabled&&diagnostics}
    <div className="self-feed">
      <video ref={video} muted autoPlay playsInline hidden={!enabled||!!error} aria-label="O‘z kamera tasviringiz"/>
      <canvas ref={canvas} aria-hidden="true" hidden={!enabled||!!error}/>
      <span className="self-name">Siz</span>
      {enabled&&!ready&&!error&&<LoaderCircle className="spin" size={28}/>}
      {(!enabled||problem)&&<button type="button" className="self-start" disabled={disabled}
        onClick={()=>enabled&&error?setRetry(v=>v+1):onToggle()}>
        {problem?<RefreshCw size={21}/>:<Camera size={22}/>} {problem?'Qayta urinish':'Kamerani yoqish'}
      </button>}
      {ready&&<progress max={MAX_DURATION_MS} value={progress} aria-label="Ishora vaqti"/>}
    </div>
    {(enabled||problem||candidate||voiceStatus)&&<div className="self-feedback">
      {candidate&&<div className="self-confirm" role="group" aria-label="Tanilgan so‘zni tasdiqlang">
        <b role="status">{candidate.text}?</b>
        <button className="self-accept" disabled={disabled} onClick={()=>acceptWord(true)}><Volume2 size={16}/> Ovozda yuborish</button>
        <button aria-label="Ishorani qayta ko‘rsatish" onClick={retryReview}><RefreshCw size={16}/></button>
      </div>}
      {problem?<p role="alert">{problem}</p>:!candidate&&<div className="camera-feedback-line">
        <p role="status">{cameraStatus}</p>
        {onSample&&enabled&&ready&&status!==hints.analyzing&&<button type="button" aria-haspopup="dialog"
          className="sample-open" onClick={()=>toggleGuide(true)}>Namuna</button>}
      </div>}
    </div>}
    {showGuide&&onSample&&<SignGuide onSample={onSample} onClose={()=>toggleGuide(false)}/>}
  </section>;

  return <section className="uzsl-camera" aria-labelledby="uzsl-heading">
    {enabled&&diagnostics}
    <header className="turn-heading">
      <div><span className="turn-icon"><Hand size={22}/></span><h2 id="uzsl-heading">Ishoradan ovozga</h2></div>
      <span className={'device-state'+(ready?' is-on':'')}>{ready?'Kamera yoniq':enabled&&!error?'Ulanmoqda':'Kamera o‘chiq'}</span>
    </header>
    <div className="camera-preview enhanced-camera">
      <video ref={video} autoPlay muted playsInline aria-label="O‘zbek imo-ishora tili kamerasi" style={{visibility:enabled?'visible':'hidden'}}/>
      <canvas ref={canvas} aria-hidden="true" hidden={!enabled||!!error}/>
      {enabled&&!ready&&!error&&<div className="vision-loading"><LoaderCircle className="spin" size={28}/><strong>{status}</strong></div>}
      {!enabled&&<div className="camera-off">
        <div className="viewfinder" aria-hidden="true"><Camera size={39} strokeWidth={1.6}/></div>
        <strong>Kameraga qarab ishora qiling</strong>
        <small>Yuzingiz va ikkala qo‘lingiz ko‘rinsin.</small>
      </div>}
      {enabled&&error&&<div className="camera-off"><VideoOff size={31}/><strong>Kamera ishlamayapti</strong>
        <button className="uzsl-start" onClick={()=>setRetry(v=>v+1)}><RefreshCw size={16}/> Kamerani qayta yuklash</button>
      </div>}
      {enabled&&<div className="camera-bottom"><button type="button" className="round-control"
        onClick={()=>{setManualCamera(false);if(live)setPaused(true);}} aria-label="Kamerani o‘chirish"><VideoOff size={19}/></button></div>}
      {ready&&<progress className="uzsl-progress" value={progress} max={MAX_DURATION_MS} aria-label="Ishorani yozish vaqti"/>}
    </div>
    <div className="turn-status">
      {error&&enabled?<p className="camera-error" role="alert">{error}</p>:
        <p role="status" className="camera-model-status">{candidate?hint('review'):cameraStatus}</p>}
      {!enabled&&<button className="room-link" onClick={()=>{setPaused(false);setManualCamera(!live);}}><Camera size={17}/> Kamerani yoqish</button>}
    </div>
    {candidate&&<div className="uzsl-candidate">
      <strong role="status">{candidate.text}</strong>
      <div className="uzsl-actions">
        <button className="turn-send" disabled={disabled} onClick={()=>acceptWord(true)}><Volume2 size={17}/> {speaking?'Ovoz navbatiga qo‘shish':'So‘zni aytish'}</button>
        <button className="room-link" onClick={retryReview}><RefreshCw size={15}/> Qayta ko‘rsatish</button>
        <button className="room-link" onClick={()=>acceptWord(false)}><Plus size={16}/> Gapga qo‘shish</button>
      </div>
    </div>}
    {!candidate&&lastSign&&<div className="last-signed">
      <strong>{lastSign.text}</strong>
      <button className="room-link" disabled={speaking} onClick={replay}><Volume2 size={18}/> Qayta aytish</button>
    </div>}
    {live&&<button className="room-link expand-tools" aria-controls="sign-tools" aria-expanded={expand||!!phrase}
      onClick={()=>setExpand(v=>!v)}><BookOpen size={16}/> Matn va namunalar <ChevronDown size={15}/></button>}
    <div id="sign-tools" className={'turn-tools'+(expand||phrase?' is-expanded':'')}>
      <form className="turn-form" onSubmit={e=>{e.preventDefault();sendPhrase(true);}}>
        <textarea id="sign-phrase" aria-label="Ovozda aytish uchun matn" value={phrase} rows={1} maxLength={1000}
          onChange={e=>{setPhrase(e.target.value);setEditError('');}} placeholder="Yoki matn yozing"
          onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();sendPhrase(true);}}}/>
        <button className="turn-send" disabled={!phrase.trim()||disabled}><Volume2 size={18}/> {speaking?'Gapni navbatga qo‘shish':'Gapni ovozda aytish'}</button>
      </form>
      {editError&&<p role="alert">{editError}</p>}
      <div className="turn-extras">
        <button className="room-link" aria-expanded={showGuide} aria-controls="sign-guide" onClick={()=>setShowGuide(!showGuide)}>
          <BookOpen size={16}/> Ishora namunalari <ChevronDown size={14}/>
        </button>
        {phrase.trim()?<button className="room-link" onClick={()=>sendPhrase(false)}><Send size={15}/> Matnni yuborish</button>:
          !live&&onFile&&<button className="room-link" onClick={onFile}><Video size={16}/> Videofayl</button>}
      </div>
      <div id="sign-guide" className="uzsl-guide" hidden={!showGuide}>
        {showGuide&&<SignGuide onSample={onSample}/>}
      </div>
    </div>
  </section>;
}
