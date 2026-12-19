import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {clipTiming,restTime,sourceTime,transitionTime} from './sign-timing.js';
import {makeLexicon,planSigns,loadMotion,drawMotion} from './sign-playback.js';

test('spoken forms reuse recorded signs and the entire hand motion stays in view', async t => {
  const assets = new URL('../public/',import.meta.url);
  const index = JSON.parse(await readFile(new URL('vision/sign-motion/index.json',assets)));
  const lexicon = makeLexicon(index);
  const phrase = planSigns('Salom! Assalomu alaykum. Rahmat. Iltimos, kitobni oching.',lexicon);
  assert.deepEqual(phrase.map(step => step.entry.name.toLowerCase()), [
    'assalomu alaykum','assalomu alaykum','rahmat','iltimos','kitob','ochish'
  ]);
  assert.equal(planSigns('Ochmang',lexicon)[0].kind,'text');
  t.mock.method(globalThis,'fetch',async url => new Response(await readFile(new URL(url.slice(1),assets))));
  const motion = await loadMotion(index.Rahmat,new AbortController().signal);
  const check = (x,y) => assert.ok(x>=0 && x<=480 && y>=0 && y<=320);
  const ctx = {beginPath(){},stroke(){},fill(){},fillRect(){},moveTo:check,lineTo:check,ellipse:check,arc:check};
  const canvas = {width:480,height:320,getContext:()=>ctx};
  for (let frame=0;frame<motion.frames;frame++) {
    drawMotion(canvas,motion,frame*motion.seconds/(motion.frames-1));
  }
});

