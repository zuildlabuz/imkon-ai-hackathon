import test from 'node:test';
import assert from 'node:assert/strict';
import {attachHands,validHand,handRegion,restoreHandRegion} from './hand-tracking.js';

const hand=x=>Array.from({length:21},(_,i)=>({x:x+i*.002,y:.4,z:-.01*i,visibility:0}));
const category=(categoryName,score=.99)=>[{categoryName,score}];

test('landmark validity preserves XY fixtures, rejects holes, incomplete and non-finite joints',()=>{
  const xy=hand(.2).map(({x,y})=>({x,y}));
  assert.equal(validHand(xy),true);
  assert.equal(validHand(xy,true),false);
  assert.equal(validHand(hand(.99),true),true,'allow fingertips outside the image boundary');
  assert.equal(validHand(hand(.4).slice(1)),false);
  const sparse=hand(.25);delete sparse[14];
  assert.equal(validHand(sparse),false);
  for(const field of ['x','y','z']){
    const sample=hand(.3);
    sample[18][field]=NaN;
    assert.equal(validHand(sample),false);
    sample[18][field]=Infinity;
    assert.equal(validHand(sample,true),false);
  }
});

test('the valid second hand keeps its original category when the first is dropped',()=>{
  const bad=hand(.1),good=hand(.65),labels=[category('Right'),category('Left')];
  bad[6].z=Infinity;
  for(const invalid of [undefined,null,[],bad,bad.slice(0,5),Array(21)]){
    const r=attachHands({},{landmarks:[invalid,good],handedness:labels});
    assert.equal(r.leftHandLandmarks,good);
    assert.equal(r.leftClassification,labels[1][0]);
    assert.equal(r.rightHandLandmarks,undefined);
    assert.equal(r.rightClassification,undefined);
  }
  assert.equal(attachHands({},{landmarks:[bad,[]]}).leftHandLandmarks,undefined);
});

test('a reliable label prevails over wrist history during a rapid crossing',()=>{
  const previous={leftHandLandmarks:hand(.9),rightHandLandmarks:hand(.1)};
  const right=hand(.88),left=hand(.15);
  const frame=attachHands({},{landmarks:[right,left],handedness:[category('Right'),category('Left')]},previous);
  assert.equal(frame.leftHandLandmarks,left);
  assert.equal(frame.rightHandLandmarks,right);
});

test('a missing wrist cannot steal a close track and a stale wrist can be reacquired',()=>{
  const left=hand(.8);
  const near=attachHands({},{landmarks:[left],handedness:[category('Right',NaN)]},{leftHandLandmarks:hand(.79)});
  assert.equal(near.leftHandLandmarks,left);
  const afterJump=attachHands({leftHandLandmarks:hand(.79)},{landmarks:[left]},
    {leftHandLandmarks:hand(.1),rightHandLandmarks:hand(.15)});
  assert.equal(afterJump.leftHandLandmarks,left);
  const ambiguous=attachHands({},{landmarks:[left]});
  assert.equal(ambiguous.rightHandLandmarks,undefined,'no arbitrary right side without evidence');
});

test('focused search preserves the true crop-space coordinates without inventing another hand',()=>{
  const anchor={leftHandLandmarks:hand(.62),rightHandLandmarks:hand(.36)};
  const roi=handRegion(anchor,640,480);
  assert.ok(roi && roi.w<640 && roi.h<480);
  assert.equal(handRegion(anchor,640,480,roi),roi,'keep the palm search stable');
  assert.equal(handRegion({leftHandLandmarks:hand(.2)},640,480),null);
  assert.equal(handRegion({leftHandLandmarks:hand(.85),rightHandLandmarks:hand(.05)},640,480),null);
  const observation={landmarks:[hand(.5)]};
  const output=restoreHandRegion(observation,roi);
  assert.equal(output.landmarks.length,1);
  assert.equal(output.landmarks[0][0].x,(roi.x+.5*roi.w)/640);
  assert.equal(output.landmarks[0][0].y,(roi.y+.4*roi.h)/480);
  assert.equal(output.landmarks[0][1].z,-.01*roi.w/640);
});

