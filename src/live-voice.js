import {transcribe} from './backend.js';
import {withDeadline} from './with-deadline.js';

// Reserve space below the ingress limit for multipart headers and the final
// recorder flush. Some browsers ignore the requested bitrate or delay slices.
const rotateBytes=265*1024, maximumBytes=320*1024, maximumTurnMs=180000;
function sliceDuration(recorder, normalMs) {
  const rate=recorder.audioBitsPerSecond;
  return Number.isFinite(rate) && rate>0 ? Math.min(normalMs,rotateBytes*8000/rate) : normalMs;
}

// Request audio and resume Web Audio during the initiating click. Browser permission
// requests cannot be cancelled, so dispose of any stream granted after cancellation.
export async function openMicrophone(signal, context) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw Error('Bu brauzer audio yozishni qo‘llamaydi. Matn yozishingiz mumkin.');
  }
  let stream, cancelled = false;
  try {
    return await withDeadline(async active => {
      const capture = navigator.mediaDevices.getUserMedia({
        audio:{echoCancellation:true, noiseSuppression:true, autoGainControl:true, channelCount:1}, video:false
      }).then(result => {
        if (cancelled || active.aborted) result.getTracks().forEach(track => track.stop());
        else stream = result;
      });
      await Promise.all([capture,context?.resume()]);
      return stream;
    }, signal, 20000, 'Mikrofon ochilmadi. Brauzer ruxsatlarini tekshiring va qayta urining.');
  } catch (error) {
    cancelled = true;
    stream?.getTracks().forEach(track => track.stop());
    if (error.name === 'NotAllowedError') throw Error('Mikrofonga ruxsat berilmadi. Brauzer sozlamasidan yoqing.');
    if (error.name === 'NotFoundError') throw Error('Mikrofon topilmadi. Qurilmani ulang va qayta urining.');
    throw error;
  }
}

export async function recordOneTurn(signal, onStart) {
  const stream = await openMicrophone(signal);
  let recorder, limit, stopTimer;
  try {
    signal.throwIfAborted();
    recorder = createRecorder(stream);
    return await withDeadline(() => new Promise((resolve,reject) => {
      const chunks = [];
      const failed = () => reject(Error('Ovoz yozuvi uzildi. Qayta urinib ko‘ring.'));
      const stop = () => {
        if (recorder.state !== 'recording') return;
        clearTimeout(limit);
        stopTimer = setTimeout(failed, 4000);
        recorder.stop();
      };
      let bytes=0;
      recorder.ondataavailable = e => {
        bytes+=e.data.size;
        if (e.data.size && bytes<=maximumBytes) chunks.push(e.data);
        if (bytes>=rotateBytes) stop();
      };
      recorder.onerror = failed;
      recorder.onstop = () => {
        if (bytes>maximumBytes) return reject(Error('Ovoz yozuvi juda katta. Qisqaroq gapirib, qayta urinib ko‘ring.'));
        resolve(new Blob(chunks,{type:recorder.mimeType || 'audio/webm'}));
      };
      recorder.start(500);
      limit = setTimeout(stop, sliceDuration(recorder,30000));
      onStart(stop);
    }), signal, 35000, 'Yozuvni yakunlab bo‘lmadi. Qayta urinib ko‘ring.');
  } finally {
    clearTimeout(limit);
    clearTimeout(stopTimer);
    if (recorder?.state === 'recording') recorder.stop();
    stream.getTracks().forEach(track => track.stop());
  }
}

function createRecorder(stream) {
  const types = ['audio/webm;codecs=opus','audio/mp4','audio/webm','audio/ogg;codecs=opus'];
  const mime = types.find(type => MediaRecorder.isTypeSupported?.(type));
  const options=mime ? {mimeType:mime} : {};
  try { return new MediaRecorder(stream,{...options,audioBitsPerSecond:32000}); }
  catch (error) {
    if (!['TypeError','NotSupportedError'].includes(error.name)) throw error;
    return new MediaRecorder(stream,options);
  }
}

// The local worker can give a definite retry time before it contacts ElevenLabs.
// A provider error without that header proceeds to the normal recovery UI.
export async function transcribeTurn(blob, signal, onWait, room) {
  let retried = false;
  while (!signal.aborted) {
    try { return await transcribe(blob,signal,room); }
    catch (error) {
      if (!error.retryAfter || retried) throw error;
      retried = true;
      onWait();
      await new Promise((resolve,reject) => {
        signal.throwIfAborted();
        const cancel=()=>{clearTimeout(timer);reject(signal.reason);};
        const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},error.retryAfter);
        signal.addEventListener('abort',cancel,{once:true});
      });
    }
  }
  signal.throwIfAborted();
}

