// A silent tap on the locally processed microphone. Batch render quanta to
// keep postMessage traffic down. Nothing here is routed to a loudspeaker.
class ImkonPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer=new Float32Array(Math.round(sampleRate*.016));
    this.used=0;
  }
  process([input]) {
    const mono=input[0];
    if (mono) {
      for (let i=0;i<mono.length;) {
        const n=Math.min(mono.length-i,this.buffer.length-this.used);
        this.buffer.set(mono.subarray(i,i+n),this.used);
        this.used+=n;
        i+=n;
        if (this.used===this.buffer.length) {
          const packet=this.buffer;
          this.buffer=new Float32Array(packet.length);
          this.used=0;
          this.port.postMessage(packet,[packet.buffer]);
        }
      }
    }
    return true;
  }
}
registerProcessor('imkon-pcm',ImkonPcmCapture);
