import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, Pause, Play, RotateCcw} from 'lucide-react';
import {drawMotion, loadMotion, loadSignSteps} from './sign-playback';
import {clipTiming,restTime,sourceTime,transitionTime} from './sign-timing.js';
import {animateIdle} from './sign-idle.js';
import {openSigner} from './signer-view.js';

// A failed speculative fetch must not interrupt the sign currently on screen.
function requestClip(step, track, next) {
  const controller = new AbortController();
  const clip = {step,controller};
  clip.ready = loadMotion(track,controller.signal).then(data => {
    clip.timing=clipTiming(data,step,next);
    clip.data=step.kind==='letter' ? {...data,fingerspelling:true} : data;
  }).catch(()=>{});
  return clip;
}

const ease = t => t*t*(3-2*t);

export default function SignPlayback({utterance, onFinish, onRest, queued=0, cameraActive=false}) {
  const canvas = useRef(null), video = useRef(null), position = useRef(null), lookahead = useRef(null);
  const resting = useRef(1);
  const finished = useRef(false), surface = useRef(null), renderer = useRef(null);
  // Change the caption immediately and reuse the renderer across replies.
  const [playlist,setPlaylist] = useState(null), [index,setIndex] = useState(0);
  const steps = playlist?.id===utterance?.id ? playlist?.steps : null;
  const [playing,setPlaying] = useState(false), [done,setDone] = useState(false);
  const [motion,setMotion] = useState(null), [error,setError] = useState(''), [retry,setRetry] = useState(0);
  const step = steps?.[index];
  const restHandler=useRef(null);
  restHandler.current=onRest;
  useEffect(()=>{
    if(!done || error || !utterance || !(utterance.live || utterance.kind==='voice'))return;
    const timer=setTimeout(()=>restHandler.current?.(utterance.id),2600);
    return ()=>clearTimeout(timer);
  },[done,error,utterance]);
  const highlighted=useRef(null);
  useLayoutEffect(()=>{
    const active=highlighted.current, line=active?.parentElement;
    if(!line || line.scrollHeight<=line.clientHeight)return;
    // Follow the active phrase within the caption, without moving the page.
    const dy=active.getBoundingClientRect().top-line.getBoundingClientRect().top;
    if(dy<0 || dy+active.offsetHeight>line.clientHeight)line.scrollTop+=dy;
  },[step]);
  const [failedTrack,setFailedTrack] = useState(null);
  const trackFor = item => item?.entry?.motion || (item!==failedTrack && item?.entry?.playbackMotion);
  const track = trackFor(step);
  const upcoming = steps?.[index+1], following = steps?.[index+2], nextTrack = trackFor(upcoming);
  const videoSource = !track && step?.entry?.video;
  const hasPose = track && motion?.step===step && !error;
  const idle=!utterance||!step||!!error;
  const atRest=step?.kind==='text'||((!utterance||done) && (idle||!!track));
  // A still render of the same signer keeps the lobby, camera and text-only
  // replies free of GLB downloads, WebGL contexts and animation workers.
  const [display,setDisplay]=useState(typeof WebGL2RenderingContext==='undefined'?'simple':'poster');
  const signing=!!track && !done && !error;
  // onFinish can synchronously replace the current reply and drain the
  // queue. Keep its renderer until the new playlist has been resolved.
  const pendingReply=utterance && !error && (!done || playlist?.id!==utterance.id);
  const keepWarm=display==='model' && (!cameraActive || queued>0 || !!pendingReply);
  const needsModel=display!=='simple' && (signing || keepWarm);
  useEffect(()=>{
    if (!needsModel) {
      resting.current=1;
      setDisplay(mode=>mode==='simple'?'simple':'poster');
      return;
    }
    setDisplay('loading');
    const target=surface.current, lifetime=new AbortController();
    function fallback() {
      lifetime.abort();
      setDisplay('simple');
    }
    const timeout=setTimeout(fallback,22000);
    openSigner(target,lifetime.signal,fallback)
      .then(avatar=>{
        if(lifetime.signal.aborted) { avatar.dispose(); return; }
        renderer.current=avatar;
        setDisplay('model');
      }).catch(()=>{if(!lifetime.signal.aborted) fallback();})
      .finally(()=>clearTimeout(timeout));
    return ()=>{
      clearTimeout(timeout);
      lifetime.abort();
      renderer.current?.dispose();
      renderer.current=null;
    };
  },[needsModel]);
  useEffect(()=>{
    if(display!=='model'||!atRest)return;
    // Leave the GPU free for pose detection while the camera is running.
    if(cameraActive){
      if(resting.current===1)renderer.current?.draw(null,0,1);
      return;
    }
    return animateIdle(surface.current,time=>{
      if(resting.current===1)renderer.current?.draw(null,time,1);
    });
  },[display,atRest,cameraActive]);
  useEffect(()=>{
    // If a reply is interrupted or the next asset is slow, settle from the
    // last pose. A ready successor can take over at any point in this blend.
    if (display!=='model' || hasPose || resting.current===1) return;
    const from = resting.current;
    let start, raf;
    function settle(now) {
      start ??= now;
      const t = Math.min(1,(now-start)/(restTime*1000));
      resting.current = from+(1-from)*ease(t);
      renderer.current?.draw(null,0,resting.current);
      if (t<1) raf=requestAnimationFrame(settle);
    }
    raf=requestAnimationFrame(settle);
    return ()=>cancelAnimationFrame(raf);
  },[display,hasPose]);

  // A failed clip must release the next live reply just like a completed one.
  function finish(message = '') {
    if (finished.current) return;
    finished.current = true;
    setPlaying(false);
    setDone(true);
    setError(message);
    onFinish?.(utterance.id);
  }

  useEffect(() => {
    let alive = true;
    finished.current = false;
    setIndex(0);
    setPlaylist(null);
    setPlaying(false);
    setDone(false);
    setError('');
    if (utterance) loadSignSteps(utterance.text).then(sequence => {
      if (!alive) return;
      setPlaylist({id:utterance.id,steps:sequence});
      if (sequence.length) setPlaying(true);
      else finish();
    }).catch(() => {
      if (alive) finish('Ishora lug‘atini yuklab bo‘lmadi.');
    });
    return () => { alive = false; };
  }, [utterance, retry]);

  // Keep just the active and following clips. Hand a ready clip to the next
  // caption before paint, or continue its in-flight request without restarting.
  useEffect(() => () => lookahead.current?.controller.abort(), []);
  useLayoutEffect(() => {
    position.current = null;
    const cached = lookahead.current;
    lookahead.current = null;
    if (cached && (cached.step!==step || !track)) cached.controller.abort();
    if (!track) { setMotion(null); return; }
    const clip = cached && !cached.controller.signal.aborted ? cached : requestClip(step,track,upcoming);
    function ready() {
      if (clip.controller.signal.aborted) return;
      if (!clip.data) {
        if (step.entry.video) setFailedTrack(step);
        else finish('Ishora namunasi yuklanmadi.');
        return;
      }
      setMotion(clip);
      if (nextTrack) lookahead.current = requestClip(upcoming,nextTrack,following);
    }
    if (clip.data) ready();
    else { setMotion(null); clip.ready.then(ready); }
    return () => clip.controller.abort();
  }, [step,track,upcoming,following,nextTrack]);

  function next() {
    if (index+1 < steps.length) setIndex(index+1);
    else finish();
  }

  useEffect(() => {
    const player = video.current;
    if (!player || !playing || !videoSource) return;
    let active = true, lastTime = player.currentTime, unchanged = 0;
    const watchdog = setInterval(() => {
      if (document.hidden || player.currentTime !== lastTime) unchanged = 0;
      else if (++unchanged >= 8) finish('Ishora videosi to‘xtab qoldi.');
      lastTime = player.currentTime;
    }, 1000);
    player.play().catch(() => {
      if (active) finish('Ishora videosini ijro etib bo‘lmadi.');
    });
    return () => {
      active = false;
      clearInterval(watchdog);
      player.pause();
    };
  }, [step, playing, videoSource]);

  useEffect(() => {
    if (!step || videoSource || error || done) return;
    if (track && (display==='poster' || display==='loading' || motion?.step !== step)) return;
    const data = motion?.step === step ? motion.data : null;
    const model = data && display==='model';
    // Blend between the actual end and start poses. Keep the hand raised
    // within a word and leave a little more space between words.
    const cursor = position.current ??= {phase:model && playing ? 'enter' : 'sign', time:0};
    const timing=data && motion.timing;
    const signTime=timing ? timing.duration+timing.pause : Math.min(7,Math.max(1.4,.6+step.text.length/14));
    const enterTime=transitionTime(step,index);
    if (!model && cursor.phase!=='sign') {
      cursor.time = cursor.phase==='rest' ? signTime : 0;
      cursor.phase = 'sign';
    }
    let previous, raf, lastDraw = -Infinity;
    function paint(now) {
      const {phase} = cursor;
      const duration = phase==='enter' ? enterTime : phase==='rest' ? restTime : signTime;
      if (previous !== undefined) {
        const speed=queued ? (data ? 1.12 : 1.35) : 1;
        const delta = Math.min(phase==='sign' ? .15 : .075, (now-previous)/1000*speed);
        cursor.time = Math.min(duration, cursor.time+delta);
      }
      previous = now;
      const ended = cursor.time >= duration;
      if (data && (now-lastDraw>=1000/(cameraActive ? 22 : 30)-1 || ended)) {
        const time=phase==='sign' ? sourceTime(timing,cursor.time) : timing.start;
        if (model) {
          resting.current = phase==='rest' ? ease(cursor.time/duration) : 0;
          if (phase==='rest') renderer.current?.draw(null,0,resting.current);
          else if (phase==='enter') renderer.current?.draw(data,time,ease(cursor.time/duration));
          else renderer.current?.draw(data,time,1);
        } else if (canvas.current) drawMotion(canvas.current, data, time);
        lastDraw=now;
      }
      if (!playing) return;
      if (ended) {
        if (phase==='enter') cursor.phase='sign';
        else if (phase==='sign' && model && !nextTrack) cursor.phase='rest';
        else { next(); return; }
        cursor.time=0;
      }
      raf = requestAnimationFrame(paint);
    }
    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
  }, [step, index, motion, playing, error, done, display, track, videoSource, nextTrack, queued, cameraActive]);

  function selectStep(value) {
    finished.current = false;
    setDone(false);
    setIndex(value);
  }
  function playPause() {
    if (done) {
      selectStep(0);
      position.current = null;
      if (video.current) video.current.currentTime = 0;
    }
    setPlaying(!playing);
  }
  return <section className="sign-player" aria-label="Nutqning ishora ko‘rinishi">
    <div className="sign-stage">
      {display==='poster' && (idle || done && track) && !videoSource &&
        <div className="sign-poster" role="img" aria-label="Imo-ishora tarjimoni"/>}
      <div ref={surface} className="avatar-surface" hidden={display==='simple'||!!videoSource||display==='poster'&&!signing}
        role="img" aria-label={track?step.text+' ishorasi':'Imo-ishora tarjimoni'}/>
      {display==='simple'&&(idle?<span>Imo-ishora shu yerda ko‘rsatiladi.</span>:
        track&&<canvas ref={canvas} width="480" height="320" role="img" aria-label={step.text+' ishorasi'}/>)}
      {!idle&&videoSource&&<video ref={video} key={index} src={videoSource} muted playsInline
        onEnded={next} onError={()=>finish('Ishora videosi ochilmadi.')}/>}
      {(display==='simple'||display==='poster')&&!idle&&!videoSource&&!track&&<strong>{step.text}</strong>}
      {signing&&(motion?.step!==step||display==='loading'||display==='poster')&&
        <span className="sign-loading" role="status">Ishora yuklanmoqda…</span>}
    </div>
    {utterance&&<p className="sign-transcript" aria-live="polite" aria-label={utterance.text}>
      {step&&!error?<>{utterance.text.slice(0,step.from)}<mark ref={highlighted} data-kind={step.kind}>{utterance.text.slice(step.from,step.to)}</mark>{utterance.text.slice(step.to)}</>:utterance.text}
    </p>}
    {utterance&&!steps&&!error&&<p role="status">Ishoralar tayyorlanmoqda…</p>}
    {steps?.length === 0 && <p role="status">Xabar yozuvda ko‘rsatildi.</p>}
    {error&&<p role="alert">{error} <button onClick={()=>setRetry(v=>v+1)}>Qayta yuklash</button></p>}
    {step&&!error&&<>
      <div className="sign-step" aria-live="off">
        {step.kind==='word'&&!(steps.length===1 && step.text.toLowerCase()===utterance.text.trim().toLowerCase())&&<b>{step.text}</b>}
        <span>{step.kind==='text' ? 'Bu ibora faqat matnda' : step.partial ? 'Gapning bir qismi matnda' : 'Imo-ishora'} · {index+1}/{steps.length}{queued && utterance.live?' · Navbatda '+queued:''}</span>
      </div>
      <div className="uzsl-actions">
        <button className="uzsl-secondary" aria-label="Oldingi ishora" disabled={!index} onClick={() => selectStep(index-1)}><ChevronLeft size={18}/></button>
        <button className="button dark" onClick={playPause}>
          {done ? <RotateCcw size={17}/> : playing ? <Pause size={17}/> : <Play size={17}/>}
          {done ? 'Qayta ijro' : playing ? 'Pauza' : 'Ijro etish'}
        </button>
        <button className="uzsl-secondary" aria-label="Keyingi ishora" disabled={index+1 >= steps.length} onClick={() => selectStep(index+1)}><ChevronRight size={18}/></button>
      </div>
    </>}
  </section>;
}
