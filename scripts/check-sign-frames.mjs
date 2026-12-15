// node scripts/check-sign-frames.mjs [--full] [--json] [model.glb ...]
// This is a geometry comparison against landmark captures, not a language score.
import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createSignRig} from '../src/sign-rig.js';
import {loadMotion} from '../src/sign-playback.js';
import {uzslrMotion} from '../src/uzslr-motion.js';

const args=process.argv.slice(2), full=args.includes('--full'), json=args.includes('--json');
const files=args.filter(v=>!v.startsWith('--'));
const asset=path=>new URL('../public/'+path,import.meta.url);
if (!files.length) files.push(fileURLToPath(asset('vision/avatar/signer.glb')));
const catalog=JSON.parse(await readFile(asset('vision/sign-motion/index.json')));
const names=Object.keys(catalog);
const selection=[...new Set(['Steril','Rahmat','Salomlashish','Bozor','Do‘ppi','A a','Tosh ko‘tarish','Qassob',
  'Reabilitatsiya','Organizm','7','GPS','Sorov','9',...names.filter((_,i)=>!(i%16))])].filter(n=>catalog[n]);
const scoring=new Set(selection);
const clips=full ? [...Object.entries(catalog),...Object.entries(uzslrMotion).map(([k,v])=>['extra:'+k,v])] :
  selection.map(n=>[n,catalog[n]]);
const signal=new AbortController().signal;
const originalFetch=globalThis.fetch;
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
globalThis.fetch=async (input,options)=>{
  const path=typeof input==='string' ? input : input.url;
  if (/^\/vision\/sign-motion\/(\d+|extra)\.bin$/.test(path)) return new Response(await readFile(asset(path.slice(1))));
  if (/^(blob|data):/.test(path)) return originalFetch(input,options);
  throw Error('Only local assets are permitted.');
};
const round=n=>Number(n.toFixed(5));
const pos=b=>new Vector3().setFromMatrixPosition(b.matrixWorld);
const axis=b=>new Vector3().setFromMatrixColumn(b.matrixWorld,1).normalize();
const point=(m,i,j)=>new Vector3().fromArray(m.points,i*m.width+j*3)
  .multiply(new Vector3(1,-9/16,-1)).divideScalar(1024);
const degrees=(a,b)=>a.clone().normalize().angleTo(b.clone().normalize())*180/Math.PI;
const digits=['Thumb','Index','Middle','Ring','Pinky'];

