import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, Hand, X} from 'lucide-react';
import {loadLexicon, planSigns} from './sign-playback.js';
import {latin} from './uzbek-phrases.js';

const pageSize = 5;
let catalog;
function loadSamples() {
  if (!catalog) catalog=loadLexicon().then(lexicon=>{
    const samples=[];
    for (const [key,entry] of lexicon.words) {
      if (!entry.motion && !entry.playbackMotion && !entry.video) continue;
      // Omit ambiguous dictionary entries that the phrase player would
      // interpret as captions or a different sign when taken out of context.
      const steps=planSigns(key,lexicon);
      if (steps.length===1 && steps[0].entry===entry) {
        samples.push({key, name:entry.name, simple:key.replaceAll("'","")});
      }
    }
    const order=new Intl.Collator('uz',{numeric:true});
    samples.sort((a,b)=>order.compare(a.key,b.key));
    return {samples,lexicon};
  }).catch(error=>{catalog=null;throw error;});
  return catalog;
}

function matches({samples,lexicon},query) {
  if (!query.trim()) return samples;
  const key=query.trim().split(/\s+/u).map(latin).join(' ').replace(/[^\p{L}\p{N}']+/gu,' ').trim();
  const simple=key.replaceAll("'","");
  if (!simple) return [];
  const steps=planSigns(key,lexicon);
  const alias=steps.length===1 && !steps[0].partial && steps[0].entry;
  const groups=[[],[],[],[]];
  for (const item of samples) {
    if (item.key===key || lexicon.words.get(item.key)===alias) groups[0].push(item);
    else if (item.key.startsWith(key)) groups[1].push(item);
    else if (item.key.includes(key)) groups[2].push(item);
    else if (item.simple.includes(simple)) groups[3].push(item);
  }
  return groups.flat();
}

export default function SignGuide({onSample,onClose}) {
  const dialog=useRef(null);
  const [data,setData]=useState(null), [attempt,setAttempt]=useState(0);
  const [query,setQuery]=useState(''), [offset,setOffset]=useState(0);
  useEffect(()=>{
    const node=dialog.current;
    if (node) node.showModal();
    return ()=>node?.close();
  },[]);
  useEffect(()=>{
    let active=true;
    loadSamples().then(items=>{if(active)setData(items);},()=>{if(active)setData(false);});
    return ()=>{active=false;};
  },[attempt]);
  const results=useMemo(()=>data?matches(data,query):[],[data,query]);
  const end=Math.min(results.length,offset+pageSize);
  const body=<div className="sign-samples">
    <label htmlFor="uzsl-sample">So‘z yoki iborani qidiring</label>
    <input type="search" id="uzsl-sample" placeholder="Masalan, rahmat yoki раҳмат" autoComplete="off" maxLength={90}
      value={query} onChange={e=>{setQuery(e.target.value);setOffset(0);}}/>
    {data===null?<p role="status">Namunalar yuklanmoqda…</p>:data===false?
      <div role="alert">Lug‘at ochilmadi. <button type="button" onClick={()=>{setData(null);setAttempt(i=>i+1);}}>Qayta urinish</button></div>:<>
        <p role="status">{results.length ?
          (query.trim()?results.length+' ta natija':data.samples.length+' ta namuna')+' · '+(offset+1)+'–'+end :
          'Namuna topilmadi. Boshqa so‘z kiriting.'}</p>
        {results.slice(offset,end).map(({key,name})=><button type="button" key={key} className="sign-preview"
          disabled={!onSample} onClick={()=>{onClose?.();onSample(key);}}>
          <span>{name}</span><Hand size={17} aria-hidden="true"/><span>Ko‘rish</span>
        </button>)}
        {results.length>pageSize&&<div className="sample-pages">
          <button type="button" disabled={!offset} onClick={()=>setOffset(offset-pageSize)}><ChevronLeft size={16}/> Oldingi</button>
          <button type="button" disabled={end===results.length} onClick={()=>setOffset(end)}>Keyingi <ChevronRight size={16}/></button>
        </div>}
        <p>Namuna faqat sizga ko‘rinadi. Kamerada tanish aniqligi ishoraga qarab farq qiladi.</p>
      </>}
  </div>;
  if (!onClose) return body;
  return <dialog className="sample-dialog" ref={dialog} aria-label="Ishora namunalari" onCancel={onClose}>
    <header><h2>Ishora namunalari</h2><button type="button" aria-label="Yopish" onClick={onClose}><X size={19}/></button></header>
    {body}
  </dialog>;
}
