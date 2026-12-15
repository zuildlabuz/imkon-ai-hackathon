import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {loadMotion} from './sign-playback.js';
import {createSignRig} from './sign-rig.js';

const assets = new URL('../public/',import.meta.url);
const read = path => readFile(new URL(path,assets));

async function fixture(t) {
  // Parse the shipped avatar hierarchy and bind transforms without requiring
  // browser image codecs or a GPU for the textures.
  const bytes = await read('vision/avatar/signer.glb');
  const glb = JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
  const nodes = glb.nodes.map(({name,children,rotation,scale,translation,matrix}) =>
    ({name,children,rotation,scale,translation,matrix}));
  const {scene} = await new GLTFLoader().parseAsync(JSON.stringify({
    asset:glb.asset,scene:glb.scene,scenes:glb.scenes,nodes
  }),'');
  const index = JSON.parse(await read('vision/sign-motion/index.json'));
  t.mock.method(globalThis,'fetch',async url => new Response(await read(url.slice(1))));
  const motion = name => loadMotion(index[name],new AbortController().signal);
  const bone = name => scene.getObjectByName(name);
  const position = name => bone(name).getWorldPosition(new Vector3());
  return {...createSignRig(scene),bone,position,motion};
}

test('recorded signs lift the intended hands, animate fingers and seek deterministically', async t => {
  const {pose,position,bone,motion,shoulderWidth} = await fixture(t);
  const rightHand = () => position('RightHand');
  const height = side => (position(side+'Hand').y-position(side+'Arm').y)/shoulderWidth;
  const idle = rightHand();
  const finger = bone('RightHandMiddle2').quaternion;
  const relaxed = finger.clone();
  const thanks = await motion('Rahmat');
  pose(thanks,thanks.seconds*.44);
  assert.ok(height('Right')>-.15 && height('Left')<-.75);
  assert.ok(relaxed.angleTo(finger)>.25);
  const lifted = rightHand(), bent = finger.clone();
  const hello = await motion('Salomlashish');
  pose(hello,hello.seconds*.44);
  assert.ok(height('Left')>-.55 && height('Right')>-.55);
  pose(null);
  assert.ok(rightHand().distanceTo(idle)<1e-6);
  pose(thanks,thanks.seconds*.44);
  assert.ok(rightHand().distanceTo(lifted)<1e-6 && bent.angleTo(finger)<1e-6);
});

test('crossing hands preserve bone lengths and do not flip joints between frames', async t => {
  const {pose,position,bone,motion} = await fixture(t);
  const clip = await motion('Steril');
  const arms = ['Left','Right'].map(side => {
    const lengths = () => [
      position(side+'Arm').distanceTo(position(side+'ForeArm')),
      position(side+'ForeArm').distanceTo(position(side+'Hand'))
    ];
    const joints = ['Arm','ForeArm','Hand','HandIndex1','HandThumb2'].map(name=>bone(side+name));
    return {lengths,rest:lengths(),joints};
  });
  for (let i=0;i<clip.frames;i++) {
    pose(clip,clip.seconds*i/(clip.frames-1));
    for (const arm of arms) {
      arm.lengths().forEach((value,j)=>assert.ok(Math.abs(value-arm.rest[j])<1e-6));
      arm.joints.forEach(({quaternion},j)=>{
        assert.ok(Math.abs(quaternion.length()-1)<1e-6);
        if (i) assert.ok(quaternion.angleTo(arm.previous[j])<Math.PI/2);
      });
      arm.previous = arm.joints.map(joint=>joint.quaternion.clone());
    }
  }
});

test('the camera fits raised, low and wide signs from the first frame and stays fixed', async t => {
  const {pose,position,bone,motion,framing,center,shoulderWidth} = await fixture(t);
  const idle = {...framing};
  for (const [name,dimension] of [['Do‘ppi','height'],['Organizm','height'],['Reabilitatsiya','width']]) {
    const clip = await motion(name);
    pose(clip,0);
    const first = {...framing};
    assert.ok(first[dimension]>idle[dimension]);
    for (let i=0;i<clip.frames;i++) {
      pose(clip,i*clip.seconds/(clip.frames-1));
      assert.deepEqual(framing,first);
      for (const side of ['Left','Right']) {
        for (const digit of ['Thumb','Index','Middle','Ring','Pinky']) {
          const tip = side+'Hand'+digit+'3';
          const direction = new Vector3().setFromMatrixColumn(bone(tip).matrixWorld,1).normalize();
          const point = position(tip).sub(center).divideScalar(shoulderWidth).addScaledVector(direction,.075);
          assert.ok(Math.abs(point.x)<first.width/2 && Math.abs(point.y)<first.height/2);
        }
      }
    }
    pose(null);
    assert.deepEqual(framing,idle);
    pose(clip,0);
    assert.deepEqual(framing,first);
  }
  pose(await motion('Rahmat'),0);
  assert.deepEqual(framing,idle);
});

test('clip changes and interrupted returns to rest blend from the last visible pose',async t=>{
  const {pose,motion,bone,framing}=await fixture(t);
  const hand=bone('RightHand').quaternion;
  const idle=hand.clone(), idleFrame={...framing};
  const hat=await motion('Do‘ppi'), time=hat.seconds*.4;
  pose(hat,time,0);
  assert.ok(hand.angleTo(idle)<1e-6);
  assert.deepEqual(framing,idleFrame);
  pose(hat,time,.5);
  const half=hand.clone(), halfwayHeight=framing.height;
  pose(hat,time,.5);
  assert.ok(hand.angleTo(half)<1e-6);
  pose(hat,time);
  assert.ok(idle.clone().slerp(hand,.5).angleTo(half)<1e-6);
  assert.ok(Math.abs((idleFrame.height+framing.height)/2-halfwayHeight)<1e-6);
  const held=hand.clone();
  pose(null,0,0);
  assert.ok(hand.angleTo(held)<1e-6);
  pose(null,0,.45);
  const interrupted=hand.clone();
  const thanks=await motion('Rahmat');
  pose(thanks,thanks.seconds*.5,0);
  assert.ok(hand.angleTo(interrupted)<1e-6);
  pose(thanks,thanks.seconds*.5,1);
  assert.ok(hand.angleTo(interrupted)>.1);
});