// Measure roughly one polling period, including soft endings between ticks.
// Weight the detector towards speech. The original microphone stream still
// supplies the recorder and WebRTC so consonants aren't filtered out of audio.
function speechMeter(context, stream) {
  const source=context.createMediaStreamSource(stream), analyser=context.createAnalyser();
  const rate=context.sampleRate;
  analyser.fftSize=rate ? Math.min(8192,Math.max(512,2**Math.round(Math.log2(rate*.08)))) : 1024;
  analyser.smoothingTimeConstant=0;
  source.connect(analyser);
  const floats=!!analyser.getFloatTimeDomainData;
  const samples=floats ? new Float32Array(analyser.fftSize) : new Uint8Array(analyser.fftSize);
  const spectrum=rate && analyser.getFloatFrequencyData ? new Float32Array(analyser.frequencyBinCount) : null;
  const low=Math.ceil(120*analyser.fftSize/rate), high=Math.floor(6800*analyser.fftSize/rate);
  return ()=>{
    if (floats) analyser.getFloatTimeDomainData(samples);
    else analyser.getByteTimeDomainData(samples);
    let sum=0;
    for (const x of samples) sum+=floats ? x*x : ((x-128)/128)**2;
    const rms=Math.sqrt(sum/samples.length);
    if (!spectrum || rms<.004) return rms;
    analyser.getFloatFrequencyData(spectrum);
    let total=0, voice=0;
    for (let i=0;i<spectrum.length;i++) {
      if (spectrum[i]<-100) continue;
      const energy=10**(spectrum[i]/10);
      total+=energy;
      if (i>=low && i<=high) voice+=energy;
    }
    // Suppress isolated low-frequency vibration and high-frequency hiss.
    return total && voice/total<.1 ? 0 : rms*Math.sqrt(total ? voice/total : 1);
  };
}

