import React,{useEffect,useRef,useState} from 'react';
import {Film,Square,Volume2} from 'lucide-react';
import {createUzslEngine} from './uzsl-runtime';
import {analyzeSignFile} from './sign-video';

const timestamp=s=>new Date(s*1000).toISOString().slice(s>=3600?11:14,19);
export default function SignVideo({onPhrase,speaking}) {
  const run=useRef(null),player=useRef(null);
  const [region,setRegion]=useState('full');
  const [file,setFile]=useState(null),[progress,setProgress]=useState([0,0]),[state,setState]=useState('idle'),[marks,setMarks]=useState([]),[error,setError]=useState('');
  useEffect(()=>()=>{run.current?.abort();run.current=null;if(file)URL.revokeObjectURL(file.url);},[file]);
  function select(e) {
    run.current?.abort();run.current=null;
    const f=e.target.files[0];setFile(f?{name:f.name,url:URL.createObjectURL(f)}:null);
    setState('idle');setError('');setMarks([]);setProgress([0,0]);
  }
  async function start() {
    if(!file||run.current)return;
    const controller=new AbortController();run.current=controller;
    setState('running');setError('');setMarks([]);setProgress([0,0]);
    try {
      await analyzeSignFile(file.url,createUzslEngine,controller.signal,
        (s,d)=>{if(!controller.signal.aborted)setProgress([s,d]);},
        (mark,merge)=>setMarks(old=>merge?[...old.slice(0,-1),mark]:[...old,mark]),region);
      if(!controller.signal.aborted)setState('done');
    } catch(e) {
      if(!controller.signal.aborted){setState('error');setError(e.message);}
    } finally {if(run.current===controller){run.current=null;if(controller.signal.aborted)setState('stopped');}}
  }
  return <section className="uzsl-camera file-signs"><h2>Videodagi ishoralar</h2>
    <label htmlFor="sign-file">Qurilmadan video tanlang</label><input type="file" accept="video/*" id="sign-file" onChange={select}/>
    {file && <video ref={player} controls playsInline preload="metadata" src={file.url} aria-label={file.name}/>}
    {file && <label>Ishora qiluvchi joylashuvi<select value={region} disabled={state==='running'||state==='stopping'} onChange={e=>{setRegion(e.target.value);setMarks([]);setState('idle');setProgress([0,0]);}}><option value="full">Butun kadr</option><option value="right">Pastki o‘ng burchak</option><option value="left">Pastki chap burchak</option></select></label>}
    <div className="uzsl-actions">{['running','stopping'].includes(state)?<button disabled={state==='stopping'} className="uzsl-secondary" onClick={()=>{setState('stopping');run.current?.abort();}}><Square size={16}/> Tahlilni to‘xtatish</button>:<button className="button dark" disabled={!file} onClick={start}><Film size={17}/> Videoni tahlil qilish</button>}</div>
    {progress[1]>0 && <><progress value={progress[0]} max={progress[1]} aria-label="Video tahlili"/><small>{timestamp(progress[0])} / {timestamp(progress[1])}</small></>}
    <p role="status">{state==='running'?'Video qurilmada tahlil qilinmoqda…':state==='done'?('Tahlil tugadi. Topilgan ishoralar soni — '+marks.length):state==='stopped'?'Tahlil to‘xtatildi.':''}</p>
    {error && <p role="alert">{error}</p>}
    {marks.length>0 && <ul className="sign-timeline" aria-label="Videoda tanilgan ishoralar">{marks.map(m=><li key={m.start+'-'+m.label}><button onClick={()=>{player.current.currentTime=m.start/1000;}}>{timestamp(m.start/1000)}–{timestamp(m.end/1000)}</button><strong>{m.text}</strong><button aria-label={m.text+' so‘zini ovozda aytish'} disabled={speaking} onClick={()=>onPhrase(m.text,true)}><Volume2 size={16}/></button></li>)}</ul>}
    <p className="uzsl-detail">Vaqt belgilari lug‘atdagi so‘z qayerda uchragan bo‘lishi mumkinligini ko‘rsatadi. So‘zni aytishdan oldin videodagi harakatni tekshiring.</p>
  </section>;
}
