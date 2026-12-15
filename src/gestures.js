// Anatomical hand descriptions and a temporal greeting, not a sign-language dictionary.
export const gestureLabels={
 Open_Palm:'Ochiq kaft.', Closed_Fist:'Musht.',
 Thumb_Up:'Bosh barmoq yuqoriga ko‘tarilgan.', Thumb_Down:'Bosh barmoq pastga qaratilgan.',
 Pointing_Up:'Ko‘rsatkich barmoq yuqoriga ko‘tarilgan.', Victory:'Ikki barmoq ko‘tarilgan.',
 ILoveYou:'Bosh, ko‘rsatkich va jimjiloq barmoqlar ko‘tarilgan.',
 Wave:'Assalomu alaykum!'
};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,(a.z||0)-(b.z||0));
const angle=(a,b,c)=>{const u=[a.x-b.x,a.y-b.y,(a.z||0)-(b.z||0)],v=[c.x-b.x,c.y-b.y,(c.z||0)-(b.z||0)];const den=Math.hypot(...u)*Math.hypot(...v);return den?Math.acos(Math.max(-1,Math.min(1,u.reduce((s,x,i)=>s+x*v[i],0)/den)))*180/Math.PI:0;};
export function inspectHand(points){
 if(!Array.isArray(points)||points.length!==21||points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))return null;
 const span=Math.max(distance(points[0],points[9]),distance(points[5],points[17]));
 if(span<.025)return null;
 const fingers=[[5,6,7,8],[9,10,11,12],[13,14,15,16],[17,18,19,20]].map(([m,p,d,t])=>angle(points[m],points[p],points[t])>145&&distance(points[t],points[0])>distance(points[p],points[0])*1.12);
 const thumb=angle(points[2],points[3],points[4])>145&&distance(points[4],points[17])>distance(points[3],points[17])*1.12;
 return {span,fingers,thumb,extended:fingers.filter(Boolean).length,center:{x:[0,5,9,13,17].reduce((s,i)=>s+points[i].x,0)/5,y:[0,5,9,13,17].reduce((s,i)=>s+points[i].y,0)/5}};
}
export function classifyLandmarks(points){
 const hand=inspectHand(points);if(!hand)return null;const [index,middle,ring,pinky]=hand.fingers;
 let category=null;
 if(hand.extended===4)category='Open_Palm';
 else if(hand.extended===0){const dy=(points[4].y-points[2].y)/hand.span,dx=Math.abs(points[4].x-points[2].x)/hand.span;if(hand.thumb&&Math.abs(dy)>.3&&Math.abs(dy)>dx*.9)category=dy<0?'Thumb_Up':'Thumb_Down';else if(!hand.thumb)category='Closed_Fist';}
 else if(index&&middle&&!ring&&!pinky)category='Victory';
 else if(index&&!middle&&!ring&&!pinky)category='Pointing_Up';
 else if(index&&!middle&&!ring&&pinky&&hand.thumb)category='ILoveYou';
 return category?{category,score:.72,source:'landmarks'}:null;
}
export function createWaveDetector(){
 let history=[],lastWave=-Infinity;
 return (points,open,now)=>{
  const hand=inspectHand(points);
  if(!hand||!open){history=history.filter(p=>now-p.t<350);return {wave:false,moving:false};}
  if(history.length&&now-history.at(-1).t>450)history=[];
  history.push({x:hand.center.x,y:hand.center.y,span:hand.span,t:now});history=history.filter(p=>now-p.t<1900);
  const scale=history.reduce((s,p)=>s+p.span,0)/history.length;
  const xs=history.map(p=>p.x),ys=history.map(p=>p.y),range=(Math.max(...xs)-Math.min(...xs))/scale,vertical=(Math.max(...ys)-Math.min(...ys))/scale;
  // Ignore frame jitter: only changes after a meaningful fraction of a palm width count.
  let pivot=history[0].x,direction=0,reversals=0,lastTurn=history[0].t;
  for(const p of history){const dx=(p.x-pivot)/scale;if(Math.abs(dx)<.22)continue;const next=Math.sign(dx);if(direction&&next!==direction&&p.t-lastTurn>=100){reversals++;lastTurn=p.t;}direction=next;pivot=p.x;}
  const elapsed=now-history[0].t;
  const wave=history.length>=6&&elapsed>=650&&range>=.65&&range>vertical*1.1&&reversals>=2&&now-lastWave>3500;
  if(wave){lastWave=now;history=[];}
  const recent=history.filter(p=>now-p.t<450);const recentRange=recent.length?(Math.max(...recent.map(p=>p.x))-Math.min(...recent.map(p=>p.x)))/scale:0;
  return {wave,moving:recentRange>.2};
 };
}
export function createGestureGate(){
 let name='',since=0,lastName='',lastSpoken=-Infinity,absentSince=null;
 return (category,score,now)=>{
  if(!gestureLabels[category]||score<.65){name='';if(absentSince===null)absentSince=now;if(now-absentSince>1200)lastName='';return null;}
  absentSince=null;
  if(category==='Wave'){if(now-lastSpoken<1800)return null;lastName=category;lastSpoken=now;name='';return gestureLabels.Wave;}
  if(category!==name){name=category;since=now;return null;}
  const hold=category==='Open_Palm'?1100:500;
  if(now-since<hold||now-lastSpoken<2500||lastName===name)return null;
  lastSpoken=now;lastName=name;return gestureLabels[name];
 };
}
export function createHandInterpreter(){
 const detectors=new Map(),gate=createGestureGate();
 return (result,now)=>{
  const hands=result.landmarks||[];let best=null;let moving=false;
  for(let i=0;i<hands.length;i++){
   const points=hands[i],geometry=classifyLandmarks(points),hand=inspectHand(points),raw=result.gestures?.[i]?.[0];
   const candidate=raw&&gestureLabels[raw.categoryName]&&raw.score>=.65?{category:raw.categoryName,score:raw.score,source:'model'}:geometry;
   const key=result.handedness?.[i]?.[0]?.categoryName||String(i);if(!detectors.has(key))detectors.set(key,createWaveDetector());
   const motion=detectors.get(key)(points,(hand?.extended>=3)||(candidate?.category==='Open_Palm'),now);moving ||= motion.moving;
   if(motion.wave){best={category:'Wave',score:.9,source:'motion'};break;}
   if(candidate&&(!best||candidate.score>best.score))best=candidate;
  }
  if(!hands.length)for(const detector of detectors.values())detector(null,false,now);
  const event=gate(best?.category==='Open_Palm'&&moving?null:best?.category,best?.score||0,now);
  return {handCount:hands.length,candidate:best?{...best,label:gestureLabels[best.category]}:null,event,moving};
 };
}

// Official MediaPipe task ZIPs may start with zero-byte alignment padding.
export function isTaskBundle(bytes){return !!bytes&&bytes.length>1000000&&bytes.slice(0,16).some((b,i,head)=>b===0x50&&head[i+1]===0x4b&&head[i+2]===3&&head[i+3]===4);}