test('a short occlusion preserves a held hand without altering the original sample',async t=>{
  const {pose,motion,bone}=await fixture(t);
  const {points,width}=await motion('Rahmat');
  const held=points.slice(20*width,21*width);
  const clip={frames:7,seconds:.48,width,points:new Int16Array(width*7)};
  for (let i=0;i<7;i++) clip.points.set(held,i*width);
  clip.points.fill(0,2*width+30*3,2*width+51*3); // missing right hand
  clip.points.fill(0,4*width+35*3,4*width+39*3); // missing right index
  const original=clip.points.slice();
  const joints=['RightHand','RightHandIndex1','RightHandIndex2','RightHandIndex3'].map(bone);
  pose(clip,0);
  const reference=joints.map(j=>j.quaternion.clone());
  for (let i=1;i<=24;i++) {
    pose(clip,clip.seconds*i/24);
    joints.forEach((joint,j)=>assert.ok(joint.quaternion.angleTo(reference[j])<1e-6));
  }
  assert.deepEqual(clip.points,original);
});

test('angular velocity is continuous at the sampled keyframes',async t=>{
  const {pose,motion,bone}=await fixture(t);
  const clip=await motion('Salomlashish'), step=clip.seconds/(clip.frames-1);
  const joints=['Head','RightArm','LeftForeArm','RightHand','LeftHandMiddle1','RightHandIndex2'].map(bone);
  for (let i=1;i<clip.frames-1;i++) {
    pose(clip,(i-.001)*step);
    const left=joints.map(j=>j.quaternion.clone());
    pose(clip,(i+.001)*step);
    const midpoints=joints.map((j,k)=>left[k].slerp(j.quaternion,.5));
    pose(clip,i*step);
    joints.forEach((joint,j)=>assert.ok(midpoints[j].angleTo(joint.quaternion)<.00001));
  }
});

test('coincident wrists retain a stable depth order without displacing the signed location',async t=>{
  const {pose,position,shoulderWidth}=await fixture(t);
  const frames=9,width=65*3;
  const clip={frames,seconds:.72,width,points:new Int16Array(width*frames)};
  // A brief overlap on the left side of the signer. Small, alternating depth
  // errors in the source must not swap the front hand on every sample.
  for(let i=0;i<frames;i++) {
    const point=(id,x,y,z)=>clip.points.set([x,-y*16/9,-z].map(v=>Math.round(v*1024)),i*width+id*3);
    for(const [side,index,base] of [[1,0,9],[-1,1,30]]) {
      point(1+index,.5*side,0,0);
      point(3+index,.66*side,-.54,1);
      point(5+index,.43,-.36,2.2+side*(i%2 ? -.025 : .025));
      point(base,.43,-.36,0);
      for(let j=0;j<5;j++)for(let k=0;k<4;k++) {
        point(base+1+j*4+k,.43+side*(j-2)*.047,-.14+k*.08,0);
      }
    }
  }
  const origin=position('LeftArm').lerp(position('RightArm'),.5);
  for(let i=0;i<=32;i++){
    pose(clip,clip.seconds*i/32);
    const left=position('LeftHand').sub(origin).divideScalar(shoulderWidth);
    const right=position('RightHand').sub(origin).divideScalar(shoulderWidth);
    for(const wrist of [left,right]){
      assert.ok(Math.abs(wrist.x-.43)<.01);
      assert.ok(Math.abs(wrist.y+.36)<.01);
    }
    assert.ok(left.z-right.z>.06);
  }
});

test('the greeting uses elbow swivel to keep side bending of the wrist in check', async t=>{
  const {pose,position,motion}=await fixture(t);
  const clip=await motion('Salomlashish');
  for(let i=0;i<clip.frames;i++) {
    pose(clip,clip.seconds*i/(clip.frames-1));
    for(const side of ['Left','Right']){
      const wrist=position(side+'Hand');
      const forward=position(side+'HandMiddle1').sub(wrist).normalize();
      const lateral=position(side+'HandIndex1').sub(position(side+'HandPinky1'))
        .projectOnPlane(forward).normalize();
      const forearm=wrist.sub(position(side+'ForeArm')).normalize();
      // Measure the component across the palm, independent of flexion.
      assert.ok(Math.abs(forearm.dot(lateral))<Math.sin(38*Math.PI/180));
    }
  }
});

test('one-handed spelling keeps the other hand steady without changing the letters',async t=>{
  const {pose,position,motion}=await fixture(t);
  const rest=position('LeftHand');
  for(const name of ['M m','I i','Z z']){
    const clip=await motion(name);
    const spelling={...clip,fingerspelling:true};
    for(const fraction of [.25,.4,.55]){
      pose(clip,clip.seconds*fraction);
      const hand=position('RightHandIndex3');
      pose(spelling,clip.seconds*fraction);
      assert.ok(position('LeftHand').distanceTo(rest)<1e-6);
      assert.ok(position('RightHandIndex3').distanceTo(hand)<1e-6);
    }
  }
  const both=await motion('Salomlashish');
  pose({...both,fingerspelling:true},both.seconds*.44);
  assert.ok(position('LeftHand').distanceTo(rest)>.1);
});
