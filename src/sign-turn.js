import {policy} from './sign-policy.js';
// Identity follows a movement, not a wall-clock timeout. A rolling overlap,
// inference delay or an unrecognised fragment cannot release a held word.
// The narrow and broad vocabularies capitalise the same Uzbek signs
// differently and use different apostrophes.
const identity=text=>text?.toLowerCase().replace(/[‘’ʻʼ`]/gu,"'").replaceAll('_',' ').trim();
export function createSignTurn(send) {
  let last, candidate;
  function reset() { last=candidate=undefined; }

  // A prefix can still become a different sign. Require the same supported
  // prediction in two growing windows before authorising an early centre pass.
  // A real endpoint always gets its own full + centre check.
  function stable(value,clip,epoch) {
    const prior=candidate;
    candidate=undefined;
    if(!clip.probe)return true;
    if(!value || value.reviewOnly || !(value.score>=policy.automatic && value.score<=1))return false;
    candidate={label:identity(value.text||value.label),start:clip.start,end:clip.end,epoch};
    return !!prior && prior.epoch===epoch && prior.label===candidate.label &&
      prior.start===clip.start && prior.end<clip.end;
  }
  function duplicate(text,clip,epoch) {
    if(!last || last.epoch!==epoch)return false;
    if(clip.end<=last.end)return true;
    return last.text===identity(text) && (clip.start<=last.end ||
      (clip.movement!==undefined && clip.movement===last.movement));
  }
  function verified(text,clip,epoch,timing) {
    candidate=undefined;
    if(duplicate(text,clip,epoch))return false;
    last={text:identity(text),end:clip.end,movement:clip.movement,epoch};
    send(text,timing);
    return true;
  }
  return {verified,stable,duplicate,reset,get pending(){return !!candidate;}};
}