let playerBundle;
async function playerSource() {
  playerBundle ??= build({
    stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
      import {createRoot} from 'react-dom/client';
      import SignPlayback from './src/SignPlayback.jsx';
      const root=createRoot(document.getElementById('root'));
      window.show=(id,text,cameraActive=false,queued=0)=>root.render(<SignPlayback
        cameraActive={cameraActive} queued={queued} utterance={id==null?null:{id,text}} onFinish={window.complete}/>);
      window.dispose=()=>root.unmount();
    `},
    bundle:true,write:false,platform:'browser',jsx:'automatic',define:{'import.meta.url':'"https://imkon.test/player.js"','process.env.NODE_ENV':'"production"'}
  });
  return (await playerBundle).outputFiles[0].text;
}


test('camera-only and text replies open no 3D renderer and an actual sign releases it when finished',async t=>{
  const dom=new JSDOM('<div id="root"></div>',{runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window,requests=[],finished=[],callbacks=new Map();
  let started=0,stopped=0,time=0,id=0;
  const element=selector=>w.document.querySelector(selector);
  async function until(done) {
    for(let n=0;n<180&&!done();n++){
      const work=[...callbacks.values()];
      callbacks.clear();
      time+=50;
      for(const fn of work)fn(time);
      await new Promise(resolve=>setTimeout(resolve,2));
    }
    assert.ok(done(),w.document.body.textContent);
  }
  w.WebGL2RenderingContext=class {};
  w.HTMLCanvasElement.prototype.transferControlToOffscreen=()=>({});
  w.ResizeObserver=class {observe(){} disconnect(){}};
  w.Worker=class {
    constructor(){started++;}
    postMessage(){queueMicrotask(()=>this.onmessage?.({data:'ready'}));}
    terminate(){stopped++;this.onmessage=null;}
  };
  w.requestAnimationFrame=fn=>{callbacks.set(++id,fn);return id;};
  w.cancelAnimationFrame=id=>callbacks.delete(id);
  w.fetch=async url=>{
    requests.push(url);
    return url.endsWith('.json') ? Response.json({Bir:[0,0,3,.48]}) : new Response(new Uint8Array(3*195*2));
  };
  w.complete=id=>finished.push(id);
  w.eval(await playerSource());
  t.after(()=>{w.dispose();w.close();});
  w.show(null,null,true);
  await until(()=>element('.sign-poster'));
  assert.equal(element('canvas'),null);
  assert.equal(started,0);
  assert.deepEqual(requests,[]);
  w.show(1,'Tushunmadim',true);
  await until(()=>finished.includes(1));
  assert.equal(started,0);
  w.show(2,'Bir bir',true);
  await until(()=>element('.avatar-surface canvas'));
  await until(()=>finished.includes(2)&&element('.sign-poster'));
  assert.equal(started,1);
  assert.equal(stopped,1);
  assert.equal(element('canvas'),null);
  assert.equal(callbacks.size,0);
});

test('failed sign media releases live replies while intentional pauses keep their place', async t => {
  const dom = new JSDOM('<div id="root"></div>',{runScripts:'outside-only',pretendToBeVisual:true});
  const w = dom.window, finished = [], timers = new Set();
  t.after(() => {w.dispose();w.close();});
  w.complete = id => finished.push(id);
  w.setInterval = fn => {timers.add(fn);return fn;};
  w.clearInterval = fn => timers.delete(fn);
  const tick = () => {for (const fn of timers) fn();};
  const element = selector => w.document.querySelector(selector);
  const waitFor = async check => {
    const deadline = Date.now()+2500;
    while (!check()) {
      assert.ok(Date.now()<deadline, 'Expected player state. Actual: '+w.document.body.textContent);
      await new Promise(resolve => setTimeout(resolve,5));
    }
  };
  const media = w.HTMLMediaElement.prototype;
  media.play = () => Promise.reject(new Error('blocked'));
  media.pause = () => {};
  w.fetch = () => Promise.reject(new Error('offline'));
  w.eval(await playerSource());

  w.show(1,'🙂…');
  await waitFor(() => finished.includes(1) && element('[role=status]')?.textContent.includes('yozuvda'));
  w.show(2,'Kitob');
  await waitFor(() => finished.includes(2) && element('[role=alert]'));
  w.fetch = async url => url.endsWith('.json') ? Response.json({Bahor:[0,0,2,.5]}) : new Response(null,{status:404});
  element('[role=alert] button').click();
  await waitFor(() => element('[role=alert]')?.textContent.includes('videosini'));
  w.show(3,'Bahor');
  await waitFor(() => finished.includes(3) && element('[role=alert]'));
  media.play = () => new Promise(()=>{});
  w.show(4,'Kitob');
  await waitFor(() => timers.size===1 && element('video'));
  element('.uzsl-actions .dark').click();
  await waitFor(() => !timers.size);
  for (let i=0;i<10;i++) tick();
  assert.equal(finished.includes(4),false);
  element('.uzsl-actions .dark').click();
  await waitFor(() => timers.size===1 && element('video'));
  for (let i=0;i<10;i++) tick();
  await waitFor(() => finished.includes(4) && element('[role=alert]') && !timers.size);
  assert.equal(finished.filter(id=>id===4).length,1);
  media.play = async () => {};
  w.show(5,'Kitob');
  await waitFor(() => timers.size===1 && element('video'));
  element('video').dispatchEvent(new w.Event('ended'));
  await waitFor(() => finished.includes(5) && !timers.size);
  assert.equal(element('[role=alert]'),null);
});

test('the greeting and the spoken example use real 3D clips, with video fallback kept separate from recognition', async t => {
  const assets = new URL('../public/',import.meta.url);
  const index = JSON.parse(await readFile(new URL('vision/sign-motion/index.json',assets)));
  const lexicon = makeLexicon(index);
  t.mock.method(globalThis,'fetch',async url => new Response(await readFile(new URL(url.slice(1),assets))));
  const clips=[...lexicon.words.values()].filter(entry=>entry.playbackMotion);
  assert.equal(clips.length,38);
  for(const clip of clips) {
    assert.ok(clip.video && !clip.motion);
    const data=await loadMotion(clip.playbackMotion,new AbortController().signal);
    assert.equal(data.frames,32);
    assert.ok(data.points.some(value=>value!==0));
  }
  const sentence=planSigns('Assalomu alaykum. Iltimos, kitobni oching',lexicon);
  assert.equal(sentence.length,4);
  assert.ok(sentence.every(step=>step.entry?.motion||step.entry?.playbackMotion));
  assert.ok(planSigns('Stakan',lexicon)[0].entry.video);
});

test('3D blends surround complete signs, keep the final caption, and pause and replay cleanly', async t => {
  const dom = new JSDOM('<div id="root"></div>',{runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window, requests=[], frames=[], finished=[], callbacks=new Map();
  let now=0, nextFrame=0;
  const button=()=>w.document.querySelector('.uzsl-actions .dark');
  const caption=()=>w.document.querySelector('.sign-step b')?.textContent;
  const advance=async()=>{
    now+=40;
    const pending=[...callbacks.values()];
    callbacks.clear();
    for (const fn of pending) fn(now);
    await new Promise(resolve=>setTimeout(resolve,1));
  };
  async function until(check) {
    for (let n=0; n<250 && !check(); n++) await advance();
    assert.ok(check(), 'Timed out at '+JSON.stringify(frames.at(-1))+' '+w.document.body.textContent);
  }
  w.requestAnimationFrame=fn=>{callbacks.set(++nextFrame,fn);return nextFrame;};
  w.cancelAnimationFrame=id=>callbacks.delete(id);
  w.WebGL2RenderingContext=class {};
  w.ResizeObserver=class { observe() {} disconnect() {} };
  w.HTMLCanvasElement.prototype.transferControlToOffscreen=()=>({});
  w.Worker=class {
    postMessage({canvas,size,motion,time,blend}) {
      if (!canvas && !size) {
        if (motion!==undefined) this.current=motion;
        frames.push({clip:this.current?.seconds ?? null, time, blend, caption:caption()});
      }
      queueMicrotask(()=>this.onmessage?.({data:'ready'}));
    }
    terminate() { this.onmessage=null; }
  };
  w.fetch=async url=>{
    if (url.endsWith('.json')) return Response.json({Bir:[0,0,3,.48],Ikki:[1,0,3,.56]});
    requests.push(url.split('/').at(-1));
    return new Response(new Uint8Array(3*195*2));
  };
  w.complete=id=>finished.push(id);
  w.eval(await playerSource());
  t.after(()=>{w.dispose();w.close();});
  w.show(1,'Bir ikki');
  await until(()=>frames.some(f=>f.clip===.48 && f.blend>0 && f.blend<1));
  assert.deepEqual(requests,['0.bin','1.bin'],'the second clip is prefetched during the first');
  button().click();
  await until(()=>button().textContent.includes('Ijro etish'));
  const paused=frames.at(-1);
  for(let i=0;i<8;i++)await advance();
  assert.deepEqual(frames.at(-1),paused);
  button().click();
  await until(()=>frames.some(f=>f.clip===null && f.blend>0 && f.blend<1));
  assert.equal(caption(),'Ikki');
  assert.equal(w.document.querySelector('.sign-transcript').textContent,'Bir ikki');
  assert.equal(finished.length,0);
  await until(()=>finished.length===1 && button().textContent.includes('Qayta ijro'));
  const first=frames.filter(f=>f.clip===.48), second=frames.filter(f=>f.clip===.56);
  for (const sequence of [first,second]) {
    assert.equal(sequence[0].blend,0);
    assert.ok(sequence.some(f=>f.blend>0 && f.blend<1));
    assert.ok(sequence.some(f=>f.time===0 && f.blend===1));
    assert.ok(sequence.every(f=>f.time===0 || f.blend===1));
    assert.equal(sequence.at(-1).time,sequence.at(-1).clip);
  }
  assert.equal(frames.indexOf(first.at(-1))+1,frames.indexOf(second[0]),'no rest pose between words');
  assert.equal(frames.at(-1).clip,null);
  assert.equal(frames.at(-1).blend,1);
  assert.equal(requests.length,2,'prefetch avoids redundant fetches');
  assert.equal(callbacks.size,0,'no idle animation loop');
  const beforeReplay=frames.length;
  button().click();
  await until(()=>finished.length===2);
  assert.deepEqual(finished,[1,1]);
  assert.equal(frames[beforeReplay].time,0);
  assert.equal(frames[beforeReplay].blend,0);
  assert.equal(frames.at(-1).clip,null);
  w.show(2,'Bir');
  await until(()=>finished.length===3 && button().textContent.includes('Qayta ijro'));
  button().click();
  await until(()=>finished.length===4);
  assert.deepEqual(finished,[1,1,2,2]);
  w.show(3,'Bir ikki');
  await until(()=>frames.at(-1).time>0);
  const interrupted=frames.length;
  w.show(4,'…');
  await until(()=>finished.includes(4) && frames.at(-1).clip===null && frames.at(-1).blend===1);
  assert.ok(frames.slice(interrupted).some(f=>f.clip===null && f.blend>0 && f.blend<1));
  assert.ok(!finished.includes(3),'a replaced utterance cannot consume another queued reply');
  assert.equal(callbacks.size,0);
});

test('conversation timing preserves ordered hand and face samples in every motion pack',async t=>{
  const root=new URL('../public/',import.meta.url);
  const index=JSON.parse(await readFile(new URL('vision/sign-motion/index.json',root)));
  const letters=new Set(Array.from(makeLexicon(index).letters.values(),entry=>entry.motion));
  const clips=[...Object.values(index),...Array.from(makeLexicon(index).words.values(),entry=>entry.playbackMotion).filter(Boolean)];
  t.mock.method(globalThis,'fetch',async url=>new Response(await readFile(new URL(url.slice(1),root))));
  const signal=new AbortController().signal;
  assert.equal(clips.length,1494);
  assert.equal(letters.size,28);
  for(const track of clips){
    const data=await loadMotion(track,signal);
    const kind=letters.has(track) ? 'letter' : 'word';
    const timing=clipTiming(data,{kind});
    const {start,end,duration}=timing;
    assert.equal(data.seconds,track[3]);
    assert.ok(start>=0 && end<=data.seconds && start<end);
    assert.ok(duration>0 && duration<=data.seconds);
    if(kind==='letter'){
      assert.ok(start>0 && end<data.seconds);
      assert.ok(duration>=.3 && duration<=.65);
    }
    assert.equal(sourceTime(timing,0),start);
    let previous=start;
    for(let i=1;i<=30;i++){
      const time=sourceTime(timing,duration*(i/30));
      assert.ok(time>previous && time<=end);
      previous=time;
    }
    assert.equal(previous,end);
  }
});

test('spoken Uzbek keeps clauses, compound verbs, time and number expressions together',async()=>{
  const root=new URL('../public/vision/sign-motion/index.json',import.meta.url);
  const lex=makeLexicon(JSON.parse(await readFile(root)));
  for (const [sentence,expected] of [
    ['Salom! Menga yordam bera olasizmi? Iltimos, yana bir marta ayting.', ['assalomu alaykum','Yordam bermoq','iltimos','Takrorlamoq']],
    ['Mehmonxonaga boraman. Metro bekatida uchrashamiz.', ['mehmonxona','Bormoq','Metro bekati','Uchrashuv']],
    ['Мен бугун бозорга бораман. Кечки соат 18:20', ['Bozor','Bormoq','Kechki soat 18_20']],
    ['Yigirma ming so‘m. Besh daqiqadan keyin kelaman.', ['20 000','So‘m','5 daqiqa','Kelmoq']],
    ['Guruhimiz bilan suhbatlashamiz. Qo‘ng‘iroq qilaman.', ['Guruh','Gaplashmoq','Qo‘ng‘iroq qilmoq']],
    ['Ko‘rsatib bering. Yozib bering. Tushuntirib bering.', ['Ko‘rsatmoq','Yozmoq','Tushuntirmoq']]
  ]) {
    const sequence=planSigns(sentence,lex);
    assert.deepEqual(sequence.map(s=>s.entry?.name),expected,sentence);
    assert.ok(sequence.every(s=>s.kind==='word' && s.from<s.to && s.to<=sentence.length));
  }
  assert.equal(lex.words.has('yordam bera olasizmi'),false,'no playback alias may enter camera verification');
  const ru=planSigns('Мен ишлаяпман',lex);
  assert.ok(ru[0].partial);
  assert.equal('Мен ишлаяпман'.slice(ru[0].from,ru[0].to),'ишлаяпман');
});
test('unknown phrases and unrecorded negatives stay intact without spelling or positive substitution',async()=>{
  const lex=makeLexicon(JSON.parse(await readFile(new URL('../public/vision/sign-motion/index.json',import.meta.url))));
  for(const words of ['Kitobni ochmang','Men bormayman','Kasalxona kerak emas','Tushunmadim','Gapira olmayman','Siz qayerdasiz','Jasurbek Akbarov','Besh yuz ming so‘m','1,5 soat','5–7 daqiqa']){
    const steps=planSigns(words,lex);
    assert.deepEqual(steps.map(s=>[s.kind,s.text]),[['text',words]]);
  }
  assert.deepEqual(planSigns('Salom, yaxshimisiz?',lex).map(s=>s.kind),['word','text']);
  assert.deepEqual(planSigns('Tushunmadim. Qayta ayting, iltimos.',lex).map(s=>s.kind),['text','word','word']);
});
test('phrase rhythm holds punctuation and allows complete dense motions',async t=>{
  const root=new URL('../public/',import.meta.url);
  const lex=makeLexicon(JSON.parse(await readFile(new URL('vision/sign-motion/index.json',root))));
  t.mock.method(globalThis,'fetch',async url=>new Response(await readFile(new URL(url.slice(1),root))));
  const [start,middle,end,final]=planSigns('Salom, bozor bozor. Bozor!',lex);
  const signal=new AbortController().signal;
  const hello=await loadMotion(start.entry.playbackMotion,signal);
  const clip=await loadMotion(middle.entry.motion,signal);
  const intro=clipTiming(hello,start,middle),active=clipTiming(clip,middle,end),closing=clipTiming(clip,end,final);
  assert.ok(intro.duration>=1 && intro.pause>0);
  assert.ok(closing.duration>active.duration && closing.pause>intro.pause);
  assert.equal(clipTiming(clip,final).pause,0);
  assert.ok(transitionTime(final,3)>transitionTime(end,2));
  assert.ok(restTime>.17);
});

test('number endings, hunger and possessive compounds cannot select misleading clips',async()=>{
  const lex=makeLexicon(JSON.parse(await readFile(new URL('../public/vision/sign-motion/index.json',import.meta.url))));
  const cases=[
    ['Men soat o‘n ikkida kelaman', ['12','Kelmoq']],
    ['Соат ўн иккигача кутинг', ['12','Kutmoq']],
    ['Soat o‘n ikkini ko‘rsatmoqda', ['12','Ko‘rsatmoq']],
    ['Soat o‘n birga', ['11']],
    ['Birga boramiz', ['birga','Bormoq']],
    ['Mening qon bosimim yuqori', ['Qon bosimi']],
    ['Qon bosimingizni o‘lchang', ['Qon bosimi','O‘lchamoq']],
    ['Eshikni och', ['eshik','ochish']],
    ['Och qizil, to‘q yashil', ['Och','Qizil','To‘q','Yashil']]
  ];
  for (const [phrase,expected] of cases)
    assert.deepEqual(planSigns(phrase,lex).map(s=>s.entry?.name),expected,phrase);
  for (const phrase of ['Men och qoldim','Qorni och','Qorningiz ochmi','Qornim to‘q','Qirq ikkida kelaman','Yigirma besh mingdan']) {
    assert.deepEqual(planSigns(phrase,lex).map(s=>s.kind),['text'],phrase);
  }
  const sentence='Men soat o‘n ikkida kelaman';
  const [time]=planSigns(sentence,lex);
  assert.equal(sentence.slice(time.from,time.to),'o‘n ikkida');
  assert.ok(time.partial);
});

test('everyday requests reuse actual equivalent motions and leave missing meanings visible',async()=>{
  const lex=makeLexicon(JSON.parse(await readFile(new URL('../public/vision/sign-motion/index.json',import.meta.url))));
  for (const [phrase,expected] of [
    ['Xayrli tong!', 'assalomu alaykum'],
    ['Ko‘mak bera olasizmi?', 'Yordam bermoq'],
    ['Ruxsat etasizmi?', 'Ruxsat bermoq'],
    ['Yana bir marta takrorlang', 'Takrorlamoq'],
    ['Fikr almashaylik', 'Fikr almashish'],
    ['Dushanba kuni', 'Dushanba']
  ]) {
    const steps=planSigns(phrase,lex);
    assert.deepEqual(steps.map(s=>s.entry?.name),[expected],phrase);
    assert.ok(steps[0].entry.motion || steps[0].entry.playbackMotion);
  }
  for (const [phrase,expected] of [
    ['Sekinroq gapiring', 'Gapirmoq'],
    ['Menga yordam bera olasizmi?', 'Yordam bermoq'],
    ['Tanishganimdan xursandman', 'Tanishmoq']
  ]) {
    const steps=planSigns(phrase,lex);
    assert.deepEqual(steps.map(s=>s.entry?.name),[expected],phrase);
    assert.ok(steps[0].partial);
  }
  for (const phrase of ['Ha','Yo‘q','Yaxshimisiz?','Ismingiz nima?','Xayr'])
    assert.deepEqual(planSigns(phrase,lex).map(s=>s.kind),['text'],phrase);
});

test('spoken greetings, idioms and locations preserve clauses and original caption offsets',async()=>{
  const lex=makeLexicon(JSON.parse(await readFile(new URL('../public/vision/sign-motion/index.json',import.meta.url))));
  const line='Nima gap? Ishlar yaxshimi? Charchamayapsizmi? Ertalabki soat 08:30. Siz bozordamisiz? Men Toshkentdaman.';
  const steps=planSigns(line,lex);
  assert.deepEqual(steps.map(s=>s.entry?.name??s.kind),
    ['text','text','text','Ertalabgi soat 8_30','Bozor','Toshkent shahri']);
  assert.deepEqual(steps.map(s=>line.slice(s.from,s.to)),
    ['Nima gap','Ishlar yaxshimi','Charchamayapsizmi','Ertalabki soat 08:30','bozordamisiz','Toshkentdaman']);
  assert.ok(steps.every(s=>s.boundary==='sentence'));
  for (const [phrase,name] of [
    ['Nima gaplar?',undefined],['Gap.', 'Gap'],['Salom nima gap?', 'assalomu alaykum'],
    ['Men sizni yaxshi ko‘raman.', 'Sevmoq'],["Seni yaxshi ko'raman!",'Sevmoq'],
    ['Men sizni ko‘raman.', 'Ko‘rmoq'],['Men bu kitobni yaxshi ko‘raman.',undefined],
    ['МЕН ТОШКЕНТДАМАН.', 'Toshkent shahri'],['Bozordanman.', 'Bozor'],
    ['Ertalabki soat 08:45.',undefined],['Yarim final.', 'Yarim final']
  ]) assert.deepEqual(planSigns(phrase,lex).map(s=>s.entry?.name),[name],phrase);
  assert.equal(lex.words.has("sizni yaxshi ko'raman"),false);
});

test('fractional amounts and inflected negatives never produce misleading partial signs',async()=>{
  const lex=makeLexicon(JSON.parse(await readFile(new URL('../public/vision/sign-motion/index.json',import.meta.url))));
  for (const phrase of [
    'Bir yarim soat','Soat o‘n yarimda keling','O‘n ikki yarim','Sakkiz yarim ming so‘m',
    'Menga yordam bermasangiz','Men dori ichmasligim kerak','Kitobni ochmasligingizni so‘rayman'
  ]) assert.deepEqual(planSigns(phrase,lex).map(s=>[s.kind,s.text]),[['text',phrase]],phrase);
  assert.deepEqual(planSigns('Menga yordam bera olmasangiz, qo‘ng‘iroq qiling.',lex).map(s=>s.entry?.name??s.kind),
    ['text','Qo‘ng‘iroq qilmoq']);
});
