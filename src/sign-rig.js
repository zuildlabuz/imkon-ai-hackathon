import {Euler, MathUtils, Matrix4, Quaternion, Vector3} from 'three';

const {clamp} = MathUtils;
const xAxis = new Vector3(1,0,0);
const yAxis = new Vector3(0,1,0);
const zAxis = new Vector3(0,0,1);
const digits = ['Thumb','Index','Middle','Ring','Pinky'];
const position = bone => bone.getWorldPosition(new Vector3());
const rotation = bone => bone.getWorldQuaternion(new Quaternion());
const difference = (a,b) => new Vector3().subVectors(a,b);
const relative = (parent,child) => parent.clone().invert().multiply(child);
const align = (a,b) => new Quaternion().setFromUnitVectors(a,b);
const turn = (axis,angle) => new Quaternion().setFromAxisAngle(axis,angle);

// An orthogonal basis with +X down the bone and +Y toward the second vector.
// For a hand these are wrist-to-middle and little-to-index, respectively.
function basis(direction, hint) {
  const x = direction.clone().normalize();
  const z = new Vector3().crossVectors(x,hint);
  if (z.lengthSq()<1e-10) z.crossVectors(x,Math.abs(x.y)<.9 ? yAxis : zAxis);
  z.normalize();
  const y = new Vector3().crossVectors(z,x);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x,y,z));
}

// Source landmarks use image-normalized coordinates from a 16:9 view.
// Pose depth is relative to the hips, but each hand's depth starts at its wrist.
function framePoints(motion,index) {
  const offset = index*motion.width;
  return Array.from({length:65},(_,i) => {
    const j=offset+i*3;
    return new Vector3(motion.points[j],-motion.points[j+1]*9/16,-motion.points[j+2]).multiplyScalar(1/1024);
  });
}

// Bridge only short, bracketed tracking losses. A missing hand at an endpoint
// or through a long section cannot be inferred from the other hand.
function captureFrames(motion) {
  const frames=Array.from({length:motion.frames},(_,i)=>framePoints(motion,i));
  const maxGap=Math.min(4,Math.max(1,Math.floor(.18*motion.frames/motion.seconds)));
  function bridge(wrist,start,count,tracked) {
    let last=-1;
    for (let i=0;i<frames.length;i++) {
      if (!tracked(frames[i])) continue;
      if (last>=0 && i-last-1<=maxGap) {
        const a=frames[last], b=frames[i];
        for (let f=last+1;f<i;f++) {
          const t=(f-last)/(i-last), points=frames[f];
          // A briefly occluded digit should follow its still-visible wrist.
          const shift=start!==wrist && points[wrist].clone().sub(a[wrist].clone().lerp(b[wrist],t));
          for (let j=start;j<start+count;j++) {
            points[j].lerpVectors(a[j],b[j],t);
            if (shift) points[j].add(shift);
          }
        }
      }
      last=i;
    }
  }
  for (const wrist of [9,30]) {
    bridge(wrist,wrist,21,points=>{
      const forward=difference(points[wrist+9],points[wrist]);
      const span=difference(points[wrist+5],points[wrist+17]);
      const a=forward.lengthSq(), b=span.lengthSq();
      return a>.03**2 && b>.015**2 && forward.dot(span)**2<.96*a*b;
    });
    for (let digit=0;digit<5;digit++) {
      const start=wrist+1+digit*4;
      bridge(wrist,start,4,points=>{
        for (let j=start;j<start+3;j++) {
          if (points[j].distanceToSquared(points[j+1])<.006**2) return false;
        }
        return true;
      });
    }
  }
  return frames;
}

