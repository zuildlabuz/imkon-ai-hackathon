import {Euler, Quaternion, Vector3} from 'three';
import {sampleExpression} from './sign-expression.js';
import {idleBlink} from './sign-idle.js';
export {idleBlink};

const worldRotation=b=>b.getWorldQuaternion(new Quaternion());
const identity=new Quaternion();

function expressionAt(motion,time,breath) {
  const face={...sampleExpression(motion,time)};
  if(!motion){
    face.eyeBlinkLeft=face.eyeBlinkRight=idleBlink(time);
  }
  // The source has no lip landmarks. Use a relaxed expression rather
  // than speech visemes that could change the meaning of a signed word.
  const warmth=motion ? .32 : .74+breath*.034;
  if(!motion){
    face.browInnerUp=.085;
    face.browOuterUpLeft=.125;
    face.browOuterUpRight=.10;
    face.eyeSquintLeft=face.eyeSquintRight=.12*(1-face.eyeBlinkLeft);
  }
  face.mouthSmileLeft=warmth;
  face.mouthSmileRight=warmth*.93;
  face.cheekSquintLeft=face.cheekSquintRight=warmth*.29;
  face.mouthDimpleLeft=face.mouthDimpleRight=warmth*.24;
  return face;
}

// sampleExpression(null) includes every recorded channel at its neutral
// value. expressionAt also adds the channels used for the resting expression.
const driven=new Set(Object.keys(expressionAt(null,0,0)));

// Three expands even sparse GLB targets into one full GPU texture layer each.
// Compact only the renderer's private mesh, before its first GPU upload.
export function compactFacialMesh(mesh) {
  const {geometry,morphTargetDictionary:names,morphTargetInfluences:weights}=mesh;
  if (!names || !weights?.length) return;
  const keep=Object.entries(names).filter(([name,i])=>driven.has(name)||weights[i]!==0);
  if (!keep.length || keep.length===weights.length) return;
  for (const [key,attributes] of Object.entries(geometry.morphAttributes)) {
    geometry.morphAttributes[key]=keep.map(([,i])=>attributes[i]);
  }
  mesh.morphTargetDictionary=Object.fromEntries(keep.map(([name],i)=>[name,i]));
  mesh.morphTargetInfluences=keep.map(([,i])=>weights[i]);
}

// The head and its lashes have separate blend shapes. Drive them together,
// and sample from the exact same playback cursor as both hands.
export function createFacialRig(root) {
  const targets=[];
  root.traverse(node=>{
    const weights=node.morphTargetInfluences;
    if(!weights)return;
    for(const [name,index] of Object.entries(node.morphTargetDictionary)){
      targets.push({name,index,weights,start:weights[index]});
    }
  });
  const head=root.getObjectByName('Head'),chest=root.getObjectByName('Spine2');
  const headRest=worldRotation(head), restInverse=headRest.clone().invert();
  const rest=chest.position.clone();
  const up=chest.parent.worldToLocal(chest.getWorldPosition(new Vector3()).add(new Vector3(0,1,0))).sub(rest);
  const eyes=['LeftEye','RightEye'].map(key=>{
    const bone=root.getObjectByName(key);
    return {bone,neutral:worldRotation(bone)};
  });
  const gaze=new Quaternion(),compensate=new Quaternion(),euler=new Euler();
  let previous;
  return (motion,time=0,blend=1)=>{
    if(previous!==motion) {
      for(const t of targets)t.start=t.weights[t.index];
      previous=motion;
    }
    const breath=motion ? 0 : Math.sin(time*1.42);
    const face=expressionAt(motion,time,breath);
    for(const t of targets){
      const end=face[t.name]||0;
      t.weights[t.index]=t.start+(end-t.start)*blend;
    }
    // A very small chest rise at rest, in metres irrespective of FBX units.
    chest.position.copy(rest).addScaledVector(up,.0017*breath*blend);
    // Counter-rotate the eyeballs as the recorded head turns. Preserve
    // the original optical axes, including the slight convergence.
    head.getWorldQuaternion(compensate).invert().multiply(headRest).slerp(identity,.19);
    const glance=motion?0:Math.sin(time*.83)*.009+Math.sin(time*2.4)*.002;
    gaze.setFromEuler(euler.set(0,glance,0,'YXZ'));
    for(const eye of eyes){
      eye.bone.quaternion.copy(compensate).multiply(restInverse).multiply(gaze).multiply(eye.neutral);
    }
    // The renderer updates the complete scene once before drawing.
  };
}
