// The task labels assume mirrored input. Only the CSS preview is mirrored.
// Prefer a confident anatomical label, then a nearby observed wrist when
// fingers overlap. Never duplicate a detection to fill a missing hand.
export function attachHands(anchor,{landmarks=[],handedness=[]},previous) {
  const frame={poseLandmarks:anchor.poseLandmarks,faceLandmarks:anchor.faceLandmarks,fast:true};
  const sides=['leftHandLandmarks','rightHandLandmarks'];
  const score=(hand,index,side)=>{
    const label=handedness[index]?.[0];
    const expected=side===0?'Right':'Left';
    let cost=label?.categoryName===expected?0:Math.max(0,(label?.score??.5)-.5)*.8;
    const wrist=previous?.[sides[side]]?.[0] || anchor[sides[side]]?.[0] || anchor.poseLandmarks?.[15+side];
    if(wrist && (wrist.visibility??1)>.5)cost+=Math.min(.32,Math.hypot(hand[0].x-wrist.x,hand[0].y-wrist.y));
    return cost;
  };
  const [one,two]=landmarks;
  if(!one)return frame;
  const left=score(one,0,0)+(two?score(two,1,1):0);
  const right=score(one,0,1)+(two?score(two,1,0):0);
  const first=left<right?0:1;
  frame[sides[first]]=one;
  if(two)frame[sides[1-first]]=two;
  return frame;
}
