import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {sampleExpression} from './sign-expression.js';
import {loadMotion} from './sign-playback.js';

function capture({roll=0,size=1,move=false}={}) {
  const frames=11,width=65*3,points=new Float64Array(frames*width);
  const c=Math.cos(roll),s=Math.sin(roll);
  for(let i=0;i<frames;i++) {
    const active=move && i>=4 && i<=6;
    const up=active ? .02 : 0;
    // Subject's left eye is screen right. Close it and raise that brow
    // while the right brow lowers. Resting eyes differ slightly in width.
    const face=[
      [-.16,0],[-.06,0],[-.11,.016],[-.11,-.016],
      [.06,0],[.16,0],[.11,active ? -.014 : .015],[.11,-.015],
      [-.16,.06-up],[-.12,.09-up],[-.06,.08-up],
      [.16,.06+up],[.12,.09+up],[.06,.08+up]
    ];
    face.forEach(([x,y],j)=>{
      const at=i*width+(j+51)*3;
      points[at]=1024*((x*c-y*s)*size+.03+i*.012);
      points[at+1]=-1024*((x*s+y*c)*size+.65-i*.004)*16/9;
    });
  }
  return {frames,seconds:1,points,width};
}

test('head roll, face translation, scale and anatomical asymmetry do not invent an expression',()=>{
  const neutral=sampleExpression(null);
  const still=capture({roll:.22,size:1.25});
  assert.ok(Object.values(neutral).every(v=>v===0));
  assert.deepEqual(sampleExpression(still,.4),neutral);
  const a=sampleExpression(capture({move:true}),.46);
  const b=sampleExpression(capture({roll:-.18,size:.74,move:true}),.46);
  for(const key of Object.keys(a))assert.ok(Math.abs(a[key]-b[key])<1e-9);
  assert.ok(a.eyeBlinkLeft>.9 && a.eyeBlinkRight<.25);
  assert.ok(a.browOuterUpLeft>.35 && a.browOuterUpRight===0);
  assert.ok(a.browDownRight>.3 && a.browDownLeft===0);
});

test('missing or degenerate eye tracks fall back to neutral without NaN or fabricated blinks',()=>{
  const bad=capture({move:true});
  bad.points.fill(0);
  for(const value of [bad,undefined,{...bad,width:194},capture({size:.001})]) {
    assert.deepEqual(sampleExpression(value,.5),sampleExpression(null));
  }
  const partial=capture({move:true});
  partial.points.fill(0,5*195,6*195);
  assert.deepEqual(sampleExpression(partial,.5),sampleExpression(null));
  assert.ok(sampleExpression(partial,.4).eyeBlinkLeft>.9);
});

test('recorded Rahmat lids and brows vary with the hands, remain bounded and seek deterministically',async t=>{
  const read=path=>readFile(new URL('../public/'+path,import.meta.url));
  const index=JSON.parse(await read('vision/sign-motion/index.json'));
  t.mock.method(globalThis,'fetch',async path=>new Response(await read(path.slice(1))));
  const motion=await loadMotion(index.Rahmat,new AbortController().signal);
  const first=[...motion.points];
  const samples=Array.from({length:301},(_,i)=>sampleExpression(motion,motion.seconds*i/300));
  for(let i=samples.length-1;i>=0;i--) {
    const expr=sampleExpression(motion,motion.seconds*i/300);
    assert.deepEqual(expr,samples[i]);
    for(const v of Object.values(expr))assert.ok(v>=0 && v<=1);
  }
  assert.deepEqual([...motion.points],first);
  assert.ok(samples.some(v=>v.eyeBlinkLeft>.75 && v.eyeBlinkRight>.75));
  assert.ok(samples.some(v=>v.eyeBlinkLeft===0 && v.eyeBlinkRight===0));
  assert.ok(samples.some(v=>v.browInnerUp>.15));
  assert.ok(samples.some(v=>v.browDownLeft>.15));
  assert.deepEqual(sampleExpression(motion,-4),samples[0]);
  assert.deepEqual(sampleExpression(motion,99),samples.at(-1));
});