function bindArm(root,name,side) {
  const arm = root.getObjectByName(name+'Arm');
  const forearm = root.getObjectByName(name+'ForeArm');
  const wrist = root.getObjectByName(name+'Hand');
  const fingers = digits.map(digit => [1,2,3].map(i => root.getObjectByName(name+'Hand'+digit+i)));
  const shoulder = position(arm);
  const upper = difference(position(forearm),shoulder);
  const lower = difference(position(wrist),position(forearm));
  const palm = basis(
    difference(position(fingers[2][0]),position(wrist)),
    difference(position(fingers[1][0]),position(fingers[4][0]))
  );
  const fingerRotations = fingers.map((finger,index) => finger.map(bone => {
    const rest = relative(palm,rotation(bone));
    if (index===0) return rest;
    // The mesh is bound with relaxed fingers. Remove that curl before
    // applying the measured flexion at each joint.
    return align(yAxis.clone().applyQuaternion(rest),xAxis).multiply(rest);
  }));
  const bones = [arm,forearm,wrist,...fingers.flat()];
  return {
    bones, side, shoulder,
    offsets:bones.map(bone=>bone.position.clone().multiply(bone.parent.getWorldScale(new Vector3()))),
    length:upper.length(), forearmLength:lower.length(),
    parent:rotation(arm.parent),
    upperBind:relative(basis(upper,lower),rotation(arm)),
    lowerBind:relative(basis(lower,upper),rotation(forearm)),
    wristBind:relative(palm,rotation(wrist)),
    radialInForearm:difference(position(fingers[1][0]),position(fingers[4][0])).applyQuaternion(rotation(forearm).invert()),
    fingerRotations
  };
}

function solveArm(arm, target, pole, palm) {
  const {length:a,forearmLength:b,shoulder} = arm;
  const axis = difference(target,shoulder);
  const distance = clamp(axis.length(),Math.abs(a-b)+.02*(a+b),.995*(a+b));
  axis.normalize();
  // The elbow lies on a circle around the shoulder–wrist axis. Project
  // the observed elbow into its plane so both bone lengths stay unchanged.
  const reach = (distance*distance+a*a-b*b)/(2*distance);
  const height = Math.sqrt(Math.max(0,a*a-reach*reach));
  const outward = pole.clone().addScaledVector(axis,-pole.dot(axis));
  if (outward.lengthSq()<1e-6) outward.crossVectors(axis,zAxis).multiplyScalar(-arm.side);
  outward.normalize();
  if (palm) {
    // Rotating the elbow about the shoulder-to-wrist axis preserves the
    // measured wrist and both arm lengths. Prefer that freedom over asking
    // the wrist to pivot sideways or bend back onto the forearm.
    const radial=yAxis.clone().applyQuaternion(palm);
    const forward=xAxis.clone().applyQuaternion(palm);
    const projected=axis.clone().multiplyScalar((distance-reach)/b).addScaledVector(outward,-height/b);
    const tangent=new Vector3().crossVectors(axis,outward).multiplyScalar(height/b);
    const lateral=projected.dot(radial), flex=projected.dot(forward);
    const sideError=lateral-clamp(lateral,-.39,.39);
    const bendError=Math.min(0,flex-.27);
    const ds=tangent.dot(radial), df=tangent.dot(forward);
    // One damped least-squares step in the elbow circle's tangent.
    const angle=(sideError*ds+bendError*df)/(.16+ds*ds+(bendError ? df*df : 0));
    outward.applyAxisAngle(axis,clamp(angle,-.42,.42));
  }
  const upper = axis.clone().multiplyScalar(reach).addScaledVector(outward,height);
  const lower = axis.multiplyScalar(distance).sub(upper);
  return {upper:upper.normalize(),lower:lower.normalize()};
}

function handFrame(arm, observed, lower) {
  const palm = observed ? observed.clone() : basis(new Vector3(-arm.side*.82,-.47,.25),yAxis);
  const forward = xAxis.clone().applyQuaternion(palm);
  // Bound wrist extension where depth estimation folds a palm back onto the arm.
  const angle = forward.angleTo(lower);
  if (angle>1.42) {
    const correction = new Quaternion().slerp(align(forward,lower),1-1.42/angle);
    palm.premultiply(correction);
  }
  return palm;
}

