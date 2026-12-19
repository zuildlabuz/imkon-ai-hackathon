import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright-core';
import {setTimeout as later} from 'node:timers/promises';
// Five-minute opt-in browser regression. Only synthetic sign messages and
// the explicitly supplied recording are processed. Uses actual provider quota.
const origin='http://127.0.0.1:4178';
const asset=process.argv[2];
const {IMKON_QA_USERNAME:user,IMKON_QA_PASSWORD_FILE:file,IMKON_QA_AUDIO:sample}=process.env;
if(!user||!file||!sample||!/^index-[a-zA-Z0-9_-]{8}\.js$/.test(asset)) {
  throw Error('Set IMKON_QA_USERNAME, IMKON_QA_PASSWORD_FILE, IMKON_QA_AUDIO and provide the expected index script filename.');
}
const ff=process.env.FFMPEG || 'ffmpeg';
const bytes=execFileSync(ff,['-loglevel','error','-threads','1','-i',sample,'-ar','16000','-ac','1','-f','f32le','-']);
const samples=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
const rms=a=>Math.sqrt(a.reduce((sum,x)=>sum+x*x,0)/a.length);
let seed=51529090,slow=0,mid=0;
const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296-.5);
const noise=Float32Array.from(samples,()=>{
  const white=rand()+rand()+rand()+rand()+rand()+rand();
  slow=.944*slow+.056*white;
  mid=.65*mid+.35*white;
  return slow+mid*.4+.047*white;
});
const wav=snr=>{
 const amp=snr===null?0:rms(samples)/rms(noise)*10**(-snr/20);
 const mixed=Float32Array.from(samples,(x,i)=>x+amp*noise[i]);
 const gain=.98/Math.max(1,mixed.reduce((a,b)=>Math.max(a,Math.abs(b)),0));
 const data=Buffer.alloc(44+mixed.length*2);
 data.write('RIFF',0);data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);
 data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(16000,24);data.writeUInt32LE(32000,28);
 data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(data.length-44,40);
 mixed.forEach((x,i)=>data.writeInt16LE(Math.round(gain*x*32767),44+2*i));
 return new Blob([data],{type:'audio/wav'});
};
const password=(await readFile(file,'utf8')).trim();
const browser=await chromium.launch({headless:true,channel:'chrome',args:[...(process.platform==='darwin'?['--use-gl=angle','--use-angle=metal']:[]),'--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--autoplay-policy=user-gesture-required']});
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const guard=(v,msg)=>{if(!v)throw Error(msg)};
const words=['Metro','Bozor','Kitob'];
const reply=['Rahmat','Assalomu alaykum','Iltimos','Kitobni oching','Ko‘rishamiz','Futbol','Tushundim','Uchrashuv','Kutaman','Rahmat'];
let started,errors=0;
const pairs=[];
async function tab(i,audio) {
 const p=await browser.newPage({viewport:i===2?{width:390,height:844}:{width:1050,height:720},reducedMotion:'reduce'});
 p.setDefaultTimeout(30000);p.on('pageerror',()=>errors++);
 await p.addInitScript(({audio})=>{
   window.played=0;window.signs=[];
   // The primed Audio object is detached from the DOM. Listen on it
   // directly, once per playback, including when a cached URL is repeated.
   const play=HTMLMediaElement.prototype.play;
   const observed=new WeakSet();
   HTMLMediaElement.prototype.play=function(...args){
     if(this instanceof HTMLAudioElement&&!observed.has(this)) {
       observed.add(this);
       this.addEventListener('ended',()=>{
         if(this.src.startsWith('blob:') && this.currentTime>.15 && !this.muted && this.volume>0)window.played++;
       },true);
     }
     return play.apply(this,args);
   };
   new MutationObserver(()=>{const t=document.querySelector('.avatar-surface:not([hidden])')?.getAttribute('aria-label');if(t&&t!==window.signs.at(-1))window.signs.push(t);}).observe(document,{childList:true,attributes:true,subtree:true,attributeFilter:['aria-label','hidden']});
   navigator.mediaDevices.getUserMedia=async o=>{
     if(!o.audio||!audio)throw Error('no physical devices');
     const ac=new AudioContext(),dest=ac.createMediaStreamDestination();
     const data=await ac.decodeAudioData(Uint8Array.from(atob(audio),c=>c.charCodeAt(0)).buffer);
     await ac.resume();
     const source=ac.createBufferSource();source.buffer=data;source.connect(dest);source.start(ac.currentTime+.8);
     window.micAC=ac;return dest.stream;
   };
 },{audio});
 return p;
}
async function pair(i) {
 const sound=Buffer.from(await wav([null,20,10][i]).arrayBuffer()).toString('base64');
 const a=await tab(i,sound),b=await tab(i,null);
 const r={a,b,i,voices:0,confirmed:0,cloudUploads:0,tts:0};pairs.push(r);
 a.on('response',x=>{if(x.url()===origin+'/api/speech'&&x.ok())r.tts++;});
 a.on('request',x=>{if(x.url()===origin+'/api/transcribe')r.cloudUploads++;});
 await a.goto(origin);
 guard(new URL(a.url()).origin===origin,'unexpected origin');
 guard((await a.locator('script[type=module][src]').first().getAttribute('src')).endsWith(asset),'asset');
 await button(a,'Kirish').click();guard(new URL(a.url()).origin===origin,'login origin');await a.locator('#username').fill(user);await a.locator('#password').fill(password);
 await a.locator('.login-form button[type=submit]').click();await a.locator('#participant-name').fill('Ovoz '+i);
 await a.locator('.create-room').click();await a.locator('.live-room').waitFor();guard(new URL(a.url()).origin===origin,'room origin');await b.goto(a.url());
 await b.locator('#participant-name').fill('Ishora '+i);await b.locator('.role-options label').last().click();
 const admitted=b.waitForResponse(x=>x.url().endsWith('/api/rooms/join'));
 await b.locator('.create-room').click();
 const {code,token}=await (await admitted).json();
 r.sendSign=async word=>{
   const res=await b.request.post(origin+'/api/rooms/'+code+'/action',{headers:{Origin:origin,Authorization:'Bearer '+token},data:{id:crypto.randomUUID(),type:'message',kind:'sign',text:word}});
   guard(res.ok(),'sign request');
 };
 await button(a,'Ishtirokchilar 2/2').waitFor();
 await b.locator('.sign-poster').waitFor({timeout:10000});
 guard(!await b.locator('.avatar-surface canvas').count(),'unexpected idle avatar context');
}
const stamp=()=>Math.round((Date.now()-started)/1000);
async function turn(r,n) {
 const {a,b,i}=r;
 if(n===0||n===10){
   await button(a,'Mikrofonni yoqish').click();
   const row=b.locator('.room-message:not(.my-message)[data-kind=voice] p').nth(r.voices);
   try{
    await row.waitFor({timeout:25000});
    const text=await row.textContent();
    const matched=/assalomu alaykum.*iltimos.*kitobni oching/i.test(text);
    console.log('voice',i,stamp(),{matched});
    if(!matched)errors++;
    if(matched && n===0)await b.locator('.avatar-surface canvas').first().waitFor({timeout:50000});
    r.voices++;
   } finally{await button(a,'Mikrofonni o‘chirish').click();}
 }else if(n%2){
   await r.sendSign(words[(n===1?i:i+1)%3]);
   await b.locator('.my-message .msg-playback[data-state=played]').nth(r.confirmed).waitFor({timeout:22000});
   r.confirmed++;
 }else{
   const input=a.locator('.room-composer input');
   await input.fill(reply[(n/2+i)%reply.length]);await input.press('Enter');
 }
}
try{
 await Promise.all([0,1,2].map(pair));
 console.log('Three pairs ready. Clean +20 +10 dB, sign messages injected after recognition, native TTS and STT.');
 started=Date.now();
 for(let n=0;n<=20;n++) {
  await later(Math.max(0,started+15000*n-Date.now()));
  await Promise.all(pairs.map(r=>turn(r,n).catch(e=>{errors++;console.log('turn failed',n,r.i,e.name,e.stack?.split('\n').find(t=>t.includes('.mjs:'))?.split('.mjs:').at(-1));})));
  if(n%4===0)console.log(stamp(),pairs.map(r=>[r.voices,r.confirmed,r.cloudUploads,r.tts]));
 }
 await later(2300);
 for(const {a,b,i,voices,confirmed,cloudUploads} of pairs) {
   const audit=async p=>p.locator('.room-message').evaluateAll(list=>list.map(el=>[el.getAttribute('data-kind'),el.querySelector('p').textContent,el.classList.contains('my-message'),el.querySelector('.msg-author strong').textContent]));
   const l=await audit(a),r=await audit(b),played=await a.evaluate(()=>window.played),signs=await b.evaluate(()=>window.signs);
   const ok=l.length===21&&l.length===r.length&&l.every(([k,t,m,user],j)=>k===r[j][0]&&t===r[j][1]&&r[j][2]!==m&&(m?user==='Siz'&&r[j][3]==='Ovoz '+i:user==='Ishora '+i&&r[j][3]==='Siz'));
   console.log({i,voices,confirmed,cloudUploads,played,messages:l.length,authors:ok,avatarSteps:signs.filter(t=>t.includes('ishorasi')).length});
   if(process.env.VITE_STT_PROVIDER!=='elevenlabs'&&cloudUploads)errors++;
   if(!ok||voices!==2||confirmed!==10||played!==10||signs.length<=2)errors++;
 }
 console.log('elapsed',stamp(),'errors',errors);
 if(errors)process.exitCode=1;
}catch(e){console.log('Failed stage',e.name,e.stack?.split('\n').filter(t=>t.includes('.mjs:')).map(t=>t.split('.mjs:').pop()).slice(0,3));process.exitCode=1;}
finally{await Promise.allSettled(pairs.flatMap(({a,b})=>[a,b]).map(p=>p.locator('.leave-button').click({timeout:3200})));await browser.close();}
