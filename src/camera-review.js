import {policy} from './sign-policy.js';
import {cameraEvidence} from './camera-dictionary.js';

const names=['narrow','broad'];
const key=text=>text.trim().toLowerCase().replace(/[‘’ʻʼ`]/gu,"'").replaceAll('_',' ').replace(/\s+/gu,' ');
const qualifies=(item,minimum)=>!!item?.text?.trim() && Number.isFinite(item.score) &&
  item.score>=minimum && item.score<=1;
const lead=(list,minimum)=>qualifies(list?.[0],minimum) &&
  list[0].score-(list[1]?.score??0)>=policy.margin;

// A runner-up may be useful, but a pair which swaps order from crop to
// crop is unstable. Require the same ordered pair across all three views.
function pair(list) {
  if(!qualifies(list?.[0],policy.pairMinimum) || !qualifies(list?.[1],policy.pairMinimum) ||
     list[0].score+list[1].score<policy.pairMass)return null;
  const ids=list.slice(0,2).map(x=>key(x.text));
  return ids[0]===ids[1]?null:JSON.stringify(ids);
}

// An uncalibrated score from the 50-way classifier is not comparable with
// one from the 1,456-way classifier. Require temporal support in its own
// model. Never manufacture three options when there is evidence for fewer.
export function reviewChoices(primary,match,ranks,center) {
  const options=new Map();
  const add=text=>{
    const id=key(text);
    if(id && !options.has(id) && options.size<policy.choices)options.set(id,text.trim());
  };
  const trusted=primary?.agreed || primary?.reference;
  if(primary && (trusted || primary.reviewOnly || qualifies(primary,policy.automatic)))add(primary.text);
  if(match && (primary || match.distance<=policy.dictionaryOnly))add(match.text);
  const stable=[];
  for(const name of names) {
    const full=ranks[name],middle=center?.[name];
    if(middle && pair(full) && pair(full)===pair(middle)) {
      add(full[0].text);
      add(full[1].text);
      continue;
    }
    if(!lead(full,policy.review))continue;
    if(middle && lead(middle,policy.review) && key(full[0].text)===key(middle[0].text)) {
      stable.push(name);
      add(full[0].text);
    } else if(lead(full,policy.model) && (trusted || primary?.reviewOnly || !center))add(full[0].text);
  }
  if(!options.size)return null;
  for(const name of stable) {
    for(const item of ranks[name].slice(1)) {
      if(qualifies(item,policy.alternate) && center[name].some(next=>
        qualifies(next,policy.alternate) && key(next.text)===key(item.text)))add(item.text);
    }
  }
  const choices=[...options.values()];
  // Only an existing strict prediction may enter the speech verifier.
  // No alternative inherits the main score or the reference flag.
  if(primary && key(primary.text)===key(choices[0]) && !primary.reviewOnly &&
     qualifies(primary,policy.automatic))return choices.length>1 ? {...primary,choices} : primary;
  return {label:choices[0],text:choices[0],choices,reviewOnly:true};
}

// Only a completed camera gesture may request suggestions. A probe, a file
// marker or a verification pass retains the original classifier contract.
export async function decideCamera({infer,nearest,verify,frames,body,times,center=false,review=false}) {
  const ranks=review && !center ? {narrow:[],broad:[]} : undefined;
  const predictions=await infer(frames,body,times,ranks);
  const match=nearest?.(body);
  const primary=cameraEvidence(predictions,body,nearest?()=>match:undefined,verify);
  const conflict=!primary && !!predictions.uzslr && !!predictions.bigru;
  if(!ranks)return {value:center && conflict?{reviewOnly:true}:primary,conflict};
  if(primary?.reference || primary?.agreed || primary?.reviewOnly ||
     qualifies(primary,policy.automatic) || conflict) {
    return {value:reviewChoices(primary,match,ranks),conflict};
  }
  if(!names.some(name=>lead(ranks[name],policy.review) || pair(ranks[name])))return {value:null,conflict};
  // Only borderline candidates need another neural pass. Preserve timestamps
  // on a real device. File-style fixtures use the fixed 32-step representation.
  const trim=Math.max(1,Math.round(frames.length/8));
  const check=async endTrim=>{
    const crop=values=>times?values.slice(trim,values.length-endTrim):
      Array.from({length:32},(_,i)=>values[trim+Math.round(i*(31-trim-endTrim)/31)]);
    const repeat={narrow:[],broad:[]};
    await infer(crop(frames),crop(body),times && crop(times),repeat);
    return repeat;
  };
  const repeat=await check(trim);
  if(!reviewChoices(primary,match,ranks,repeat))return {value:null,conflict};
  // A short pause can be part of the sign: restore the ending and check
  // that dropping just the transition into the sign gives the same lead.
  const ending=await check(0);
  for(const name of names) {
    if(pair(repeat[name]) && pair(repeat[name])===pair(ending[name]))continue;
    if(!lead(ending[name],policy.review) || key(ending[name][0].text)!==key(repeat[name][0]?.text??'')) {
      repeat[name]=[];
    }
  }
  return {value:reviewChoices(primary,match,ranks,repeat),conflict};
}
