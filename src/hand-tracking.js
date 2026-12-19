// Match the raw, unmirrored image to Holistic's anatomical left/right slots.
// Only the CSS preview is mirrored. Never fabricate an unobserved hand.
const sides=['leftHandLandmarks','rightHandLandmarks'];
const classifications=['leftClassification','rightClassification'];
const finiteXY=p=>Number.isFinite(p?.x)&&Number.isFinite(p.y);

// The VIDEO task always supplies XYZ. File-based XY inputs may omit Z.
// An indexed loop also checks holes, which Array.every would skip.
export function validHand(points,requireZ=false) {
  if(points?.length!==21)return false;
  for(let i=0;i<21;i++){
    const p=points[i];
    if(!finiteXY(p) || ((requireZ || p.z!==undefined) && !Number.isFinite(p.z)))return false;
  }
  return true;
}

const maxDistance=.32;
function cost(hand,label,side,anchor,previous) {
  const expected=side===0?'Left':'Right';
  const confidence=label?.score;
  const mismatch=label?.categoryName!==expected && Number.isFinite(confidence) && confidence<=1;
  const penalty=mismatch?Math.max(0,confidence-.5)*.8:0;
  const key=sides[side], prior=previous?.[key]?.[0],p=hand[0];
  // A large jump saturates the motion cue. Prefer the body's wrist in
  // that case, but never clamp or replace the observed hand coordinates.
  if(finiteXY(prior)){
    const delta=Math.hypot(p.x-prior.x,p.y-prior.y);
    if(delta<maxDistance)return penalty+delta;
  }
  // Only pose visibility is meaningful: Tasks returns zero on hand points.
  const body=anchor[key]?.[0],pose=anchor.poseLandmarks?.[15+side];
  const wrist=finiteXY(body)?body:(pose?.visibility??1)>.5 && finiteXY(pose)?pose:null;
  if(wrist)return penalty+Math.min(maxDistance,Math.hypot(p.x-wrist.x,p.y-wrist.y));
  // An unobserved wrist should not beat a close prior with a zero cost.
  return penalty+(finiteXY(prior)?maxDistance:maxDistance/2);
}

export function attachHands(anchor,{landmarks,handedness},previous) {
  const frame={poseLandmarks:anchor.poseLandmarks,faceLandmarks:anchor.faceLandmarks,fast:true};
  // Keep original task indices, even if the first observation was corrupt.
  const a=validHand(landmarks?.[0],true),b=validHand(landmarks?.[1],true);
  if((!a && landmarks?.[0]) || (!b && landmarks?.[1]))frame.invalidHand=true;
  if(!a&&!b)return frame;
  const i=a?0:1,one=landmarks[i],two=a&&b?landmarks[1]:null;
  const label=handedness?.[i]?.[0],other=two&&handedness?.[1]?.[0];
  const left=cost(one,label,0,anchor,previous)+(two?cost(two,other,1,anchor,previous):0);
  const right=cost(one,label,1,anchor,previous)+(two?cost(two,other,0,anchor,previous):0);
  if(left===right && label?.categoryName!=='Left' && label?.categoryName!=='Right')return frame;
  const first=left===right ? Number(label.categoryName==='Right') : Number(right<left);
  frame[sides[first]]=one;
  frame[classifications[first]]=label;
  if(two){
    frame[sides[1-first]]=two;
    frame[classifications[1-first]]=other;
  }
  return frame;
}

// When Holistic can see two small hands but the stand-alone palm detector
// cannot, give it a tighter search area. It is still a single VIDEO pass,
// not a second attempt on the same pixels. Coordinates are in the current
// (possibly cropped) camera input, before the full-frame remap.
export function handRegion(anchor,width,height,previous) {
  if (!width || !height || !sides.every(side=>validHand(anchor?.[side]))) return null;
  let left=width,top=height,right=0,bottom=0;
  for (const side of sides) {
    for (const point of anchor[side]) {
      const x=point.x*width,y=point.y*height;
      left=Math.min(left,x); right=Math.max(right,x);
      top=Math.min(top,y); bottom=Math.max(bottom,y);
    }
  }
  // Don't chase a hand which is leaving the frame. Prefer a steady crop so
  // VIDEO tracking can reuse its previous palm locations between refreshes.
  if (left<0 || right>width || top<0 || bottom>height) return null;
  if (previous && previous.width===width && previous.height===height &&
    left>previous.x+previous.w*.12 && right<previous.x+previous.w*.88 &&
    top>previous.y+previous.h*.12 && bottom<previous.y+previous.h*.88) return previous;
  const pad=Math.max(width,height)*.16;
  const w=Math.min(width,Math.ceil(Math.max(width*.55,right-left+2*pad)));
  const h=Math.min(height,Math.ceil(Math.max(height*.6,bottom-top+2*pad)));
  if (Math.max(w,h)>.85*Math.max(width,height)) return null;
  const x=Math.max(0,Math.min(width-w,Math.round((left+right-w)/2)));
  const y=Math.max(0,Math.min(height-h,Math.round((top+bottom-h)/2)));
  return {x,y,w,h,width,height};
}

export function restoreHandRegion(observation,box) {
  if (!box) return observation;
  const {x,y,w,h,width,height}=box;
  for (const hand of observation.landmarks || []) {
    if (!validHand(hand,true)) continue;
    for (const point of hand) {
      point.x=(x+point.x*w)/width;
      point.y=(y+point.y*h)/height;
      point.z*=w/width;
    }
  }
  return observation;
}