// Measure each hinge in the preceding phalanx's flexion plane. An unsigned
// 3-D angle confuses side-to-side tracking error with a curled finger.
function fingerChain(segments,side,previousRoll) {
  const first=segments?.[0];
  const spread=first ? clamp(Math.atan2(first.y,Math.max(.26,first.x)),-.5,.5) : 0;
  const along=first && first.x*Math.cos(spread)+first.y*Math.sin(spread);
  const bend=first ? clamp(Math.atan2(side*first.z,along),-.40,1.60) : .16;
  const base=turn(zAxis,spread).multiply(turn(yAxis,-side*bend));
  let roll=0;
  if (segments) {
    // Let the knuckle rotate its flexion plane slightly for opposing grips.
    // Keep neighbouring fingers in similar planes as the knuckles curl.
    const rest=segments[1].clone().addScaledVector(segments[2],.5).applyQuaternion(base.clone().invert());
    roll=clamp(-side*Math.atan2(rest.y,Math.max(.48,side*rest.z)),-.3,.3);
    // Adjacent knuckles share a palm. Restrict opposing twists when one
    // finger is partly hidden so that neighbouring fingertips don't cross.
    if (previousRoll!=null) roll=clamp(roll,previousRoll-.16,previousRoll+.16);
    base.multiply(turn(xAxis,roll));
  }
  const chain=[base];
  for (let j=1;j<3;j++) {
    const previous=chain[j-1];
    const segment=segments?.[j].clone().applyQuaternion(previous.clone().invert());
    let flex=segment ? Math.atan2(side*segment.z,segment.x) : .23;
    if (flex<-Math.PI/2) flex+=2*Math.PI;
    flex=clamp(flex,j===1 ? -.11 : -.24,j===1 ? 1.91 : 1.32);
    const next=previous.clone().multiply(turn(yAxis,-side*flex));
    if (j===1 && segment) {
      // Allow very slight lateral movement at the middle joint only when
      // extended. The hinge loses that play as the finger curls.
      const limit=.038*Math.max(0,Math.cos(flex));
      next.multiply(turn(zAxis,clamp(segment.y,-limit,limit)));
    }
    chain.push(next);
  }
  return {chain,roll};
}

function poseFingers(arm,hand,palm,wrist,observed) {
  const result=[];
  let previousRoll;
  const local = observed?.clone().invert();
  for (let digit=0;digit<digits.length;digit++) {
    const start = 1+digit*4;
    const segments = hand && [0,1,2].map(j =>
      difference(hand[start+j+1],hand[start+j]).normalize().applyQuaternion(local)
    );
    const finger=digit && fingerChain(segments,arm.side,previousRoll);
    if (digit) previousRoll=finger.roll;
    let parent = wrist;
    for (let j=0;j<3;j++) {
      const bind = arm.fingerRotations[digit][j];
      let localBone;
      if (digit===0) {
        // The thumb has an opposing saddle joint. Aim each phalanx from its
        // own bind direction instead of using the four parallel finger hinges.
        localBone = bind;
        if (segments) {
          const direction=yAxis.clone().applyQuaternion(bind);
          const delta=align(direction,segments[j]);
          const angle=delta.angleTo(new Quaternion());
          if (angle>1.45) delta.slerp(new Quaternion(),1-1.45/angle);
          localBone=delta.multiply(bind);
        }
      } else {
        localBone=finger.chain[j].multiply(bind);
      }
      const world = palm.clone().multiply(localBone);
      result.push(relative(parent,world));
      parent = world;
    }
  }
  return result;
}

// The hand captures each have a separate wrist-relative depth origin. When
// their silhouettes overlap, restore a little clearance along the view axis
// only. Keep the same leading hand while the depth order is ambiguous.
function separateHands(left,right,previous) {
  if (!left.hand || !right.hand || Math.abs(left.target.x-right.target.x)>1.2) return 0;
  const delta=left.target.z-right.target.z;
  const order=previous && Math.abs(delta)<.05 ? previous : delta>0 ? 1 : -1;
  const front=order>0 ? left : right, back=order>0 ? right : left;
  const gap=front.target.z-back.target.z;
  // All units are relative to shoulder width. Fade in at the contact
  // boundary so that a fingertip passing another cannot cause a depth pop.
  const radius=.075;
  let shift=0;
  for (const a of front.hand) for (const b of back.hand) {
    const dx=a.x-b.x, dy=a.y-b.y;
    const overlap=radius*radius-dx*dx-dy*dy;
    if (overlap<=0) continue;
    const depth=gap+(a.z-front.hand[0].z)-(b.z-back.hand[0].z);
    const weight=Math.min(1,overlap/(radius*radius*.6));
    shift=Math.max(shift,weight*Math.min(.16,Math.sqrt(overlap)-depth));
  }
  front.target.z+=shift*.65;
  back.target.z-=shift*.35;
  return shift>0 ? order : 0;
}

