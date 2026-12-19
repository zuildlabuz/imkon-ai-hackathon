import {withDeadline} from './with-deadline.js';

// A short rolling lead-in retains soft consonants while waiting for the
// voice gate. Once speech begins, retain all samples until the real pause.
export function pcmRecorder(rate) {
  const packets=[];
  let length=0;
  return {
    state:'inactive',
    start(){this.state='recording';},
    push(packet) {
      if (this.state!=='recording') return;
      if (length+packet.length>rate*48) {
        this.state='inactive';
        this.onerror();
        return;
      }
      packets.push(packet);
      length+=packet.length;
    },
    keepLeadIn() {
      while (packets.length && length-packets[0].length>=rate*.4) length-=packets.shift().length;
    },
    stop() {
      if (this.state!=='recording') return;
      this.state='inactive';
      this.onstop();
    },
    pcm() {
      const samples=new Float32Array(length);
      let offset=0;
      for (const packet of packets) {
        samples.set(packet,offset);
        offset+=packet.length;
      }
      packets.length=length=0;
      return {samples,sampleRate:rate,size:samples.byteLength};
    }
  };
}

// Keep the browser recorder as a fallback on devices without AudioWorklet.
// The worklet shares the microphone's existing echo and noise processing.
export async function preparePcm(context,signal) {
  if (!context?.audioWorklet || !window.AudioWorkletNode) return false;
  try {
    await withDeadline(()=>context.audioWorklet.addModule('/voice/pcm.js'),signal,1800,'AudioWorklet');
    return true;
  } catch { return false; }
}

export function attachPcm(context,stream,onPacket) {
  let source,node,current,failed=false;
  const close=()=>{
    if (node) node.port.onmessage=null;
    source?.disconnect();
    node?.disconnect();
    node?.port.close();
    current=null;
  };
  try {
    source=context.createMediaStreamSource(stream);
    node=new AudioWorkletNode(context,'imkon-pcm',{
      channelCount:1,channelCountMode:'explicit',numberOfOutputs:1,outputChannelCount:[1]
    });
    node.port.onmessage=({data})=>onPacket(data);
    node.onprocessorerror=()=>{
      failed=true;
      const active=current;
      close();
      if (active?.state==='recording') active.onerror();
    };
    source.connect(node);
    node.connect(context.destination);
    return {
      close,
      recorder() {
        if (failed) return null;
        current=pcmRecorder(context.sampleRate);
        return current;
      }
    };
  } catch {
    close();
    return null;
  }
}

export async function mono16k({samples,sampleRate},Offline) {
  if (sampleRate===16000) return samples;
  const output=new Offline(1,Math.ceil(samples.length*16000/sampleRate),16000);
  const buffer=output.createBuffer(1,samples.length,sampleRate);
  buffer.copyToChannel(samples,0);
  const source=output.createBufferSource();
  source.buffer=buffer;
  source.connect(output.destination);
  source.start();
  return (await output.startRendering()).getChannelData(0).slice();
}
