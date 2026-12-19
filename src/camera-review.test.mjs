import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewChoices,decideCamera} from './camera-review.js';
import {createPersonalSigns} from './camera-dictionary.js';
import {confirmForConversation} from './sign-playback.js';

const item=(text,score)=>({text,label:text,score});
const ranks=(a=[],b=[])=>({narrow:a,broad:b});
const empty={uzslr:null,bigru:null,combined:null};
function clip(offset=0,rate=80) {
  const times=Array.from({length:16},(_,i)=>i*rate);
  const body=times.map((_,i)=>{
    const row=new Float32Array(300).fill(NaN);
    row.set([-.5,0,0,1,.5,0,0,1],44);
    for(let j=0;j<21;j++)row.set([offset+.1+i*.02,.1+j*.002,0],132+j*3);
    return row;
  });
  const frames=times.map(()=>new Float32Array(236));
  return {body,times,frames,sequence:frames};
}

test('two dedicated review checks preserve real camera times and cannot authorize speech',async()=>{
  const input=clip(),calls=[];
  const infer=async(s,b,t,r)=>{
    calls.push(t);
    assert.equal(s.length,t.length);
    assert.equal(b.length,t.length);
    r.narrow.push(item('kitob',.82),item('bosh',.11));
    return empty;
  };
  const {value}=await decideCamera({...input,infer,review:true});
  assert.deepEqual(calls,[input.times,input.times.slice(2,-2),input.times.slice(2)]);
  assert.deepEqual(value.choices,['kitob','bosh']);
  assert.ok(value.reviewOnly);
  assert.equal(await confirmForConversation(()=>assert.fail(),value,input,new AbortController().signal),false);
});
test('low, nonfinite, and temporally unstable hypotheses abstain',async()=>{
  for(const scores of [[.2],[NaN],[.8,.79],[.8,.91,.69]]) {
    let n=0;
    const infer=async(s,b,t,r)=>{r.narrow.push(item('baliq',scores[n++]));return empty;};
    assert.equal((await decideCamera({...clip(),infer,review:true})).value,null);
    assert.equal(n,scores.length);
  }
});
test('top three are unique, only the dictionary-confirmed primary retains support',()=>{
  const a=ranks([item('O‘yin',.83),item('ot',.12)],[item('kitob',.82),item('bog‘',.12)]);
  const b=ranks([item("o'yin",.84),item('ot',.11)],[item('kitob',.81),item('bog‘',.11)]);
  const x=reviewChoices(null,null,a,b);
  assert.deepEqual(x.choices,['O‘yin','kitob','ot']);
  assert.equal(x.score,undefined);
  assert.equal(x.reference,undefined);
  assert.equal(reviewChoices(null,null,a,ranks()),null);
  const dupe=ranks([item('Ko‘prik',.83)],[item("ko'prik",.84)]);
  assert.deepEqual(reviewChoices(null,null,dupe,dupe).choices,['Ko‘prik']);
});
test('DTW contradiction and model conflict let the user decide, never auto-send',async()=>{
  const uzslr=item('daraxt',.988),bigru=item('bulut',.997);
  const infer=async(s,b,t,r)=>{
    r?.narrow.push(uzslr);r?.broad.push(bigru);
    return {uzslr,bigru,combined:null};
  };
  const conflict=await decideCamera({...clip(),infer,review:true});
  assert.deepEqual(conflict.value.choices,['daraxt','bulut']);
  assert.ok(conflict.value.reviewOnly);
  assert.deepEqual((await decideCamera({...clip(),infer,center:true,review:true})).value,{reviewOnly:true});
  const chosen=await decideCamera({...clip(),review:true,nearest:()=>({text:'qor',distance:.04}),
    infer:async()=>({...empty,combined:uzslr,uzslr})});
  assert.deepEqual(chosen.value.choices,['daraxt','qor']);
  assert.ok(chosen.value.reviewOnly);
});
test('probe, file and verification paths cannot obtain fallback labels',async()=>{
  const primary=item('suv',.97);
  const infer=async(s,b,t,r)=>{assert.equal(r,undefined);return {...empty,combined:primary};};
  assert.equal((await decideCamera({...clip(),infer})).value,primary);
  assert.equal((await decideCamera({...clip(),infer,center:true,review:true})).value,primary);
});
test('paired personal signs require anchors, reject conflicting examples and clear on request',()=>{
  const signs=createPersonalSigns(),bad=clip();
  bad.body.forEach(x=>{x[47]=.01;});
  assert.ok(signs.learn('bulut',bad).error);
  assert.ok(signs.learn('bulut',clip(0,510)).error);
  assert.ok(signs.learn('bulut',clip()).next);
  assert.equal(signs.lookup(clip()),null);
  assert.ok(signs.learn('bulut',clip(2)).error);
  assert.equal(signs.learn('bulut',clip(.02,105)).saved,'bulut');
  assert.equal(signs.count,1);
  assert.ok(signs.learn('boshqa',clip(.015)).error);
  const guessed=signs.lookup(clip(.01,64));
  assert.equal(guessed.text,'bulut');
  assert.ok(guessed.personal && guessed.reviewOnly && !guessed.score);
  assert.equal(signs.lookup(clip(.5)),null);
  signs.clear();
  assert.equal(signs.count,0);
  assert.equal(signs.lookup(clip()),null);
  signs.learn('boshqa',clip(.8));signs.cancel();
  assert.ok(signs.learn('boshqa',clip(.8)).next);
});