test('live GPU primes beside body tracking, focuses after a miss and rejects stale pose',async t=>{
  const {createUzslEngine}=await import('./uzsl-runtime.js');
  let now=0,primed,refresh,handCount=0,bodyCount=0,failGPU=false;
  const seen=[],crops=[],workers=[];
  t.mock.method(performance,'now',()=>now);
  function stub(name,value) {
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];});
  }
  stub('WebGL2RenderingContext',class {});
  stub('OffscreenCanvas',class {});
  stub('document',{createElement:()=>({getContext:()=>null})});
  stub('createImageBitmap',async(...args)=>{
    if (args.length===5) crops.push(args.slice(1));
    return {close(){}};
  });
  stub('Worker',class {
    constructor(url){this.path=String(url);workers.push(this);}
    postMessage(data){
      if(data.delegate)this.delegate=data.delegate;
      if(data.options)this.options=data.options;
      const reply=(value,error)=>queueMicrotask(()=>this.onmessage({data:{value,error}}));
      if(!data.image)return reply(true);
      if(this.path.includes('holistic')){
        const body=()=>reply({faceLandmarks:[{},{x:.51,y:.2}],
          leftHandLandmarks:hand(.62),rightHandLandmarks:hand(.36)});
        if(++bodyCount<=3)now+=380;
        if(bodyCount===7)refresh=body;
        else body();
      } else {
        ++handCount;
        if(handCount===1){primed=()=>reply({landmarks:[],delegate:this.delegate});return;}
        if(failGPU && this.delegate==='GPU')return reply(null,'lost GPU');
        reply({landmarks:handCount===2?[hand(.6)]:[hand(.62),hand(.36)],
          handedness:[category('Left'),category('Right')],delegate:this.delegate});
      }
    }
    terminate(){this.terminated=true;}
  });
  const engine=await createUzslEngine(frame=>seen.push(frame),new AbortController().signal,true);
  const next=async time=>{
    now=time;
    await engine.track({videoWidth:640,videoHeight:480},false,false,time);
    return seen.at(-1);
  };
  const idle=()=>new Promise(resolve=>setImmediate(resolve));
  try {
    await idle();
    assert.equal(workers.find(w=>w.path.includes('holistic')).options.modelComplexity,1);
    assert.equal(workers.length,2,'do not compile competing shaders before measuring Lite');
    for(const time of [-1200,-800,-400]){now=time;await engine.track({videoWidth:640,videoHeight:480},true,true,time);}
    seen.length=0;
    now=0;await engine.track({videoWidth:640,videoHeight:480},true,true,0);
    await idle();
    assert.equal(workers.at(-1).delegate,'GPU');
    await next(20);
    await next(40);
    assert.equal(handCount,1,'GPU never has two outstanding detections');
    assert.equal(seen.length,3,'the warmup did not stall or duplicate the two real frames');
    primed();
    await idle();
    const miss=await next(80);
    assert.equal(miss.fast,true);
    assert.equal(miss.rightHandLandmarks,undefined,'an old anchor must not supply a missing hand');
    const focused=await next(120);
    assert.equal(crops.length,1);
    assert.equal(focused.leftHandLandmarks.length,21);
    assert.equal(focused.rightHandLandmarks.length,21);
    assert.equal(focused.anchorAgeMs,80);
    const stale=await next(1100);
    assert.ok(stale.anchorAgeMs>950);
    assert.equal(stale.faceLandmarks,undefined);
    assert.equal(stale.cameraIssue,'slow');
    assert.equal(bodyCount,7,'only one background body refresh is in flight');
    refresh();
    await idle();
    assert.equal(seen.length,6,'late body results must not reenter the sequence');
    failGPU=true;
    await assert.rejects(next(1140),/lost GPU/);
    await idle();
    assert.equal(workers.at(-1).delegate,'CPU');
    assert.equal((await next(1180)).delegate,'CPU');
  } finally {await engine.close();}
  assert.ok(workers.every(w=>w.terminated));
});

test('the actual Holistic worker falls back once on GPU compilation or first frame failure',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {runInNewContext}=await import('node:vm');
  const code=await readFile(new URL('../public/vision/holistic/track-worker.js',import.meta.url),'utf8');
  for(const failure of ['init','frame','both']){
    const replies=[],devices=[];
    let closes=0,images=0;
    class Graph {
      h={h:{listeners:[{outs:{image:true}}]},K:true};
      setOptions(settings){this.cpu=settings.useCpuInference;devices.push(this.cpu);}
      onResults(fn){this.emit=fn;}
      async initialize(){if(failure==='init'&&!this.cpu)throw Error('compile');}
      async send(){
        if(!this.cpu || failure==='both')throw Error('failed');
        this.emit({faceLandmarks:[{x:.1,y:.2}]});
      }
      async close(){closes++;}
    }
    const self={Holistic:Graph,postMessage:data=>replies.push(data)};
    runInNewContext(code,{self,importScripts(){}});
    await self.onmessage({data:{options:{modelComplexity:0,useCpuInference:false}}});
    await self.onmessage({data:{image:{close(){images++;}}}});
    assert.equal(replies.length,2);
    assert.equal(replies[0].value,true);
    if(failure==='both')assert.equal(replies[1].error,'failed');
    else assert.equal(replies[1].value.delegate,'CPU');
    assert.deepEqual(devices,[false,true]);
    assert.equal(closes,1);
    assert.equal(images,1);
  }
});
