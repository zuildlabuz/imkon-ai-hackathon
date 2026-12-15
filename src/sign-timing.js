// Convert the dictionary's demonstration cadence to a conversation cadence.
// All offsets are in the original clip's seconds. Both renderers and the face
// sample that same clock. The recordings used to verify signing stay intact.
const hands=[9,30], tips=[0,4,8,12,16,20];
const yScale=9/(16*1024); // shoulder widths, corrected for the 16:9 capture

function tracked(p,i) {
  return p[i]!==0 || p[i+1]!==0 || p[i+2]!==0;
}

function wristHeight({points,width},frame) {
  let height=-Infinity;
  for(const hand of hands){
    const i=frame*width+hand*3;
    if(tracked(points,i))height=Math.max(height,-points[i+1]*yScale);
  }
  return height;
}

function movement({points:p,width},a,b) {
  let max=0;
  for(const hand of hands){
    const i=a*width+hand*3,j=b*width+hand*3;
    if(tracked(p,i)!==tracked(p,j))return 1;
    if(!tracked(p,i))continue;
    for(const tip of tips){
      const k=tip*3;
      max=Math.max(max,Math.hypot((p[i+k]-p[j+k])/1024,(p[i+k+1]-p[j+k+1])*yScale));
    }
  }
  return max;
}

function letterRange(data,release) {
  // Each alphabet example includes raising and lowering the wrist. Transition
  // between the raised shapes, keeping moving letters (e.g. Z) in motion.
  const heights=Array.from({length:data.frames},(_,i)=>wristHeight(data,i));
  const raised=heights.filter(y=>y>-.66).sort((a,b)=>a-b);
  if(raised.length<5)return [0,data.frames-1];
  const limit=Math.max(-.66,raised[Math.floor(raised.length/2)]-.145);
  const start=heights.findIndex(y=>y>=limit);
  let end=heights.findLastIndex(y=>y>=limit);
  if(end-start<4)return [0,data.frames-1];
  // Make two identical letters distinguishable with a small recorded release.
  if(release)while(end<heights.length-1 && heights[end+1]>limit-.22)end++;
  return [start,end];
}

function wordRange(data) {
  const last=data.frames-1;
  // Only skip low, near-stationary edges. Retain a margin around the
  // gesture and leave raised starts, internal holds and low signs intact.
  if(data.seconds<1.3)return [0,last];
  const heights=Array.from({length:data.frames},(_,i)=>wristHeight(data,i));
  if(!heights.some(y=>y>-.6))return [0,last];
  function edge(i,dir) {
    let j=i;
    while(j>=0 && j<=last && heights[j]<-.72 && movement(data,i,j)<.18)j+=dir;
    return i+dir*Math.max(0,Math.abs(j-i)-1);
  }
  const start=edge(0,1),end=edge(last,-1);
  return end-start>=5 ? [start,end] : [0,last];
}

export const restTime=.24;

export function transitionTime(step,index) {
  if(index===0)return .22;
  if(step.kind==='letter')return !step.first ? .115 : .18;
  return step.initial ? .23 : .16;
}

export function clipTiming(data,step,next) {
  const letter=step.kind==='letter';
  const repeated=letter && next?.kind==='letter' && next.entry===step.entry;
  const [a,b]=letter ? letterRange(data,repeated) : wordRange(data);
  const dt=data.seconds/(data.frames-1);
  const start=a*dt, end=b===data.frames-1 ? data.seconds : b*dt;
  const span=end-start;
  // Give active wrist and fingertip paths more time than static holds.
  let active=0;
  const weights=[];
  for(let i=a+1;i<=b;i++){
    const distance=movement(data,i-1,i);
    if(distance>.055)active+=dt;
    weights.push(1+Math.min(distance/.16,1)*(letter ? 3 : .65));
  }
  // Preserve short natural signs. Compress spare holds in long demonstrations
  // a little, while giving dense finger paths and clause endings more time.
  const emphasis=step.boundary==='sentence' ? .12 : step.boundary ? .07 : 0;
  const duration=letter
    ? Math.min(.62,Math.max(.31,.18+.23*active+.05*span))+(repeated ? .07 : 0)
    : Math.min(span,Math.max(1.04,span*(.69+emphasis)+.2*active));
  const pause=!next || letter ? 0 : step.boundary==='sentence' ? .25 :
    step.boundary==='pause' ? .14 : step.entry && next.entry===step.entry ? .1 : 0;
  // Ease rate changes over neighbouring samples. Every interval retains
  // positive time, including holds that distinguish two signs.
  const clock=[0];
  for(let i=0;i<weights.length;i++){
    const w=weights[i];
    clock.push(clock[i]+((weights[i-1]??w)+2*w+(weights[i+1]??w))/4);
  }
  return {start,end,duration,pause,clock};
}

export function sourceTime({start,end,clock,duration},elapsed) {
  if(elapsed<=0)return start;
  if(elapsed>=duration)return end;
  const last=clock.length-1, target=elapsed/duration*clock[last];
  let lo=0,hi=last;
  while(hi-lo>1){
    const mid=(lo+hi)>>1;
    if(clock[mid]>target)hi=mid;
    else lo=mid;
  }
  const fraction=(target-clock[lo])/(clock[hi]-clock[lo]);
  return start+(end-start)*(lo+fraction)/last;
}
