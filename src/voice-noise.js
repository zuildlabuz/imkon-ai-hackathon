// Compare 20 ms block energies. Only denoise when the quietest decile
// remains within ~10.5 dB of the loudest decile. Keep raw speech intact.
export function reduceSteadyNoise(samples){
  if(samples.length < 16000) return samples;
  const energy=new Float32Array(Math.floor(samples.length/320));
  for(let n=0;n<energy.length;n++){
    let sum=0;
    for(let i=n*320;i<(n+1)*320;i++) sum+=samples[i]*samples[i];
    energy[n]=sum;
  }
  energy.sort();
  const low=energy[Math.floor(energy.length*.1)], high=energy[Math.floor(energy.length*.9)];
  if(low<=.09*high) return samples;
  return suppress(samples);
}

const size=512, hop=size/2;
// 32 ms sine windows at 16 kHz with 50% overlap. The squared analysis
// and synthesis windows sum to one, including the padded edge frames.
const taper=Float32Array.from({length:size},(_,i)=>Math.sin(Math.PI*(i+.5)/size));
const cos=taper.map((_,i)=>Math.cos(2*Math.PI*i/size));
const sin=taper.map((_,i)=>Math.sin(2*Math.PI*i/size));
const reverse=Uint16Array.from(taper,(_,i)=>{
  let v=0;
  for(let j=1;j<size;j*=2) {v=(v<<1)|(i&1); i>>=1;}
  return v;
});
function fft(r,i,dir) {
  for(let a=0;a<size;a++) {
    const b=reverse[a];
    if (a<b) {
      const x=r[a],y=i[a]; r[a]=r[b]; r[b]=x; i[a]=i[b]; i[b]=y;
    }
  }
  for(let half=1;half<size;half*=2) {
    const step=size/(half*2);
    for(let base=0;base<size;base+=2*half) {
      for(let j=base,k=0;j<base+half;j++,k+=step) {
        const l=j+half, wr=cos[k], wi=sin[k]*dir;
        const x=wr*r[l]-wi*i[l],y=wr*i[l]+wi*r[l];
        r[l]=r[j]-x; i[l]=i[j]-y;
        r[j]+=x; i[j]+=y;
      }
    }
  }
}
function suppress(input) {
  const strength=1.5,floor=.32;
  const n=Math.ceil(input.length/hop)+1;
  const out=new Float32Array(input.length), times=Array.from({length:hop+1},()=>new Float32Array(n));
  const r=new Float32Array(size),i=new Float32Array(size);
  function frame(t) {
    const start=t*hop-hop;
    for(let j=0;j<size;j++)r[j]=(input[start+j]||0)*taper[j];
    i.fill(0); fft(r,i,-1);
  }
  for(let t=0;t<n;t++){
    frame(t);
    for(let j=0;j<=hop;j++) times[j][t]=r[j]**2+i[j]**2;
  }
  // Estimate each bin's noise power from its lower quintile. For a
  // stationary Gaussian signal, power in a frequency bin is exponential.
  const quantile=-Math.log(.8);
  const noise=Float32Array.from(times,x=>x.sort()[Math.floor(n*.2)]/quantile);
  const gain=new Float32Array(hop+1).fill(1),raw=new Float32Array(hop+1);
  for(let t=0;t<n;t++){
    frame(t);
    for(let j=0;j<=hop;j++) {
      const p=r[j]**2+i[j]**2;
      raw[j]=Math.max(floor,p/(p+strength*noise[j]+1e-20));
    }
    // Smooth over adjacent frequencies and time. Let speech onsets through
    // faster than the attenuation returns during pauses.
    for(let j=0;j<=hop;j++) {
      const v=.5*raw[j]+.25*(raw[j?j-1:0]+raw[j<hop?j+1:j]);
      gain[j]+=(v>gain[j] ? .75 : .45)*(v-gain[j]);
    }
    for(let j=0;j<size;j++) {
      const v=gain[j<=hop?j:size-j];r[j]*=v;i[j]*=v;
    }
    fft(r,i,1);
    const start=t*hop-hop;
    for(let j=Math.max(0,-start);j<size&&start+j<out.length;j++)out[start+j]+=taper[j]*r[j]/size;
  }
  return out;
}