function armTarget(arm,points) {
  const {side} = arm;
  const offset = side===1 ? 0 : 1;
  const handStart = side===1 ? 9 : 30;
  let hand = points?.slice(handStart,handStart+21);
  if (hand && (hand[0].distanceTo(hand[9])<.03 || hand[5].distanceTo(hand[17])<.015)) hand=null;
  const wrist = hand?.[0] ?? points?.[5+offset];
  const observedElbow = points?.[3+offset];
  const depth = points ? points[5+offset].z-points[1+offset].z : 0;
  const target = new Vector3(side*.28,-.91,.56-side*.075);
  const pole = new Vector3(side*.27,-.78,-.05);
  if (wrist && wrist.lengthSq()>.001) {
    target.set(clamp(wrist.x,-1.5,1.5),clamp(wrist.y,-1.28,1.05),clamp(.18+.17*depth,.42,1.02));
    // Keep the hand in front of the chest and stagger overlapping wrists.
    const overlap = clamp(1-Math.abs(wrist.x)/.4,0,1);
    target.z = Math.max(target.z,.51*overlap+.18)-side*.055*overlap;
    pole.x = side*clamp(side*observedElbow.x-.5,.15,.7);
    pole.y = clamp(observedElbow.y,-1,-.14);
    pole.z = clamp(.14*(observedElbow.z-points[1+offset].z)-.15,-.26,.16);
  }
  return {target,pole,hand};
}

function poseArm(arm,{target,pole,hand},origin,width) {
  target.multiplyScalar(width).add(origin);
  const observed=hand && basis(difference(hand[9],hand[0]),difference(hand[5],hand[17]));
  const {upper,lower} = solveArm(arm,target,pole,observed);
  const upperRotation = basis(upper,lower).multiply(arm.upperBind);
  const lowerRotation = basis(lower,upper).multiply(arm.lowerBind);
  const palm = handFrame(arm,observed,lower);
  const radial = arm.radialInForearm.clone().applyQuaternion(lowerRotation).projectOnPlane(lower).normalize();
  // Undo wrist flexion before measuring pronation. Projecting the thumb
  // axis directly can invert the entire forearm when the hand bends sideways.
  const forward = xAxis.clone().applyQuaternion(palm);
  const desired = yAxis.clone().applyQuaternion(palm).applyQuaternion(align(forward,lower));
  const twist = Math.atan2(lower.dot(new Vector3().crossVectors(radial,desired)),radial.dot(desired));
  lowerRotation.premultiply(turn(lower,clamp(twist*.68,-1.45,1.45)));
  const wristRotation = palm.clone().multiply(arm.wristBind);
  return [
    relative(arm.parent,upperRotation),
    relative(upperRotation,lowerRotation),
    relative(lowerRotation,wristRotation),
    ...poseFingers(arm,hand,palm,wristRotation,observed)
  ];
}