// A fresh recorder includes the container header. Rotate quiet recordings to keep
// short pre-roll without buffering an entire conversation.
export async function listenForTurns({
  signal, speakerBusy, onText, onStatus, onError, onStream, onLevel, onActivity, onTranscriptionError, room
}) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !AudioContext) {
    throw Error('Bu brauzerda jonli mikrofon ishlamaydi. Mikrofon tugmasidan foydalaning.');
  }
  const queue = [];
  let stream, context, timer, recording, sending = false, rateLimited = false, lastStatus;
  let published = false, playbackMuted = false;
  let talking=false, waitForPause=null, resumePlayback=null;
  function activity(value) {
    if (talking===value) return;
    talking=value;
    onActivity?.(value);
    if (!value) resumePlayback?.();
  }
  // A shared speaker can start synthesizing while a person is talking.
  // Hold only the prepared audio and release it as soon as that turn ends.
  function holdForTurn(setHeld) {
    if (signal.aborted || !talking) return;
    setHeld(true);
    const timer=setTimeout(()=>{
      // Noise can keep the detector active forever. Finish the real recording
      // before releasing the speaker, so it retains speech but no TTS echo.
      if (recording?.recorder.state==='recording') {
        try { recording.recorder.stop(); }
        catch (error) { onError(error); }
      }
      resume();
    },2200);
    function unsubscribe() {
      clearTimeout(timer);
      if (resumePlayback===resume) resumePlayback=null;
    }
    function resume() {
      if (resumePlayback!==resume) return;
      unsubscribe();
      setHeld(false);
    }
    resumePlayback=resume;
    return unsubscribe;
  }
  const setStatus = text => {
    if (text !== lastStatus) { lastStatus = text; onStatus(text); }
  };
  const cleanup = () => {
    clearInterval(timer);
    queue.length = 0;
    activity(false);
    if (recording?.recorder.state === 'recording') {
      recording.discard = true;
      recording.recorder.stop();
    }
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    context?.close().catch(() => {});
    context = null;
    if (published) {
      published = false;
      onStream?.(null);
      onLevel?.(0);
    }
  };
  if (signal.aborted) { cleanup(); return; }
  signal.addEventListener('abort', cleanup, {once:true});
  try {
    context = new AudioContext();
    stream = await openMicrophone(signal, context);
    signal.throwIfAborted();
    const measureSpeech=speechMeter(context,stream);
    let quietLevel = .003, repeatUntil = 0;
    const recentLevels=[];
    let lastSample=-Infinity, background=0;
    // A persistent fan or headset hiss can exceed the normal speech threshold.
    // Learn only from stable, consecutive samples, never from a single loud peak.
    function speechThreshold(now,level) {
      if (now-lastSample>250) recentLevels.length=0;
      lastSample=now;
      recentLevels.push(level);
      if (recentLevels.length>12) recentLevels.shift();
      if (level<background*.6) background*=.65;
      if (recentLevels.length===12) {
        const sorted=recentLevels.slice().sort((a,b)=>a-b);
        const low=sorted[2], high=sorted[9];
        if (high-low<=Math.max(.004,low*.35)) {
          background=Math.min(.24,low);
          // Do not transcribe a noise-only start as an utterance. Keep any
          // speech already observed, including the tail of a rotated recorder.
          if (recording?.hasVoice && !recording.continued && background>.006 &&
              recording.peak<=background*1.5 && now-recording.firstVoice<=1050) {
            recording.voicedFrames=0;
            recording.voiced=recording.hasVoice=false;
            activity(false);
          }
        }
      }
      // Once a turn starts, keep quieter final syllables without letting a
      // steady background reset the end-of-speech timer.
      if(recording?.hasVoice)return Math.max(background*1.4,Math.min(.016,Math.max(.0045,quietLevel*1.5)));
      return Math.max(background*1.6,Math.min(.025,Math.max(.007,quietLevel*2.5)));
    }
    const mic = stream.getAudioTracks?.()[0];
    mic?.addEventListener('ended', () => {
      if (!signal.aborted) onError(Error('Mikrofon uzildi. Qurilmani ulab, suhbatni qayta boshlang.'));
    }, {once:true});
    // Only local text-to-speech gates the shared microphone. Other callers
    // can speak simultaneously, with browser capture echo cancellation.
    function gatePlayback(busy) {
      if (!mic || !onStream) return;
      if (busy && mic.enabled) {
        playbackMuted = true;
        mic.enabled = false;
      } else if (!busy && playbackMuted) {
        playbackMuted = false;
        mic.enabled = true;
      }
    }
    if (onStream) gatePlayback(speakerBusy());
    published = true;
    onStream?.(stream);
    if (signal.aborted) return;

    function rejectTurn(group,message) {
      if (group.failed || signal.aborted) return;
      group.failed=true;
      (onTranscriptionError||onError)(message instanceof Error ? message : Error(message));
    }
    async function sendTurns() {
      if (sending) return;
      sending = true;
      try {
        while (queue.length && !signal.aborted) {
          const {audio,group,final,duration,queuedAt}=queue.shift();
          if (group.failed) continue;
          let text='';
          try {
            if (audio) {
              // Keep one ordered stream. A stalled short reply should not
              // occupy the full one-minute provider timeout ahead of others.
              const age=performance.now()-queuedAt;
              const timeout=Math.min(60000,12000+duration);
              text=(await withDeadline(
                active=>transcribeTurn(audio,active,()=>{rateLimited=true;},room),
                signal,Math.max(6000,timeout-age),
                'Nutq xizmati javob bermadi. Gapni qayta ayting.'
              )).trim();
            }
          } catch (error) {
            // A caption provider outage must not disconnect direct room audio.
            if (signal.aborted) return;
            rateLimited = false;
            rejectTurn(group,error);
            continue;
          }
          rateLimited = false;
          if (signal.aborted) return;
          if (group.failed) continue;
          if (text) group.text.push(text);
          else if (audio && (!final || group.text.length)) {
            rejectTurn(group,'Gapning bir qismi eshitilmadi. Gapni qayta ayting.');
            continue;
          }
          // A recording boundary is not a language boundary. Only the quiet
          // endpoint commits the entire successfully transcribed utterance.
          if (final) {
            if (group.text.length) onText(group.text.join(' '));
            else repeatUntil = performance.now()+2500;
          }
        }
      } catch (error) {
        if (!signal.aborted) onError(error);
      } finally {
        sending = false;
        rateLimited = false;
      }
    }
    function begin(now,previous) {
      const recorder = createRecorder(stream);
      const group=previous?.group || {text:[],started:now,failed:false};
      const turn = {recorder,group,started:now,lastVoice:previous?.lastVoice||0,hasVoice:!!previous,
        voicedFrames:0,peak:0,continued:!!previous,bytes:0}, chunks = [];
      recording = turn;
      recorder.ondataavailable = e => {
        if (!e.data.size || signal.aborted) return;
        turn.bytes+=e.data.size;
        if (turn.bytes<=maximumBytes) chunks.push(e.data);
        else turn.tooLarge=true;
        if (turn.bytes>=rotateBytes && recorder.state==='recording') {
          turn.more=turn.hasVoice;
          recorder.stop();
        }
      };
      recorder.onerror = () => {
        if (!signal.aborted) onError(Error('Jonli mikrofon yozuvi uzildi.'));
      };
      recorder.onstop = () => {
        recording = null;
        if (signal.aborted) return;
        if (!turn.more) activity(false);
        if (!turn.hasVoice || turn.discard) return;
        // A final slice can consist entirely of the silence after a long turn.
        const audio=turn.voiced ? new Blob(chunks,{type:recorder.mimeType||'audio/webm'}) : null;
        // Browser-dependent slice counts must not shorten the conversation.
        // Track elapsed speech across slices and bound pending uploads separately.
        const overTime=turn.more && performance.now()-group.started>=maximumTurnMs;
        if (group.failed || turn.tooLarge || (audio && audio.size<100) || overTime || queue.length>=4) {
          if (turn.more) waitForPause=performance.now();
          rejectTurn(group,turn.more
            ? 'Gap juda uzun yoki navbat to‘ldi. Bir zum to‘xtang va qisqaroq gaplar bilan takrorlang.'
            : 'Yozuv to‘liq saqlanmadi. Gapni qayta ayting.');
          return;
        }
        const queuedAt=performance.now();
        queue.push({audio,group,final:!turn.more,duration:queuedAt-turn.started,queuedAt});
        if (turn.more) {
          try { begin(performance.now(),turn); }
          catch (error) { group.failed=true;onError(error);return; }
        }
        void sendTurns();
      };
      recorder.start(500);
      turn.limit=sliceDuration(recorder,45000);
    }
    timer = setInterval(() => {
      if (signal.aborted) return;
      try {
        const busy = speakerBusy();
        gatePlayback(busy);
        if (busy) {
          onLevel?.(0);
          if (recording?.recorder.state === 'recording') {
            // Preserve a remote turn up to playback. On a shared device the
            // mic and loudspeaker sit together, so keep strict echo rejection.
            if (!room) recording.discard = true;
            recording.recorder.stop();
          }
          setStatus('Ishora ovozda aytilmoqda.');
          return;
        }
        const level=measureSpeech();
        onLevel?.(Math.min(1, Math.max(0, (level - quietLevel) * 8)));
        const now=performance.now();
        const threshold=speechThreshold(now,level);
        if (waitForPause!=null) {
          if (level>threshold) waitForPause=now;
          if (now-waitForPause<=850) {
            setStatus('Yangi gapni boshlashdan oldin bir zum to‘xtang.');
            return;
          }
          waitForPause=null;
          activity(false);
        }
        if (recording && recording.recorder.state !== 'recording') {
          recording.stoppedAt ??= performance.now();
          if (performance.now()-recording.stoppedAt>4000) onError(Error('Mikrofon yozuvi uzildi. Suhbatni qayta boshlang.'));
          return;
        }
        if (!recording && queue.length >= 4) {
          setStatus(room
            ? 'Jonli ovoz uzatilmoqda. Yangi gaplar hozircha matnga aylantirilmaydi.'
            : 'Mikrofon kutmoqda. Yozilgan gaplar matnga aylangach davom eting.');
          return;
        }
        if (!recording) begin(now);
        // Follow the room's noise floor. Requiring two loud samples avoids sending
        // clicks as speech while permitting a quieter voice on a laptop microphone.
        if (level > threshold) {
          recording.peak=Math.max(recording.peak,level);
          recording.voicedFrames++;
        } else {
          recording.voicedFrames=0;
          quietLevel += .06*(level-quietLevel);
        }
        if (recording.voicedFrames>=2 || (recording.hasVoice && level>threshold)) {
          if (!recording.hasVoice) recording.firstVoice=now;
          recording.hasVoice = true;
          recording.voiced = true;
          activity(true);
          recording.lastVoice = now;
          repeatUntil = 0;
        }
        if (recording.hasVoice) {
          const elapsed=now-recording.started;
          const turnMs=now-recording.group.started;
          setStatus(turnMs>=maximumTurnMs-15000
            ? 'Gapni yakunlash uchun bir zum to‘xtang. Yozuv chegarasiga yaqinlashdingiz.'
            : 'Ovoz eshitilmoqda…');
          const long=recording.continued || recording.lastVoice-recording.firstVoice>=2500;
          const noisy=background>.011 || recording.peak<threshold*1.8;
          const pause=long ? 720 : noisy ? 640 : 480;
          if (now-recording.lastVoice > pause) recording.recorder.stop();
          else if (turnMs>=maximumTurnMs || elapsed>=recording.limit) {
            recording.more=true;
            recording.recorder.stop();
          }
        } else {
          if (rateLimited) setStatus('Nutq xizmati band. Gaplar navbatda saqlanmoqda.');
          else if (now<repeatUntil) setStatus('Nutq aniq eshitilmadi. Yana bir bor ayting.');
          else setStatus(sending ? 'Avvalgi gap matnga aylantirilmoqda. So‘zlashni davom ettiring.' : 'Javobingizni ayting.');
          if (now-recording.started > 1500) recording.recorder.stop();
        }
      } catch (error) { onError(error); }
    }, 80);
    return holdForTurn;
  } catch (error) {
    signal.removeEventListener('abort', cleanup);
    cleanup();
    throw error;
  }
}