test('a blocked first GPU frame is discarded before a single CPU retry',async t=>{
  const {createUzslEngine}=await import('./uzsl-runtime.js');
  const workers=[],packets=[];
  const stub=(name,value)=>{
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,value});
    t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];});
  };
  const set=globalThis.setTimeout;
  stub('setTimeout',(callback,ms,...args)=>set(callback,ms===6000?5:ms,...args));
  stub('WebGL2RenderingContext',class {});
  stub('OffscreenCanvas',class {});
  stub('createImageBitmap',async()=>({close(){}}));
  stub('Worker',class {
    constructor(){workers.push(this);}
    postMessage(data){
      if(data.options)this.options=data.options;
      if(data.delegate)this.delegate=data.delegate;
      if(data.image && this.options && !this.options.useCpuInference)return;
      queueMicrotask(()=>this.onmessage({data:{value:data.image?{delegate:'CPU'}:true}}));
    }
    terminate(){this.closed=true;}
  });
  const engine=await createUzslEngine(r=>packets.push(r),new AbortController().signal,true);
  try {
    await engine.track({},false,false,100);
    assert.equal(workers.length,3);
    assert.ok(workers[1].closed);
    assert.equal(workers[2].options.useCpuInference,true);
    assert.equal(workers[2].options.modelComplexity,0);
    workers[1].onmessage({data:{value:{delegate:'stale'}}});
    assert.equal(packets.length,0);
    await engine.track({},false,false,220);
    assert.deepEqual(packets.map(x=>x.delegate),['CPU']);
    let clock=0;
    t.mock.method(performance,'now',()=>{clock+=500;return clock;});
    for(let i=0;i<4;i++)await engine.track({},true,true,340+i*350);
    assert.equal(workers[3]?.delegate,'CPU','a stalled GPU must not be warmed again by the hand detector');
  }finally{engine.close();}
  assert.ok(workers.every(w=>w.closed));
});

test('an ambiguous pair must preserve its order across all three views',async()=>{
  const pair=[item('suv',.56),item('sut',.37)];
  for(const swap of [true,false]){
    let count=0;
    const infer=async(s,b,t,r)=>{
      count++;
      r.broad.push(...(swap && count===2?[...pair].reverse():pair));
      return empty;
    };
    const {value}=await decideCamera({...clip(),infer,review:true});
    if(swap)assert.equal(value,null);
    else {
      assert.deepEqual(value.choices,['suv','sut']);
      assert.ok(value.reviewOnly);
    }
  }
});