// Filter the captured keyframes once, independently of the render rate. A
// centered filter preserves the timing of coherent movement while suppressing
// isolated spikes when fingers overlap or one hand passes behind the other.
function stabilize(frames) {
  const filtered = frames.map((frame,i) => {
    if (!i || i===frames.length-1) return frame;
    return frame.map((q,j) => {
      if (q.angleTo(frames[i-1][j])<1e-6 || q.angleTo(frames[i+1][j])<1e-6) return q.clone();
      const midpoint = frames[i-1][j].clone().slerp(frames[i+1][j],.5);
      // Preserve the path of the wrist. The smaller joints are noisier
      // than the two long bones that determine the wrist position.
      const joint=(j-1)%18; // head, then upper arm, forearm, hand, 15 phalanges per side
      const smoothing=joint<0 ? .23 : joint<2 ? .17 : joint<6 ? .22 : .27;
      const weight=Math.min(.85,smoothing+.34*q.angleTo(midpoint));
      return q.clone().slerp(midpoint,weight);
    });
  });
  // Never allow an ambiguous palm normal to turn a joint upside-down
  // between adjacent samples. The limit only affects very large jumps.
  for (let i=1;i<filtered.length;i++) {
    filtered[i].forEach((q,j) => {
      const previous = filtered[i-1][j];
      const angle = previous.angleTo(q);
      if (angle>1) q.slerp(previous,1-1/angle);
    });
  }
  return filtered;
}

// Compute velocities in the local tangent space of each key. Use the shorter
// rotation even when two equivalent quaternions have opposite signs.
function rotationVector(center,other) {
  const q=relative(center,other);
  const axis=new Vector3(q.x,q.y,q.z);
  const angle=2*Math.atan2(axis.length(),Math.abs(q.w));
  return axis.normalize().multiplyScalar(q.w<0 ? -angle : angle);
}

function controlPoints(frames) {
  return frames.map((frame,i)=>frame.map((q,j)=>{
    if (!i || i===frames.length-1) return {before:q,after:q};
    const incoming=rotationVector(q,frames[i-1][j]).negate();
    const outgoing=rotationVector(q,frames[i+1][j]);
    const dot=incoming.dot(outgoing);
    // A stationary sample or change in direction is a real hold, not an
    // invitation to overshoot the recorded pose. Otherwise share one tangent
    // across both segments, weighting it towards the slower angular speed.
    if (dot<=1e-10) return {before:q,after:q};
    const weight=dot/(incoming.lengthSq()+outgoing.lengthSq());
    const velocity=incoming.add(outgoing).multiplyScalar(weight);
    const angle=velocity.length()/3;
    const handle=turn(velocity.normalize(),angle);
    const after=q.clone().multiply(handle);
    return {after,before:q.clone().multiply(handle.invert())};
  }));
}



// Measure the solved motion, including the distal finger tips, before its first
// render. One camera framing per clip prevents pans or zooms during a sign.
function clipFraming(frames,arms,center,width,restingFrame) {
  const bounds = {...restingFrame};
  const hand = new Vector3(), point = new Vector3(), offset = new Vector3();
  const rotation = new Quaternion(), joint = new Quaternion();
  // Allow for the arc swept between adjacent captured frames.
  function include(p) {
    bounds.width = Math.max(bounds.width,2*(Math.abs(p.x-center.x)/width+.08));
    bounds.height = Math.max(bounds.height,2*(Math.abs(p.y-center.y)/width+.08));
  }
  for (const frame of frames) {
    let base = 1; // The head is first, followed by the two arm chains.
    for (const arm of arms) {
      rotation.copy(arm.parent).multiply(frame[base]);
      hand.copy(arm.shoulder).add(offset.copy(arm.offsets[1]).applyQuaternion(rotation));
      rotation.multiply(frame[base+1]);
      hand.add(offset.copy(arm.offsets[2]).applyQuaternion(rotation));
      rotation.multiply(frame[base+2]);
      include(hand);
      for (let i=3;i<arm.bones.length;i+=3) {
        point.copy(hand);
        joint.copy(rotation);
        for (let j=i;j<i+3;j++) {
          point.add(offset.copy(arm.offsets[j]).applyQuaternion(joint));
          joint.multiply(frame[base+j]);
          include(point);
        }
        // This skeleton ends at the final knuckle, just short of the nail.
        include(point.addScaledVector(offset.copy(yAxis).applyQuaternion(joint),.075*width));
      }
      base+=arm.bones.length;
    }
  }
  return bounds;
}

