// Both local packs end each 65-point pose with exactly 14 MediaPipe eye
// and brow landmarks. They contain no lips, pupils or expression labels.
const tracks=new WeakMap();
const neutral=Object.freeze({
  eyeBlinkLeft:0,eyeBlinkRight:0,eyeWideLeft:0,eyeWideRight:0,
  eyeSquintLeft:0,eyeSquintRight:0,browDownLeft:0,browDownRight:0,
  browInnerUp:0,browOuterUpLeft:0,browOuterUpRight:0
});
const keys=Object.keys(neutral);
const clamp=x=>Math.max(0,Math.min(1,x));
function ramp(x,low,high) {
  const t=clamp((x-low)/(high-low));
  return t*t*(3-2*t);
}

// Measure along the perpendicular to the eye line. Correcting the 16:9
// coordinates first prevents head roll from becoming a one-sided brow lift.
function measure({points,width},index) {
  const start=index*width+51*3;
  const x=i=>points[start+3*i]/1024;
  const y=i=>-points[start+3*i+1]*9/(16*1024);
  const z=i=>points[start+3*i+2]/1024;
  const span=(a,b)=>Math.hypot(x(a)-x(b),y(a)-y(b),z(a)-z(b));
  const dx=x(5)-x(0),dy=y(5)-y(0);
  const distance=Math.hypot(dx,dy), right=span(0,1), left=span(4,5);
  if (!(distance>.10 && distance<.65 && dx>.5*distance &&
        right>.16*distance && left>.16*distance && right<.52*distance && left<.52*distance)) return null;
  const scale=distance*(left+right)/2;
  const height=i=>((y(i)-y(0))*dx-(x(i)-x(0))*dy)/scale;
  const r=(height(0)+height(1))/2,l=(height(4)+height(5))/2;
  const values=[
    height(2)-height(3),height(6)-height(7),
    (height(8)+height(9))/2-r,(height(11)+height(12))/2-l,
    height(10)-r,height(13)-l
  ];
  return values.every((v,i)=>i<2?v>=0 && v<.7:v>.15 && v<1.5)?values:null;
}

function prepare(motion) {
  const frames=Array.from({length:motion.frames},(_,i)=>measure(motion,i));
  const good=frames.filter(Boolean);
  if (good.length<3 || good.length<frames.length/2) return null;
  // Estimate resting dimensions on the same signer. The upper quartile
  // estimates open eyes despite a blink, the median rejects brow outliers.
  const base=good[0].map((_,k)=>{
    const values=good.map(row=>row[k]).sort((a,b)=>a-b);
    return values[Math.round((values.length-1)*(k<2 ? .75 : .5))];
  });
  if (base[0]<.1 || base[1]<.1) return null;
  return frames.map((frame,i)=>{
    if (!frame) return neutral;
    const before=frames[i-1]||frame,after=frames[i+1]||frame;
    const diff=frame.map((v,k)=>{
      // Shorter filter for eyelids so that one-frame closures survive the
      // 12.5 Hz source. Brow movements are slower and carry more jitter.
      const weight=k<2 ? .09 : .24;
      const value=v+(before[k]+after[k]-2*v)*weight;
      return k<2?1-value/base[k]:value-base[k];
    });
    const weights={browInnerUp:.57*ramp((diff[4]+diff[5])/2,.008,.15)};
    for (const [side,j] of [['Right',0],['Left',1]]) {
      // A simultaneous closure is more reliable than a single noisy lid.
      // The eye tracker leaves a residual gap even at maximum closure.
      const close=.78*diff[j]+.22*diff[1-j];
      const blink=ramp(close,.13,.46);
      weights['eyeBlink'+side]=blink;
      weights['eyeSquint'+side]=.18*ramp(close,.035,.22)*(1-blink);
      weights['eyeWide'+side]=.32*ramp(-close,.035,.18);
      weights['browOuterUp'+side]=.55*ramp(diff[2+j],.008,.11);
      weights['browDown'+side]=.48*ramp(-.55*diff[4+j]-.45*diff[2+j],.01,.125);
    }
    return weights;
  });
}

// Monotone Hermite tangents keep pauses and peaks while removing abrupt
// changes of speed between frames. No wall clock state, even on replay.
function tangent(a,b) {
  return a*b>0 ? 2*a*b/(a+b) : 0;
}

export function sampleExpression(motion,time=0) {
  if (!motion?.points || motion.width!==195 || !Number.isInteger(motion.frames) ||
      motion.frames<3 || motion.points.length!==motion.width*motion.frames ||
      !(motion.seconds>0) || !Number.isFinite(time)) return neutral;
  if (!tracks.has(motion)) tracks.set(motion,prepare(motion));
  const frames=tracks.get(motion);
  if (!frames) return neutral;
  const at=clamp(time/motion.seconds)*(frames.length-1);
  const i=Math.floor(at),t=at-i;
  const a=frames[i],b=frames[i+1];
  if (!t || !b) return {...a};
  const before=frames[i-1]||a,after=frames[i+2]||b;
  const result={};
  for (const k of keys) {
    const delta=b[k]-a[k];
    const incoming=tangent(a[k]-before[k],delta);
    const outgoing=tangent(delta,after[k]-b[k]);
    result[k]=clamp(a[k]+t*t*(3-2*t)*delta+t*(1-t)*((1-t)*incoming-t*outgoing));
  }
  return result;
}
