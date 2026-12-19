// Read the opt-in once, before joining a room replaces the query string.
// Never send microphone data, recognized text or room details to the console.
function enabled() {
  if (typeof location==='undefined' || !['localhost','127.0.0.1','[::1]'].includes(location.hostname)) return false;
  const params=new URLSearchParams(location.search);
  return params.get('speechDebug')==='1' || params.get('cameraDebug')==='1';
}

function log(event,metrics) {
  console.info('[Imkon speech]',event,JSON.stringify(metrics));
}
const level=value=>Math.round(value*100000)/100000;
const ms=value=>Math.max(0,Math.round(value));

export const speechTrace=enabled() ? {
  ready(rate,pcm,local) {
    log('ready',{sampleRate:rate,capture:pcm?'pcm':'recorder',local});
  },
  start(peak,background,threshold,neural) {
    log('start',{peak:level(peak),background:level(background),
      [neural?'speechProbabilityThreshold':'threshold']:level(threshold)});
  },
  end(turn,audio,background,now,queued,closing) {
    const metrics={
      peak:level(turn.peak),background:level(background),pauseMs:ms(now-turn.lastVoice),
      durationMs:ms(now-turn.started),queued,continued:turn.continued,
      reason:closing?'mic-off':turn.more?'rotation':'stop'
    };
    if (turn.detector) {
      metrics.detector=turn.detector;
      metrics.startMs=ms(turn.firstVoice??turn.started);
      metrics.endMs=ms(turn.lastVoice);
      if (turn.maxProbability) metrics.maxSpeechProbability=level(turn.maxProbability);
    }
    if (audio?.samples) {
      let max=0,nearClip=0;
      for (let i=0;i<audio.samples.length;i++) {
        const v=Math.abs(audio.samples[i]);
        max=Math.max(max,v);
        if (v>=.99) nearClip++;
      }
      metrics.durationMs=ms(audio.samples.length*1000/audio.sampleRate);
      metrics.samplePeak=level(max);
      metrics.nearClipSamples=nearClip;
    }
    log('end',metrics);
    return metrics;
  },
  result(words,queuedAt,wait,final) {
    const total=performance.now()-queuedAt;
    const metrics={words,queueMs:ms(wait),recognitionMs:ms(total-wait),totalMs:ms(total),final};
    log('result',metrics);
    return metrics;
  },
  dropped(reason) {log('dropped',{reason});}
} : null;
