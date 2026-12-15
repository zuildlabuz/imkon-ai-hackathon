// Explicit opt-in only. Creates a real, temporary room on the production site.
// See PRODUCTION.md. Synthetic audio stays inside this test room.
import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const origin='https://imkon.terantrade.uz';
const expected=basename(process.argv[2] || '');
const transport=process.env.IMKON_QA_TRANSPORT || '';
const user=process.env.IMKON_QA_USERNAME;
const file=process.env.IMKON_QA_PASSWORD_FILE;
if(!user || !file) throw Error('Set IMKON_QA_USERNAME and IMKON_QA_PASSWORD_FILE to run the production call test.');
const pages=[], names=['Ovoz tekshiruvi A','Ovoz tekshiruvi B','Ovoz tekshiruvi C'];
let roomCode;
let browser,step='verify expected release',calls=0,intercepts=0,failed=false;
const check=ok=>{if(!ok)throw new Error('check failed');};
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const stopAfter=30000;
const pathOf=response=>new URL(response.url()).pathname;
async function newVoicePage(href,i){
  const p=await browser.newPage({viewport:i===2?{width:390,height:844}:{width:1270,height:860},isMobile:i===2,hasTouch:i===2,serviceWorkers:'block'});
  pages.push(p);
  p.setDefaultTimeout(45000);
  p.on('request',r=>{if(pathOf(r)==='/api/login')calls++;});
  // Never send any synthetic audio to an STT service.
  await p.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==origin && u.protocol!=='data:' && u.protocol!=='blob:')return r.abort();
    if(/^\/api\/(speech|transcribe)(\/|$)/.test(u.pathname)){intercepts++;return r.abort();}
    return r.continue();
  });
  await p.addInitScript(({tone,transport})=>{
    const connections=[],errors=new Set();
    const tones=[];
    // Constrain only the routing policy. Native application signaling, WebRTC
    // negotiation, event subscription, and remote audio playback stay intact.
    const Native=window.RTCPeerConnection;
    window.RTCPeerConnection=new Proxy(Native,{
      construct(target,[options]) {
        const available=options?.iceServers || [];
        const configured=available.some(o=>o.credential && /^\d+:[a-f0-9-]+$/i.test(o.username)
          && +o.username.split(':')[0] > Date.now()/1000);
        const iceServers=transport ? available.map(s=>({...s,urls:[s.urls].flat().filter(url=>url.includes('transport='+transport))})).filter(s=>s.urls.length) : available;
        const pc=new target({...options,iceServers,iceTransportPolicy:'relay'});
        pc.addEventListener('icecandidateerror',e=>errors.add(Number(e.errorCode)));
        connections.push({pc,configured});
        return pc;
      }
    });
    navigator.mediaDevices.getUserMedia=async o=>{
      if(!o.audio || o.video)throw Error('Only synthetic audio supported');
      const context=new AudioContext(),dest=context.createMediaStreamDestination();
      const oscillator=context.createOscillator(),gain=context.createGain();
      oscillator.frequency.value=tone;
      gain.gain.value=.18;
      oscillator.connect(gain).connect(dest);
      oscillator.start();
      await context.resume();
      tones.push({context,oscillator});
      return dest.stream;
    };
    window.__qaStop=async()=>{for(const {context,oscillator} of tones){oscillator.stop();await context.close();}};
    window.__qaStats=async()=>Promise.all(connections.filter(c=>c.pc.connectionState!=='closed').map(async active=>{
      const result={attempts:connections.length,iceErrors:[...errors]};
      result.slot=connections.indexOf(active);
      const {pc,configured}=active;
      result.configured=configured;
      result.state=pc.connectionState;
      result.gathering=pc.iceGatheringState;
      result.policy=pc.getConfiguration().iceTransportPolicy;
      const report=await pc.getStats(),rows=[...report.values()];
      result.relays=rows.filter(r=>r.type==='local-candidate' && r.candidateType==='relay').length;
      const pair=report.get(rows.find(r=>r.type==='transport')?.selectedCandidatePairId);
      if(pair){
        const local=report.get(pair.localCandidateId);
        result.selected=pair.state;
        result.local=local?.candidateType;
        result.remote=report.get(pair.remoteCandidateId)?.candidateType;
        result.protocol=local?.relayProtocol;
      }
      const inbound=rows.find(r=>r.type==='inbound-rtp' && r.kind==='audio');
      result.received=inbound?.packetsReceived ?? 0;
      result.energy=Number((inbound?.totalAudioEnergy || 0).toFixed(6));
      result.sent=rows.find(r=>r.type==='outbound-rtp' && r.kind==='audio')?.packetsSent ?? 0;
      result.playing=document.querySelector('.voice-caption h2')?.textContent?.includes('gapiryapti') || false;
      return result;
    }));
  },{tone:[440,659,880][i],transport});
  const [response,session]=await Promise.all([
    p.goto(href,{waitUntil:'domcontentloaded'}),
    p.waitForResponse(r=>r.url()===origin+'/api/session' && r.request().method()==='GET')
  ]);
  check(response?.status()===200 && new URL(p.url()).origin===origin && session.status()===401);
  check((await p.locator('script[type=module][src]').evaluateAll(tags=>tags.map(t=>t.src))).includes(origin+'/assets/'+expected));
  return p;
}
async function enter(p,i){
  await p.locator('#participant-name').fill(names[i]);
  check(await p.locator('input[name=mode][value=voice]').isChecked());
  if(!i)await p.locator('.capacity-pick label').last().click();
  if(i)check((await p.locator('#room-code').inputValue()).replace('-','')===roomCode);
  const path=i?'/api/rooms/join':'/api/rooms/create';
  const [response]=await Promise.all([p.waitForResponse(r=>r.url()===origin+path),p.locator('.create-room').click()]);
  check(response.status()===200 && response.headers()['cache-control']?.includes('no-store'));
  const data=await response.json();
  check(data.self?.mode==='voice' && data.iceServers?.some(s=>s.credential && s.username?.endsWith(':'+data.self.id)));
  check(data.capacity===8 && data.members.length===i+1);
  if(!i)roomCode=data.code;
  check(data.code===roomCode && data.members.every((m,j)=>m.name===names[j] && m.mode==='voice'));
  await p.locator('.voice-stage').waitFor();
  check(new URL(p.url()).searchParams.get('room')===roomCode);
}
async function stats(){
  return (await Promise.all(pages.map((p,i)=>p.evaluate(()=>window.__qaStats()).then(rows=>rows.map(s=>({...s,peer:i}))).catch(()=>[{unavailable:true}])))).flat();
}
const relay=s=>s.state==='connected' && s.policy==='relay' && s.configured && s.selected==='succeeded' && s.local==='relay';
async function awaitStats(predicate,ms){
  const until=Date.now()+ms;
  while(Date.now()<until){
    const sample=await stats();
    if(pages.every((_,i)=>sample.filter(s=>s.peer===i).length===pages.length-1) && sample.every(predicate))return sample;
    await delay(300);
  }
  throw Error('timed out');
}
async function leave(p){
  if(!await p.locator('.live-room').isVisible())return;
  const [response]=await Promise.all([
    p.waitForResponse(r=>pathOf(r).endsWith('/action') && r.request().postDataJSON()?.type==='leave',{timeout:6000}),
    p.locator('.leave-button').click({timeout:4500})
  ]);
  check(response.ok());
  await p.evaluate(()=>window.__qaStop());
}
try{
  check(/^index-[\w-]{6,}\.js$/.test(expected));
  check(['','udp','tcp'].includes(transport));
  step='launch Chrome';
  browser=await chromium.launch({channel:'chrome',headless:true,args:[
    '--mute-audio','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
    '--disable-background-timer-throttling','--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows','--autoplay-policy=no-user-gesture-required'
  ]});
  step='production release and anonymous session';
  const a=await newVoicePage(origin+'/',0);
  console.log('Release and anonymous session verified');
  step='host login';
  await button(a,'Kirish').click();
  await a.locator('#username').fill(user);
  check(new URL(a.url()).origin===origin);
  await a.locator('#password').fill((await readFile(file,'utf8')).trim());
  const [login]=await Promise.all([a.waitForResponse(r=>r.url()===origin+'/api/login'),a.locator('.login-form button[type=submit]').click()]);
  if(!login.ok())console.error('Sign-in failed',login.status());
  check(login.ok() && calls===1);
  step='host room and relay details';await enter(a,0);
  check(new URL(a.url()).origin===origin && /^[A-HJ-NP-Z2-9]{10}$/.test(new URL(a.url()).searchParams.get('room')));
  step='guest release and anonymous session';const b=await newVoicePage(a.url(),1);
  step='guest room and relay details';await enter(b,1);
  step='mobile guest via manual code';
  const c=await newVoicePage(origin+'/',2);
  await button(c,'Kod bilan kirish').click();
  await c.locator('#room-code').fill(new URL(a.url()).searchParams.get('room'));
  await enter(c,2);
  await Promise.all(pages.map(p=>button(p,'Ishtirokchilar 3/8').waitFor()));
  console.log('Three voice participants by login, invite link and manual code verified');
  step='native relay-only WebRTC and signaling';
  await awaitStats(relay,stopAfter);
  step='synthetic microphones';
  await Promise.all(pages.map(async p=>{
    await button(p,'Mikrofonni yoqish').click();
    await button(p,'Mikrofonni o‘chirish').waitFor();
  }));
  step='bidirectional audio packets and received energy';
  const first=await awaitStats(s=>relay(s) && s.received>10 && s.sent>10 && s.energy>0,12000);
  await delay(1200);
  const last=await stats();
  console.log('Audio streams',last.map(({peer,slot,protocol,received,sent})=>({peer,slot,protocol,received,sent})));
  const advanced=(old,sample)=>old.length===sample.length && sample.every(s=>{
    const before=old.find(p=>p.peer===s.peer && p.slot===s.slot);
    return before && relay(s) && s.received>before.received && s.sent>before.sent && s.energy>before.energy;
  });
  check(last.length===6 && advanced(first,last));
  step='link participant left and roster reduced';
  await leave(b);
  pages.splice(1,1);
  await Promise.all(pages.map(p=>button(p,'Ishtirokchilar 2/8').waitFor()));
  step='remaining peers retain both audio directions';
  const retained=await awaitStats(relay,12000);
  await delay(1200);
  check(advanced(retained,await stats()));
  step='mute output before testing chat';
  await Promise.all(pages.map(async p=>{
    await button(p,'Ovozni o‘chirish').click();
    await button(p,'Ovozni yoqish').waitFor();
  }));
  step='two-way text chat after departure';
  async function send(sender,receiver,text) {
    const input=sender.locator('.room-composer input');
    await input.fill(text);
    await button(sender,'Xabarni yuborish').click();
    await receiver.locator('.room-message:not(.my-message) p').filter({hasText:text}).first().waitFor();
  }
  await send(a,c,'Suhbat davom etmoqda');
  await send(c,a,'Xabarni oldim');
  await delay(400);
  check(calls===1 && intercepts===0);
  console.log('PASS: all six relay directions, surviving two-way audio and mobile chat after one participant left. No speech provider calls.');
}catch{
  failed=true;
  console.error('FAIL:',step,JSON.stringify(await stats()));
}finally{
  for(const p of [...pages].reverse()){
    try{await leave(p);}catch{failed=true;console.error('Room cleanup incomplete');}
  }
  await browser?.close().catch(()=>{});
  if(failed)process.exitCode=1;
  else console.log('All participants left');
}