export function createSignRig(root) {
  root.updateMatrixWorld(true);
  const arms = [bindArm(root,'Left',1),bindArm(root,'Right',-1)];
  const shoulderWidth = arms[0].shoulder.distanceTo(arms[1].shoulder);
  const origin = arms[0].shoulder.clone().lerp(arms[1].shoulder,.5);
  const center = origin.clone().addScaledVector(yAxis,-.105*shoulderWidth);
  // Business Female 01, with room below the folded hands and above the hair.
  const restingFrame = {width:2.48,height:2.54};
  const head = root.getObjectByName('Head');
  const headParent = rotation(head.parent), headRest = rotation(head);
  const bones = [head,...arms.flatMap(arm=>arm.bones)];
  function keyframe(points,order) {
    const headWorld = headRest.clone();
    if (points && points[0].lengthSq()>.01) {
      const pitch = clamp((.55-points[0].y)*.65,-.1,.14);
      const yaw = clamp(points[0].x*.85,-.16,.16);
      const roll = clamp((points[55].y-points[51].y)*.5,-.09,.09);
      headWorld.premultiply(new Quaternion().setFromEuler(new Euler(pitch,yaw,roll,'YXZ')));
    }
    const targets=arms.map(arm=>armTarget(arm,points));
    if (order) order.front=separateHands(targets[0],targets[1],order.front);
    if (order?.restingLeft) targets[0]=armTarget(arms[0],null);
    return [relative(headParent,headWorld),...arms.flatMap((arm,i)=>poseArm(arm,targets[i],origin,shoulderWidth))]
      .map(q=>q.normalize());
  }
  const idle = keyframe(null);
  const framing = {...restingFrame};
  const from=bones.map(()=>new Quaternion()), fromFrame={...restingFrame};
  const left=new Quaternion(), middle=new Quaternion(), right=new Quaternion();
  let current, keyframes, controls, bounds, lastTarget;
  function pose(motion,t=0,blend=1) {
    if (motion!==lastTarget) {
      bones.forEach((bone,i)=>from[i].copy(bone.quaternion));
      Object.assign(fromFrame,framing);
      lastTarget=motion;
    }
    if (motion && motion!==current) {
      current=motion;
      const frames=captureFrames(motion);
      // In one-handed spelling the captured resting wrist can jitter into the
      // jacket as the signer changes. Use a consistent pose only if the whole
      // clip confirms that the left wrist stayed low and close to the waist.
      const restingLeft=motion.fingerspelling && frames.every(p=>
        p[9].y<-.82 && Math.abs(p[9].x-.23)<.1);
      const order={front:0,restingLeft};
      keyframes=stabilize(frames.map(points=>keyframe(points,order)));
      controls=controlPoints(keyframes);
      bounds=clipFraming(keyframes,arms,center,shoulderWidth,restingFrame);
    }
    const target=motion ? bounds : restingFrame;
    blend=clamp(blend,0,1);
    framing.width=MathUtils.lerp(fromFrame.width,target.width,blend);
    framing.height=MathUtils.lerp(fromFrame.height,target.height,blend);
    const at = motion ? clamp(t/motion.seconds,0,1)*(motion.frames-1) : 0;
    const low=Math.floor(at), high=Math.ceil(at), fraction=at-low;
    const a = motion ? keyframes[low] : idle;
    for (let i=0;i<bones.length;i++) {
      const q=bones[i].quaternion;
      if (low===high) q.copy(a[i]);
      else {
        // Spherical cubic Bézier interpolation is continuous in both pose and
        // angular velocity. Reuse scratch quaternions in the render loop.
        const b=controls[low][i].after, c=controls[high][i].before;
        left.slerpQuaternions(a[i],b,fraction);
        middle.slerpQuaternions(b,c,fraction);
        right.slerpQuaternions(c,keyframes[high][i],fraction);
        left.slerp(middle,fraction);
        middle.slerp(right,fraction);
        q.slerpQuaternions(left,middle,fraction);
      }
      if (blend<1) q.slerp(from[i],1-blend);
    }
    root.updateMatrixWorld(true);
  }
  pose(null);
  return {pose,center,shoulderWidth,framing};
}
