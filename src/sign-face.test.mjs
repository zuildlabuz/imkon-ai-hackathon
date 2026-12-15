import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {compactFacialMesh, createFacialRig, idleBlink} from './sign-face.js';
import {sampleExpression} from './sign-expression.js';
import {loadMotion} from './sign-playback.js';
import {createSignRig} from './sign-rig.js';

const asset=path=>readFile(new URL('../public/vision/'+path,import.meta.url));
const weight=(mesh,key)=>mesh.morphTargetInfluences[mesh.morphTargetDictionary[key]];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} differs from ${b}`);

async function fixture(t) {
  // Only image decoding is stubbed. Parse the actual skin, shapes and skeleton.
  for (const [key,value] of Object.entries({
    self:globalThis,createImageBitmap:async()=>({width:1,height:1,close(){}})
  })) {
    const previous=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>previous?Object.defineProperty(globalThis,key,previous):delete globalThis[key]);
  }
  const bytes=await asset('avatar/signer.glb');
  const {scene}=await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  scene.updateMatrixWorld(true);
  const find=name=>scene.getObjectByName(name);
  const body=createSignRig(scene);
  return {find,body,face:createFacialRig(scene),head:find('headMesh'),lashes:find('opacityMesh')};
}

test('the shipped avatar binds 52 facial targets, lashes and 30 individual finger joints',async t=>{
  const {find,head,lashes}=await fixture(t);
  assert.equal(Object.keys(head.morphTargetDictionary).length,52);
  assert.equal(head.geometry.morphAttributes.position.length,52);
  for (const side of ['Left','Right']) {
    for (const channel of ['eyeBlink','eyeSquint','eyeWide']) {
      const name=channel+side;
      for (const mesh of [head,lashes]) {
        assert.ok(mesh.geometry.morphAttributes.position[mesh.morphTargetDictionary[name]],name);
      }
    }
    for (const digit of ['Thumb','Index','Middle','Ring','Pinky']) {
      for (let i=1;i<=3;i++) {
        const name=side+'Hand'+digit+i;
        const bone=find(name);
        assert.ok(bone?.isBone && find('bodyMesh').skeleton.bones.includes(bone),name);
      }
    }
  }
});

test('idle blinks close both eyes and lashes together, then reopen without moving the jaw',async t=>{
  const {face,head,lashes,find}=await fixture(t);
  const jaw=find('Jaw').quaternion.clone();
  for (const time of [0,2.4,2.436,2.472,2.54,2.62,3]) {
    face(null,time);
    for (const side of ['Left','Right']) {
      const name='eyeBlink'+side;
      near(weight(head,name),idleBlink(time));
      near(weight(lashes,name),weight(head,name));
    }
    near(weight(head,'jawOpen'),0);
    near(find('Jaw').quaternion.angleTo(jaw),0);
  }
  near(idleBlink(2.472),1);
  near(idleBlink(2.62),0);
});

test('recorded Rahmat eyes and brows follow the hand cursor, blend from idle and replay without speech',async t=>{
  const {face,head,lashes,body,find}=await fixture(t);
  const index=JSON.parse(await asset('sign-motion/index.json'));
  t.mock.method(globalThis,'fetch',async path=>new Response(await asset(path.slice('/vision/'.length))));
  const motion=await loadMotion(index.Rahmat,new AbortController().signal);
  const jaw=find('Jaw').quaternion.clone();
  face(null,2.472);
  face(motion,0,0);
  near(weight(head,'eyeBlinkLeft'),1);
  face(motion,0,.5);
  near(weight(lashes,'eyeBlinkLeft'),(1+sampleExpression(motion,0).eyeBlinkLeft)/2);
  let closed=false,open=false,raised=false;
  for (let i=0;i<=100;i++) {
    const time=motion.seconds*i/100;
    body.pose(motion,time);
    face(motion,time);
    const expected=sampleExpression(motion,time);
    for (const [key,value] of Object.entries(expected)) {
      near(weight(head,key),value);
      if (key.startsWith('eye')) near(weight(lashes,key),value);
    }
    for (const key of ['jawOpen','jawForward','mouthFunnel','mouthPucker','tongueOut']) {
      near(weight(head,key),0);
    }
    near(find('Jaw').quaternion.angleTo(jaw),0);
    closed ||= weight(head,'eyeBlinkLeft')>.75;
    open ||= weight(head,'eyeBlinkLeft')===0;
    raised ||= weight(head,'browInnerUp')>.15;
  }
  assert.ok(closed && open && raised);
  face(null,2.472);
  face(motion,0);
  near(weight(head,'eyeBlinkLeft'),sampleExpression(motion,0).eyeBlinkLeft);
});

test('the compact GPU face keeps the driven shapes aligned with the source geometry', async t=>{
  const {head,lashes}=await fixture(t);
  for(const mesh of [head,lashes]){
    const names=mesh.morphTargetDictionary;
    const positions=mesh.geometry.morphAttributes.position;
    compactFacialMesh(mesh);
    assert.equal(mesh.morphTargetInfluences.length,mesh===head ? 17 : 6);
    for(const [key,index] of Object.entries(mesh.morphTargetDictionary)){
      assert.equal(mesh.geometry.morphAttributes.position[index],positions[names[key]]);
    }
    assert.ok('eyeBlinkLeft' in mesh.morphTargetDictionary);
    assert.ok('eyeBlinkRight' in mesh.morphTargetDictionary);
  }
});
