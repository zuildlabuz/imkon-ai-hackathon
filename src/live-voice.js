import {speechTrace} from './speech-diagnostics.js';
import {voiceGate,frameLevel} from './voice-gate.js';
import {preparePcm,attachPcm} from './voice-pcm.js';
import {localAsr,tinyAsr} from './tinyasr.js';
import {transcribeSegment,finalizeTranscript} from './backend.js';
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
      // Warm up in parallel with speech, after microphone permission.
      if (localAsr) void tinyAsr.prepare().catch(()=>{}); // Retry on the first turn.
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
  try { return new MediaRecorder(stream,{...options,audioBitsPerSecond:localAsr ? 64000 : 32000}); }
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
    try { return await transcribeSegment(blob,signal,room); }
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
  // FFT lengths are powers of two. At 44.1 and 48 kHz the full window
  // exceeds the 80 ms poll interval and one click can count as two onsets.
  const recent=rate ? samples.subarray(-Math.max(1,Math.floor(rate*.075))) : samples;
  const spectrum=rate && analyser.getFloatFrequencyData ? new Float32Array(analyser.frequencyBinCount) : null;
  const low=Math.ceil(120*analyser.fftSize/rate), high=Math.floor(6800*analyser.fftSize/rate);
  return active=>{
    if (floats) analyser.getFloatTimeDomainData(samples);
    else analyser.getByteTimeDomainData(samples);
    let sum=0, peak=0;
    for (const x of recent) {
      const value=floats ? x : (x-128)/128;
      sum+=value*value;
      peak=Math.max(peak,Math.abs(value));
    }
    // Two separate sub-millisecond clicks can still land in adjacent polls.
    // Ignore only the spikes when testing onset, retaining underlying speech.
    let rms=Math.sqrt(sum/recent.length);
    if (!active && peak>.1 && peak>12*rms) {
      sum=0;
      for (const x of recent) {
        const value=floats ? x : (x-128)/128;
        if (Math.abs(value)<peak*.2) sum+=value*value;
      }
      rms=Math.sqrt(sum/recent.length);
    }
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
  let stream, context, tap, gate, timer, recording, sending = false, rateLimited = false, lastStatus;
  let published = false, playbackMuted = false, closing=false, finishPromise, drained;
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
    let timer=setTimeout(check,2200);
    function check() {
      // Keep waiting while the neural detector hears an actual speaker.
      // The energy fallback and stalled microphones still release playback.
      if (recording?.detector==='silero' && performance.now()-recording.lastConfirmed<950) {
        timer=setTimeout(check,500);
        return;
      }
      if (recording?.recorder.state==='recording') {
        try { recording.recorder.stop(); }
        catch (error) { onError(error); }
      }
      resume();
    }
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
  // Mic off finalizes accepted speech. Abort (navigation, disconnect or
  // cancellation) must also drop queued turns and any late recorder events.
  function releaseCapture(discard) {
    gate?.close(!discard);
    closing=true;
    clearInterval(timer);
    if (discard) queue.length=0;
    if (recording) {
      recording.more=false;
      if (discard) recording.discard=true;
      if (recording.recorder.state==='recording') {
        try { recording.recorder.stop(); }
        catch { recording.discard=true; }
      }
    }
    activity(false);
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    tap?.close();
    tap=null;
    context?.close().catch(() => {});
    context = null;
    if (published) {
      published = false;
      onStream?.(null);
      onLevel?.(0);
    }
  }
  const cleanup=()=>releaseCapture(true);
  async function finishCapture() {
    if (signal.aborted) return;
    const stopped=recording && new Promise(resolve=>{recording.stopped=resolve;});
    releaseCapture(false);
    try {
      // MediaRecorder delivers its final data and stop event asynchronously.
      if (stopped) await withDeadline(()=>stopped,signal,4000,'Mikrofon yozuvini yakunlab bo‘lmadi.');
      if (sending) await new Promise(resolve=>{drained=resolve;});
    } catch (error) {
      if (!signal.aborted) onError(error);
    }
  }
  if (signal.aborted) { cleanup(); return; }
  signal.addEventListener('abort', cleanup, {once:true});
  try {
    context = new AudioContext();
    const preparing=localAsr && preparePcm(context,signal);
    stream = await openMicrophone(signal, context);
    if (preparing && await preparing && !signal.aborted) tap=attachPcm(context,stream,packet);
    signal.throwIfAborted();
    speechTrace?.ready(context.sampleRate,!!tap,localAsr);
    const measureSpeech=!tap && speechMeter(context,stream);
    const rate=context.sampleRate;
    // Use the audio clock for PCM. A busy UI thread may deliver many packets
    // in a burst, so wall time is only useful for queue and inference timings.
    let samplesSeen=0,muted=false,lastMeter=-Infinity;
    const nowMs=()=>tap ? samplesSeen*1000/rate : performance.now();
    // The lossless tap and Silero can distinguish soft speech in a quiet
    // room. In noise the recent noise floor takes precedence over these minima.
    const minimum=tap ? {start:.0004,end:.00022,spread:.00015,noise:.0003}
                      : {start:.007,end:.0045,spread:.004,noise:.006};
    let quietLevel = tap ? .0003 : .003, repeatUntil = 0;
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
        if (high-low<=Math.max(minimum.spread,low*.35)) {
          background=Math.min(.24,low);
          // Do not transcribe a noise-only start as an utterance. Keep any
          // speech already observed, including the tail of a rotated recorder.
          if (recording?.hasVoice && !recording.continued && background>minimum.noise &&
              recording.peak<=background*1.5 && now-recording.firstVoice<=1050) {
            speechTrace?.dropped('noise');
            recording.voicedFrames=recording.peak=0;
            recording.voiced=recording.hasVoice=false;
            activity(false);
          }
        }
      }
      // Once a turn starts, keep quieter final syllables without letting a
      // steady background reset the end-of-speech timer.
      if(recording?.hasVoice)return Math.max(background*1.4,Math.min(.016,Math.max(minimum.end,quietLevel*1.5)));
      return Math.max(background*1.6,Math.min(.025,Math.max(minimum.start,quietLevel*2.5)));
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
          const {audio,group,final,duration,queuedAt,metrics}=queue.shift();
          if (group.failed) continue;
          let text='';
          try {
            if (audio) {
              // Keep one ordered stream. A stalled short reply should not
              // occupy the full one-minute provider timeout ahead of others.
              const age=performance.now()-queuedAt;
              const timeout=localAsr && tinyAsr.isLoading() ? 60000 : Math.min(60000,12000+duration);
              text=(await withDeadline(
                active=>transcribeTurn(audio,active,()=>{rateLimited=true;},room),
                signal,Math.max(6000,timeout-age),
                'Nutq xizmati javob bermadi. Gapni qayta ayting.'
              )).trim();
              if (metrics && !signal.aborted) {
                const timing=speechTrace.result(text ? text.split(/\s+/u).length : 0,queuedAt,age,final);
                (group.diagnostics??=[]).push({...metrics,...timing});
              }
            }
          } catch (error) {
            // A caption provider outage must not disconnect direct room audio.
            if (signal.aborted) return;
            rateLimited = false;
            speechTrace?.dropped('recognition-error');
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
            if (group.text.length) {
              const raw=group.text.join(' ');
              onText(finalizeTranscript(raw),group.diagnostics,speechTrace ? raw : undefined);
            } else repeatUntil = performance.now()+2500;
          }
        }
      } catch (error) {
        if (!signal.aborted) onError(error);
      } finally {
        sending = false;
        rateLimited = false;
        drained?.();
      }
    }
    function begin(now,previous) {
      const recorder = tap?.recorder() || createRecorder(stream);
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
        turn.stopped?.();
        if (signal.aborted) return;
        if (!turn.more) activity(false);
        if (turn.discard && turn.hasVoice) speechTrace?.dropped('playback');
        if (!turn.hasVoice || turn.discard) return;
        // A final slice can consist entirely of the silence after a long turn.
        const audio=turn.voiced ? (recorder.pcm?.() ?? new Blob(chunks,{type:recorder.mimeType||'audio/webm'})) : null;
        // Browser-dependent slice counts must not shorten the conversation.
        // Track elapsed speech across slices and bound pending uploads separately.
        const end=nowMs();
        const overTime=turn.more && end-group.started>=maximumTurnMs;
        if (group.failed || turn.tooLarge || (audio && audio.size<100) || overTime || queue.length>=4) {
          speechTrace?.dropped(overTime?'turn-limit':queue.length>=4?'queue-full':'incomplete');
          if (turn.more) waitForPause=nowMs();
          rejectTurn(group,turn.more
            ? 'Gap juda uzun yoki navbat to‘ldi. Bir zum to‘xtang va qisqaroq gaplar bilan takrorlang.'
            : 'Yozuv to‘liq saqlanmadi. Gapni qayta ayting.');
          return;
        }
        const queuedAt=performance.now();
        const metrics=speechTrace?.end(turn,audio,background,end,queue.length,closing);
        queue.push({audio,group,final:!turn.more,duration:end-turn.started,queuedAt,metrics});
        if (turn.more) {
          try { begin(end,turn); }
          catch (error) { group.failed=true;onError(error);return; }
        }
        // Rearm the tap before the next level poll. There can be speech in
        // the 80 ms immediately after a pause. Keep playback and teardown gated.
        if (!turn.more && recorder.pcm && !closing && !speakerBusy() && queue.length<4) {
          begin(end);
        }
        void sendTurns();
      };
      recorder.start(500);
      turn.limit=sliceDuration(recorder,45000);
    }
    function packet(data) {
      if (closing || signal.aborted) return;
      // Drop audio immediately during local playback, including the VAD's
      // pending context. A late posterior must never rearm the microphone.
      if (speakerBusy()) {
        if (!muted) { muted=true;gate.reset();tick(); }
        return;
      }
      if (muted) { muted=false;gatePlayback(false); }
      gate.push(data);
    }
    function tick(samples,probability) {
      if (signal.aborted || closing) return;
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
        if (samples) samplesSeen+=samples.length;
        const now=nowMs();
        const level=samples ? frameLevel(samples) : measureSpeech(recording?.hasVoice);
        if (now-lastMeter>=75) {
          onLevel?.(Math.min(1, Math.max(0, (level - quietLevel) * 8)));
          lastMeter=now;
        }
        const neural=probability!=null;
        // A soft sound may be speech. Let Silero decide, and measure ambient
        // energy only on frames the model considers non-speech.
        if (neural && probability<.1) background+=.06*(level-background);
        const continuing=recording?.hasVoice && now-recording.lastVoice<180;
        const threshold=neural ? (continuing ? .24 : .46) : speechThreshold(now,level);
        const evidence=neural ? probability>=threshold && level>.00006 : level>threshold;
        if (waitForPause!=null) {
          if (evidence) waitForPause=now;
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
        if (samples) recording.recorder.push(samples);
        if (evidence) {
          recording.peak=Math.max(recording.peak,level);
          recording.voicedFrames++;
        } else {
          recording.voicedFrames=0;
          // A rejected impulse must not defeat the next noise-floor check.
          if (!recording.hasVoice) recording.peak=0;
          quietLevel += .06*(level-quietLevel);
        }
        // Confirm both the onset and a resumption after a pause. An isolated
        // click cannot keep the end timer alive while the speaker is silent.
        const needed=neural ? 3 : samples ? 4 : 2;
        const continuous=recording.hasVoice && (samples
          ? now-recording.lastVoice<=50
          : recording.continued && !recording.voiced);
        if (evidence && (recording.voicedFrames>=needed || continuous)) {
          if (!recording.hasVoice) {
            recording.firstVoice=samples ? now-needed*samples.length*1000/rate : now;
            speechTrace?.start(recording.peak,background,threshold,neural);
          }
          if (samples) {
            recording.detector=neural || recording.maxProbability ? 'silero' : 'energy';
            if (neural) recording.lastConfirmed=performance.now();
            recording.maxProbability=Math.max(recording.maxProbability||0,probability||0);
          }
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
          const noisy=!neural && (background>.011 || recording.peak<threshold*1.8);
          const pause=neural ? (long ? 736 : 640) : long ? 720 : noisy ? 640 : 480;
          // Give a word that starts right at the deadline time to confirm.
          const confirming=samples && recording.voicedFrames>0 && recording.voicedFrames<needed;
          if (now-recording.lastVoice>pause && !confirming) recording.recorder.stop();
          else if (turnMs>=maximumTurnMs || elapsed>=recording.limit) {
            recording.more=true;
            recording.recorder.stop();
          }
        } else {
          if (rateLimited) setStatus('Nutq xizmati band. Gaplar navbatda saqlanmoqda.');
          else if (localAsr && tinyAsr.isLoading()) setStatus('TinyASR yuklanmoqda. Gapirishingiz mumkin.');
          else if (performance.now()<repeatUntil) setStatus('Nutq aniq eshitilmadi. Yana bir bor ayting.');
          else setStatus(sending ? 'Avvalgi gap matnga aylantirilmoqda. So‘zlashni davom ettiring.' : 'Javobingizni ayting.');
          // Carry quiet initial consonants through onset confirmation.
          if (recording.recorder.keepLeadIn) {
            recording.recorder.keepLeadIn();
            recording.group.started=recording.started=now;
          } else if (!recording.voicedFrames && now-recording.started > 1500) recording.recorder.stop();
        }
      } catch (error) { onError(error); }
    }
    if (tap) {
      gate=voiceGate(rate,tick);
      if (!speakerBusy()) begin(nowMs());
    } else timer=setInterval(tick,80);
    return {holdForTurn,finish:()=>finishPromise??=finishCapture()};
  } catch (error) {
    signal.removeEventListener('abort', cleanup);
    cleanup();
    throw error;
  }
}
