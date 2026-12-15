import test from 'node:test';
import assert from 'node:assert/strict';
import {attachHands,validHand} from './hand-tracking.js';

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