async function evaluate(file) {
  const bytes=await readFile(file);
  const {scene}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  scene.updateMatrixWorld(true);
  const bone=name=>{
    const b=scene.getObjectByName(name);
    if (!b) throw Error('Missing joint '+name);
    return b;
  };
  const head=bone('Head');
  const sides=['Left','Right'].map((s,i)=>({
    s,base:[9,30][i],wrist:bone(s+'Hand'),
    fingers:digits.map(n=>[1,2,3].map(j=>bone(s+'Hand'+n+j))),
    all:['Arm','ForeArm','Hand','HandThumb1','HandIndex1','HandMiddle2','HandRing2','HandPinky3'].map(n=>bone(s+n))
  }));
  const width=pos(bone('LeftArm')).distanceTo(pos(bone('RightArm')));
  const lengths=new Map(), observed=new Map(), vertices=[];
  for (const {fingers} of sides) for (const f of fingers) {
    const tip=f[2], end=scene.getObjectByName(tip.name.slice(0,-1)+'4');
    lengths.set(tip,{end:end ? pos(end).distanceTo(pos(tip))/width : 0,skin:0});
    observed.set(tip.name,{tip,base:pos(tip),forward:axis(tip)});
  }
  // Estimate the actual visible end of each distal phalanx. A fixed 0.075
  // shoulder-width extension is also scored to keep old comparisons valid.
  scene.traverse(mesh=>{
    if (!mesh.isMesh) return;
    mesh.skeleton?.update();
    const {position,skinWeight,skinIndex}=mesh.geometry.attributes;
    for (let i=0;i<position.count;i++) {
      const p=mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld);
      vertices.push(p);
      if (!skinWeight || !skinIndex) continue;
      let best=0;
      for (let k=1;k<4;k++) if (skinWeight.getComponent(i,k)>skinWeight.getComponent(i,best)) best=k;
      const name=mesh.skeleton.bones[skinIndex.getComponent(i,best)]?.name;
      const joint=observed.get(name?.replace(/4$/,'3'));
      if (!joint) continue;
      const length=lengths.get(joint.tip);
      length.skin=Math.max(length.skin,p.clone().sub(joint.base).dot(joint.forward)/width);
    }
  });
  for (const item of lengths.values()) {
    item.measure=item.skin>.015 && item.skin<.2 ? item.skin : item.end || .075;
  }
  const crownY=vertices.reduce((v,p)=>Math.max(v,p.y),-Infinity);
  const crown=vertices.filter(p=>p.y>crownY-.08*width).map(v=>head.worldToLocal(v.clone()));
  const rig=createSignRig(scene);
  const W=rig.shoulderWidth, origin=pos(bone('LeftArm')).lerp(pos(bone('RightArm')),.5);
  // Some rigs place the upper arm pivot well inside the shoulder silhouette.
  // Preserve the measured physical tip length under a calibrated capture span.
  for (const item of lengths.values()) item.measure*=width/W;
  const relative=b=>pos(b).sub(origin).divideScalar(W);
  const ratios={width:round(W),jointSpan:round(width),upperArm:round(pos(bone('LeftArm')).distanceTo(pos(bone('LeftForeArm')))/W),
    forearm:round(pos(bone('LeftForeArm')).distanceTo(pos(bone('LeftHand')))/W),
    palm:round(pos(bone('LeftHandMiddle1')).distanceTo(pos(bone('LeftHand')))/W),
    headPivot:round(relative(head).y),cameraCenter:round(rig.center.clone().sub(origin).y/W),
    fingerExtensions:Object.fromEntries(sides[0].fingers.map((f,j)=>[digits[j],round(lengths.get(f[2]).measure)])),
    endpointBones:sides[0].fingers.filter(f=>lengths.get(f[2]).end>0).length};
  const stat={};
  function add(key,value) { (stat[key]??=[]).push(value); }
  const joints=sides.flatMap(s=>s.all);
  const report={file:basename(file),ratios,scoredClips:selection.length,framingClips:clips.length,
    poses:0,invalid:0,handClips:0,crownClips:0,handOverflowPoses:0,crownOverflowPoses:0,
    minHandMargin:Infinity,minHeadMargin:Infinity,rest:{...rig.framing},worstHand:null,worstHead:null};
  function coverage(name,i) {
    let margin=Infinity;
    const {width,height}=rig.framing;
    function include(p) {
      if (!Number.isFinite(p.lengthSq())) {report.invalid++;return;}
      p.sub(rig.center).divideScalar(W);
      margin=Math.min(margin,width/2-Math.abs(p.x),height/2-Math.abs(p.y));
    }
    for (const {wrist,fingers} of sides) {
      include(pos(wrist));
      for (const f of fingers) {
        f.forEach(b=>include(pos(b)));
        include(pos(f[2]).addScaledVector(axis(f[2]),lengths.get(f[2]).measure*W));
      }
    }
    // Support of the captured crown along the camera Y axis. The top hair
    // samples are treated as rigidly attached to the head, not skin-simulated.
    const mat=head.matrixWorld.elements;
    let top=-Infinity;
    for (const p of crown) top=Math.max(top,mat[1]*p.x+mat[5]*p.y+mat[9]*p.z+mat[13]);
    const headMargin=height/2-(top-rig.center.y)/W;
    if (margin<report.minHandMargin) {report.minHandMargin=margin;report.worstHand=[name,i];}
    if (headMargin<report.minHeadMargin) {report.minHeadMargin=headMargin;report.worstHead=[name,i];}
    if (name==='idle') Object.assign(report.rest,{headMargin:round(headMargin),handMargin:round(margin)});
    else {
      report.poses++;
      if (margin<0) report.handOverflowPoses++;
      if (headMargin<0) report.crownOverflowPoses++;
    }
    return [margin<0,headMargin<0];
  }
  coverage('idle',0);
  for (const [name,meta] of clips) {
    const m=await loadMotion(meta,signal),step=m.seconds/(m.frames-1),last=new Map();
    let hand=false,headClipped=false;
    for (let i=0;i<=m.frames-1;i+=.5) {
      const t=i*step;
      const start=performance.now();
      rig.pose(m,t);
      if (!i) add('prepareMs',performance.now()-start);
      const [lost,cut]=coverage(name,i);
      hand ||= lost; headClipped ||= cut;
      if (!Number.isInteger(i) || !scoring.has(name)) continue;
      for (const {base,wrist,fingers,all} of sides) {
        const sourceWrist=point(m,i,base);
        if (point(m,i,base+9).distanceTo(sourceWrist)<.025) continue;
        const wpos=relative(wrist);
        add('wristXY',Math.hypot(sourceWrist.x-wpos.x,sourceWrist.y-wpos.y));
        const tips=[];
        for (let j=0;j<5;j++) {
          const f=fingers[j], first=base+1+j*4;
          for (let k=0;k<3;k++) {
            const expected=point(m,i,first+1+k).sub(point(m,i,first+k));
            const actual=k<2 ? pos(f[k+1]).sub(pos(f[k])) : axis(f[k]);
            add((j?'finger':'thumb')+k+'Deg',degrees(expected,actual));
          }
          const expected=point(m,i,first+3);
          const actual=relative(f[2]).addScaledVector(axis(f[2]),lengths.get(f[2]).measure);
          const legacy=relative(f[2]).addScaledVector(axis(f[2]),.075);
          for (const [key,tip] of [['tip',actual],['legacyTip',legacy]]) {
            add(key+'XY',Math.hypot(tip.x-expected.x,tip.y-expected.y));
            add(key+'Deg',degrees(tip.clone().sub(wpos),expected.clone().sub(sourceWrist)));
          }
          tips.push(actual);
        }
        for (let j=1;j<4;j++) add('fingerTipGap',tips[j].distanceTo(tips[j+1]));
        for (const b of all) {
          if (last.has(b)) add('jointStepDeg',degrees(last.get(b),b.quaternion));
          last.set(b,b.quaternion.clone());
        }
      }
      if (i && i<m.frames-1 && i%2===1) {
        const middle=joints.map(b=>b.quaternion.clone());
        rig.pose(m,t-.001*step);
        const previous=joints.map(b=>b.quaternion.clone());
        rig.pose(m,t+.001*step);
        joints.forEach((b,j)=>add('velocityJump',degrees(middle[j],previous[j].slerp(b.quaternion,.5))*2000));
      }
    }
    if (hand) report.handClips++;
    if (headClipped) report.crownClips++;
  }
  report.minHandMargin=round(report.minHandMargin);
  report.minHeadMargin=round(report.minHeadMargin);
  report.metrics={};
  for (const [name,values] of Object.entries(stat)) {
    values.sort((a,b)=>a-b);
    const pct=f=>round(values[Math.round(f*(values.length-1))]);
    report.metrics[name]={n:values.length,mean:round(values.reduce((sum,v)=>sum+v,0)/values.length),
      p50:pct(.5),p95:pct(.95),p99:pct(.99),max:pct(1)};
  }
  return report;
}

const reports=[];
for (const file of files) {
  try {
    const result=await evaluate(file);
    if(result.invalid || result.handClips || result.crownClips)process.exitCode=1;
    reports.push(result);
    if (!json) {
      const {metrics,...overview}=result;
      console.log(overview);
      console.table(metrics);
    }
  } catch (error) {
    console.error(file,error.message);
    process.exitCode=1;
  }
}
if (json) console.log(JSON.stringify(reports,null,2));
