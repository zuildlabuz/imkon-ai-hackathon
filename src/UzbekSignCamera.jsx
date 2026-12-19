import React, {useEffect, useRef, useState} from 'react';
import {BookOpen, Camera, ChevronDown, Hand, LoaderCircle, Plus, RefreshCw, Send, Video, VideoOff, Volume2} from 'lucide-react';
import {createSignCollector, MAX_DURATION_MS, trackedHand} from './uzsl';
import {prepareSpeech} from './backend.js';
import {policy} from './sign-policy.js';
import {createPersonalSigns} from './camera-dictionary.js';
import {createSignTurn} from './sign-turn.js';
import {cameraDebug,cameraInspector,cameraMeter,traceCamera,speechTiming} from './camera-diagnostics.js';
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
  const [recognized,setRecognized]=useState('');
  const [quick,setQuick]=useState(false);
  const [personal]=useState(createPersonalSigns);
  useEffect(()=>()=>personal.clear(),[personal]);
  const [lesson,setLesson]=useState(null);
  const teaching=useRef(null);
  function changeLesson(next) {
    teaching.current=next;
    setLesson(next);
    capture.current?.reset();
    setProgress(0);
    if(!next)personal.cancel();
  }
  useEffect(()=>{
    if(!enabled || error || disabled) {
      changeLesson(null);
      personal.clear();
      if(review.current?.personal) {review.current=null;setCandidate(null);}
    }
  },[enabled,error,disabled,personal]);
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
  const autoSpeak = auto && quick && !disabled && !phrase.trim() && !lesson && !candidate?.pinned;
  const epoch = (conversation.current?.epoch || 0) + (conversation.current?.autoSpeak !== autoSpeak ? 1 : 0);
  conversation.current = {live:auto, autoSpeak, onPhrase, epoch};
  function hint(phase) {
    if(conversation.current.autoSpeak) {
      if (phase==='capture' || phase==='capturing') return 'Ishorani kuzatyapman…';
      if (phase==='ready'||phase==='rest') return 'Ishora qiling. Tanilgan so‘z avtomatik aytiladi.';
      if (phase==='review') return 'Taklifni tekshiring yoki ishorani qayta ko‘rsating.';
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
    setReady(false); setRecognized(''); setError(''); setCandidate(review.current); setProgress(0);
    if (!enabled) return;
    setStatus('Kamera ruxsati kutilmoqda…');
    const diagnose=cameraInspector(inspector.current);
    const collector = createSignCollector({continuous:auto,live:auto,diagnose}), checks = new AbortController();
    const meter=cameraMeter();
    let frames,frameCount,captureMs,queueMs;
    const turn=createSignTurn((text,timing)=>{
      if(!conversation.current.autoSpeak || canceled || document.hidden || guiding.current)return;
      feedbackUntil=performance.now()+900;
      setStatus(hints.sent);setRecognized(text);
      review.current=null;setCandidate(null);setProgress(0);
      diagnose?.('automatic');
      traceCamera('automatic',{words:text.split(' ').length});
      conversation.current.onPhrase(text,true,true,timing);
    });
    capture.current = {
      reset(){generation++;backlog.length=0;lastProbe=null;turn.reset();frames?.clear();collector.reset();},
      clearForGuide(){
        engine?.reset?.();turn.reset();frames?.clear();collector.reset();generation++;backlog.length=0;lastProbe=null;resultTimes=[];noHandsSince=null;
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
    const backlog=[];
    let lastProbe;
    async function classify({clip,lag,issue,version,liveEpoch,started,endAt}) {
      if(canceled || version!==generation)return;
      const current=()=>version===generation && conversation.current.epoch===liveEpoch;
      const canSpeak=()=>lag<policy.lag && performance.now()-started<policy.timeout && !guiding.current &&
        !canceled && !document.hidden && current() && conversation.current.autoSpeak;
      const changed=()=>backlog.some(item=>item.clip.movement===clip.movement);
      const inferAt=performance.now();
      if(!clip.probe){
        if(review.current){review.current=null;setCandidate(null);}
        setStatus(hints.analyzing);setProgress(0);
      }
      diagnose?.('checking',false);
      let rejection='confirmation-failed';
      // If the hand left immediately after a probe, its endpoint can have
      // exactly the same observations. Reuse the primary result in that case.
      const previous=lastProbe?.start===clip.start && lastProbe.version===version &&
        lastProbe.epoch===liveEpoch ? lastProbe : null;
      const cached=previous?.end===clip.end && (clip.probe || (!previous.value?.reviewOnly && previous.value?.score>=policy.automatic));
      // A personal match is never a source of automatic speech. Wait for a
      // complete gesture before checking it, even in quick mode.
      const own=!clip.probe && personal.lookup(clip);
      let value=own || (cached ? previous.value :
        await engine.predict(clip.sequence,clip.body,clip.times,false,!clip.probe));
      if(!value && clip.recent && !clip.probe && !canceled && current() && !backlog.length &&
         lag<policy.lag && performance.now()-started<policy.timeout) {
        const view=clip.recent;
        const part=personal.lookup(view) || await engine.predict(view.sequence,view.body,view.times,false,true);
        // The sign boundaries are uncertain. A late window must never turn
        // a rejected full clip into automatic speech.
        if(part && (part.personal || part.reference || part.agreed))
          value={text:part.text,label:part.label,personal:part.personal,reviewOnly:true,pinned:true};
      }
      lastProbe=clip.probe ? {value,start:clip.start,end:clip.end,version,epoch:liveEpoch} : null;
      if(canceled || !current()){diagnose?.('cancelled');return;}
      const primaryAt=performance.now();
      const decision=(accepted,reason)=>{
        if(!diagnose)return;
        const now=performance.now();
        diagnose('decision',{accepted,reason,label:value?.label,score:value?.score,probe:!!clip.probe,
          observations:clip.sequence.length,collectionMs:Math.round(clip.elapsed),
          queueMs:Math.round(inferAt-started),primaryMs:Math.round(primaryAt-inferAt),
          confirmationMs:Math.round(now-primaryAt),recognitionMs:Math.round(now-endAt),
          ms:Math.round(now-started)});
      };
      if(value && turn.duplicate(value.text,clip,liveEpoch)){
        decision(false,'duplicate');
        if(!clip.probe){setStatus(hints.sent);setProgress(0);}
        return;
      }
      const stable=turn.stable(value,clip,liveEpoch);
      if(clip.probe && (!stable || changed())) {
        decision(false,'collecting');
        return;
      }
      if(value?.score>=policy.automatic && !value.reviewOnly && canSpeak()) {
        diagnose?.('checking',true);
        const verify=(sequence,body,times,center)=>!center && previous && times?.[0]===previous.start &&
          times.at(-1)===previous.end ? previous.value : engine.predict(sequence,body,times,center);
        const ok=await confirmForConversation(verify,value,clip,checks.signal,
          diagnose ? reason=>{rejection=reason;} : undefined).catch(()=>false);
        if(canceled || !current()){diagnose?.('cancelled');return;}
        if(ok && canSpeak() && !(clip.probe && changed())) {
          decision(true);
          traceCamera('verified',{ms:Math.round(performance.now()-started),duration:Math.round(clip.elapsed)});
          const timing=diagnose && speechTiming(diagnose,endAt,clip.elapsed);
          if(turn.verified(value.text,clip,liveEpoch,timing))collector.advance(clip);
          return;
        }
      }
      decision(false,!value?'no-candidate':value.reviewOnly?'review-only':!(value.score>=policy.automatic)?'low-confidence':
        lag>=policy.lag?'stale-frame':performance.now()-started>=policy.timeout?'stale-prediction':
        !canSpeak()?'inactive':rejection);
      if(clip.probe || backlog.length)return;
      traceCamera(value?'review':'unknown',{duration:Math.round(clip.elapsed),score:value?.score?.toFixed(2),
        agreed:!!value?.agreed,reference:!!value?.reference,reviewOnly:!!value?.reviewOnly,eligible:canSpeak()});
      if(lag>=policy.lag || performance.now()-started>=policy.timeout) {
        setStatus('Natija kechikdi. Ishorani qayta ko‘rsating.');
        feedbackUntil=performance.now()+1800;
        return;
      }
      const suggestion=value?.choices?.length>1 || value?.personal ? {...value,pinned:true} : value;
      review.current=suggestion;
      setCandidate(suggestion);
      feedbackUntil=value?0:performance.now()+1600;
      setStatus(value?hint('review'):hint(issue||'unknown'));
    }
    function schedule(job) {
      if(analyzing){
        // Probes are disposable. Only completed gestures can wait for the
        // single ONNX worker, and stale jobs must never reach speech.
        if(job.clip.probe)return;
        if(backlog.length>=3) {
          diagnose?.('overflow',true);
          setStatus('Tahlil kechikdi. Oxirgi ishorani qayta ko‘rsating.');
        } else backlog.push(job);
        return;
      }
      analyzing=true;
      predicting=classify(job).catch(()=>{
        fail('Model ishorani tahlil qila olmadi. Kamerani qayta yuklang.');
      }).finally(()=>{
        analyzing=false;
        if(!canceled && backlog.length)schedule(backlog.shift());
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
      const lag=workMs+queueMs+(captureMs??0);
      // Don't draw stale landmarks over a live hand or voice a delayed guess.
      drawHands(overlay, preview, lag>550?{}:result);
      // A tentative word must not freeze a live conversation. Leave it
      // available until a complete new gesture supersedes it. Manual
      // practice and edits to a draft still wait for explicit confirmation.
      const lesson=teaching.current;
      const waiting = guiding.current || (lesson ? !lesson.recording :
        ((analyzing || !!review.current) && !conversation.current.autoSpeak));
      const started=diagnose && performance.now();
      const probe=!lesson && !personal.count && !analyzing && !waiting &&
        conversation.current.autoSpeak && lag<policy.lag;
      const clip = collector.push(result, frameTime, waiting, conversation.current.live, probe && turn.pending?'confirm':probe);
      meter(result, clip.phase, lag, slow);
      diagnose?.('frame',{result,phase:clip.phase,time:frameTime,lag,workMs,overloaded,
        captureMs,queueMs,bufferMs:performance.now()-started,totalFrames:frameCount,
        width:preview.videoWidth,height:preview.videoHeight});
      if (result.leftHandLandmarks?.length===21 || result.rightHandLandmarks?.length===21) noHandsSince=null;
      else noHandsSince??=lastResult;
      if (waiting || clip.ignored) return;
      if (clip.sequence) {
        if(lesson) {
          const result=clip.rolling || lag>=policy.lag ?
            {error:'Harakat uzoq yoki tasvir sekin. Bitta qisqa ishorani takrorlang.'} :
            personal.learn(lesson.name,clip);
          changeLesson({...lesson,recording:false,second:lesson.second || !!result.next,
            saved:result.saved,error:result.error});
          return;
        }
        // Use the same monotonic clock for capture, inference and playback.
        // EndOfSign excludes the detector's wait for a visible rest.
        const endAt=jobStart-queueMs-(captureMs??0)-Math.max(0,frameTime-clip.end);
        schedule({clip,lag,issue:result.cameraIssue,version:generation,liveEpoch:conversation.current.epoch,
          started:lastResult,endAt});
      } else {
        if(analyzing)return;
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
      tracking = withDeadline(() => engine.track(input.frame,reduceInput,slow,frameTime), checks.signal, 30000, 'Kamera tahlili kechikdi.')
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
            video:{facingMode:'user',width:{ideal:policy.width},height:{ideal:policy.height},frameRate:{ideal:policy.fps}},audio:false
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
        traceCamera('ready',{width:preview.videoWidth,height:preview.videoHeight,policy:policy.version});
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
      if(teaching.current?.recording)changeLesson({...teaching.current,recording:false,error:'Kuzatuv to‘xtadi. Qayta boshlang.'});
      engine?.reset?.(); turn.reset(); backlog.length=0;lastProbe=null; frames?.clear(); generation++; resultTimes=[]; noHandsSince=null; collector.reset(); feedbackUntil = 0;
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
  function chooseWord(text) {
    if(disabled || !candidate || review.current!==candidate || !candidate.choices?.includes(text))return;
    capture.current?.reset();
    review.current={label:text,text,choices:candidate.choices,reviewOnly:true,pinned:true};
    setCandidate(review.current);
  }
  function acceptWord(asSpeech) {
    if (!candidate || review.current !== candidate || disabled) return;
    capture.current?.reset();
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
    capture.current?.reset();
    onPhrase(text, asSpeech, asSpeech); setPhrase(''); setEditError('');
  }

  const problem=enabled?error:cameraIssue;
  const cameraStatus = voiceStatus || (enabled ? status : 'Ishorani ko‘rsatish uchun kamerani yoqing. Mikrofon kerak emas.');
  const currentWord=enabled && autoSpeak && recognized && !candidate ? <strong>{recognized} · </strong> : null;
  const choices=candidate?.choices?.length>1 && <div className="sign-choices" role="group" aria-label="Mos so‘zni tanlang">
    {candidate.choices.map(word=><button type="button" key={word} disabled={disabled}
      aria-pressed={word===candidate.text} onClick={()=>chooseWord(word)}>{word}</button>)}
  </div>;
  const controls=auto && enabled && ready && !problem && !candidate && !showGuide &&
    (lesson ? <div className="sign-learn">
      {lesson.saved ? <p role="status">“{lesson.saved}” qo‘shildi. Har safar siz tasdiqlaysiz.</p> : <>
        <label>Ishora nomi
          <input type="text" value={lesson.name} maxLength={60} autoComplete="off" placeholder="Masalan, bulut"
            disabled={lesson.second || lesson.recording}
            onChange={e=>changeLesson({...lesson,name:e.target.value,error:''})}/>
        </label>
        <p role="status">{lesson.error || (lesson.recording ?
          'Bitta ishora qiling va qo‘lingizni tushiring. '+status :
          lesson.second ? 'Birinchi namuna olindi. Shu ishorani yana ko‘rsating.' :
          'Ikki marta ko‘rsating. Faqat nom va qo‘l harakati shu qurilma xotirasida qoladi. Kamera o‘chganda o‘chiriladi.')}</p>
        {!lesson.recording&&<button type="button" disabled={disabled || !lesson.name.trim()}
          onClick={()=>changeLesson({...lesson,recording:true,error:''})}>
          {lesson.second?'Ikkinchi namunani olish':'Birinchi namunani olish'}
        </button>}
      </>}
      <button type="button" onClick={()=>{changeLesson(null);setStatus(hints.ready);}}>
        {lesson.saved?'Davom etish':'Bekor qilish'}
      </button>
      {personal.count>0 && !lesson.recording && !lesson.saved && <button type="button" onClick={()=>{
        personal.clear();changeLesson(null);setStatus('Shaxsiy ishoralar o‘chirildi.');
      }}>Barchasini o‘chirish ({personal.count})</button>}
    </div> : <div className="sign-options">
      <button type="button" role="switch" aria-checked={quick} aria-label="Avtomatik ovoz" disabled={disabled || !!phrase.trim()}
        onClick={()=>{
          capture.current?.reset();
          setQuick(v=>!v);
          setStatus(quick?'So‘zni tekshirib, gapga qo‘shing.':'Tekshiruvdan o‘tgan so‘z darhol aytiladi.');
        }}><span aria-hidden="true"/>Avtomatik ovoz</button>
      <button type="button" disabled={disabled} onClick={()=>changeLesson({name:''})}>Ishora qo‘shish{personal.count?' ('+personal.count+')':''}</button>
    </div>);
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
    {(enabled||problem||candidate||voiceStatus||phrase)&&<div className="self-feedback">
      {controls}
      {choices}
      {candidate&&<div className="self-confirm" role="group" aria-label="Tanilgan so‘zni tasdiqlang">
        <b role="status">{candidate.personal?'Sizning ishorangiz · ':''}{candidate.text}?</b>
        <button className="self-accept" disabled={disabled} onClick={()=>acceptWord(true)}><Volume2 size={16}/> Ovozda yuborish</button>
        <button type="button" disabled={disabled} aria-label="Gapga qo‘shish" onClick={()=>acceptWord(false)}><Plus size={17}/></button>
        <button aria-label="Ishorani qayta ko‘rsatish" onClick={retryReview}><RefreshCw size={16}/></button>
      </div>}
      {!lesson && !!phrase&&<form className="room-phrase" onSubmit={e=>{e.preventDefault();sendPhrase(true);}}>
        <input aria-label="Tuzilgan gap" value={phrase} maxLength={1000} onChange={e=>{setPhrase(e.target.value);setEditError('');}}/>
        <button type="submit" disabled={disabled || !phrase.trim()}>Gapni yuborish</button>
      </form>}
      {editError&&<p role="alert">{editError}</p>}
      {problem?<p role="alert">{problem}</p>:!lesson&&!candidate&&<div className="camera-feedback-line">
        <p role="status">{currentWord}{cameraStatus}</p>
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
        <button className="uzsl-start" onClick={()=>{if(auto)prepareSpeech();setRetry(v=>v+1);}}><RefreshCw size={16}/> Kamerani qayta yuklash</button>
      </div>}
      {enabled&&<div className="camera-bottom"><button type="button" className="round-control"
        onClick={()=>{setManualCamera(false);if(live)setPaused(true);}} aria-label="Kamerani o‘chirish"><VideoOff size={19}/></button></div>}
      {ready&&<progress className="uzsl-progress" value={progress} max={MAX_DURATION_MS} aria-label="Ishorani yozish vaqti"/>}
    </div>
    {controls}
    <div className="turn-status" hidden={!!lesson}>
      {error&&enabled?<p className="camera-error" role="alert">{error}</p>:
        <p role="status" className="camera-model-status">{!lastSign&&currentWord}{candidate?hint('review'):cameraStatus}</p>}
      {!enabled&&<button className="room-link" onClick={()=>{if(live||autoVoice)prepareSpeech();setPaused(false);setManualCamera(!live);}}><Camera size={17}/> Kamerani yoqish</button>}
    </div>
    {candidate&&<div className="uzsl-candidate">
      {candidate.personal&&<small>Shu suhbat uchun qo‘shilgan ishora</small>}
      <strong role="status">{candidate.text}</strong>
      {choices}
      <div className="uzsl-actions">
        <button className="turn-send" disabled={disabled} onClick={()=>acceptWord(true)}><Volume2 size={17}/> {speaking?'Ovoz navbatiga qo‘shish':'So‘zni aytish'}</button>
        <button className="room-link" onClick={retryReview}><RefreshCw size={15}/> Qayta ko‘rsatish</button>
        <button className="room-link" onClick={()=>acceptWord(false)}><Plus size={16}/> Gapga qo‘shish</button>
      </div>
    </div>}
    {!lesson&&!candidate&&lastSign&&<div className="last-signed">
      <strong>{lastSign.text}</strong>
      <button className="room-link" disabled={speaking} onClick={replay}><Volume2 size={18}/> Qayta aytish</button>
    </div>}
    {!lesson&&live&&<button className="room-link expand-tools" aria-controls="sign-tools" aria-expanded={expand||!!phrase}
      onClick={()=>setExpand(v=>!v)}><BookOpen size={16}/> Matn va namunalar <ChevronDown size={15}/></button>}
    <div id="sign-tools" hidden={!!lesson} className={'turn-tools'+(expand||phrase?' is-expanded':'')}>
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
