import {boundedBody,routeRoom,speechBudget,speechRates} from './rooms.js';
export {ConversationRoom} from './rooms.js';
const encoder=new TextEncoder();
const limits=new Map();
const cookieName='__Host-imkon_session';
const sessionSeconds=60*60*4;
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...extra}});
function takeLimit(key,max,windowMs,weight=1) {
 const now=Date.now();
 let entry=limits.get(key);
 if(!entry||entry.until<=now){entry={n:0,until:now+windowMs};limits.set(key,entry);}
 if(limits.size>2000)for(const [k,v]of limits)if(v.until<=now)limits.delete(k);
 if(entry.n+weight>max)return false;
 entry.n+=weight;
 return true;
}
function limitedTurn(key, message) {
 const remaining = Math.max(1, Math.ceil((limits.get(key).until-Date.now())/1000));
 return json({error:message},429,{'Retry-After':String(remaining)});
}
// Browser requests normally include a byte count. Enforce that size class
// when reading the stream, so an understated header cannot buy more turns.
// For chunked uploads authenticate first, then charge the measured bytes.
async function speechInput(request,env,user,op,scoped) {
 const {small,full,shortBytes,maxBytes}=speechRates[op];
 const key=op+':'+user?.sub;
 async function permit(weight) {
  if(scoped){
   const result=await routeRoom(request,env,user,takeLimit,weight);
   return result.status===204?null:result;
  }
  const bucket=weight?key:key+':upload';
  if(!takeLimit(bucket,speechBudget,60000,weight||small)){
   return limitedTurn(bucket,'Ovozli so‘rovlar limiti. Biroz kutib qayta urinib ko‘ring.');
  }
 }
 const length=request.headers.get('content-length');
 const charge=bytes=>bytes<=shortBytes?small:full;
 const known=length!==null && /^\d+$/.test(length);
 const weight=known?charge(Number(length)):0;
 const denied=await permit(weight);
 if(denied)return denied;
 const input=await boundedBody(request,weight===small?shortBytes:maxBytes);
 if(!input.ok||known)return input;
 return (await permit(charge(Number(input.headers.get('content-length'))))) || input;
}
const hex=bytes=>[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
const sha=async text=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(text)));
async function signingKey(secret){return crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const unb64=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
async function tokenFor(request,env){const data=b64(encoder.encode(JSON.stringify({sub:'zuild-test',sid:crypto.randomUUID(),name:env.ACCOUNT_USERNAME,actor:request.headers.get('oai-authenticated-user-id')||'local',exp:Math.floor(Date.now()/1000)+sessionSeconds})));const sig=b64(await crypto.subtle.sign('HMAC',await signingKey(env.SESSION_SECRET),encoder.encode(data)));return data+'.'+sig;}
async function session(request,env){try{if(!env.SESSION_SECRET)return null;const value=(request.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);if(!value||value.length>1400)return null;const [data,sig,...extra]=value.split('.');if(extra.length||!sig)return null;if(!await crypto.subtle.verify('HMAC',await signingKey(env.SESSION_SECRET),unb64(sig),encoder.encode(data)))return null;const payload=JSON.parse(new TextDecoder().decode(unb64(data)));if(payload.exp<=Date.now()/1000||payload.sub!=='zuild-test'||payload.actor!==(request.headers.get('oai-authenticated-user-id')||'local'))return null;payload.sid ||= await sha(value);return payload;}catch{return null;}}
const cookie=value=>`${cookieName}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${value?sessionSeconds:0}`;
function providerError(status){if(status===401||status===403)return json({error:'Ovoz xizmati kalitiga ruxsat berilmadi. Administrator sozlamasini tekshirishi kerak.'},502);if(status===429||status===402)return json({error:'ElevenLabs limiti yoki krediti yetarli emas. Keyinroq qayta urinib ko‘ring.'},429);return json({error:'Ovoz xizmati hozir javob bermadi. Qayta urinib ko‘ring.'},502);}
export default {
 async fetch(request,env){const url=new URL(request.url);if(!url.pathname.startsWith('/api/'))return env.ASSETS.fetch(request);
  try {
   if(request.method!=='GET'&&request.method!=='POST')return json({error:'Usul qo‘llanmaydi.'},405);
   if(request.method==='POST'&&(request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'))return json({error:'So‘rov manbasi tasdiqlanmadi.'},403);
   if(url.pathname==='/api/login'&&request.method==='POST'){
    if(!env.ACCOUNT_PASSWORD_SHA256||!env.ACCOUNT_USERNAME||!env.SESSION_SECRET)return json({error:'Kirish xizmati hali sozlanmagan.'},503);
    const identity=request.headers.get('oai-authenticated-user-id')||request.headers.get('cf-connecting-ip')||'local';
    // Cap total traffic separately. A successful login on a shared Wi-Fi
    // connection should not consume another participant's failure allowance.
    const burst='login-total:'+identity, failures='login:'+identity;
    if(!takeLimit(burst,30,60000))return limitedTurn(burst,'Urinishlar ko‘paydi. Bir daqiqadan keyin qayta urinib ko‘ring.');
    if(!takeLimit(failures,8,600000))return limitedTurn(failures,'Urinishlar ko‘paydi. Biroz kutib qayta urinib ko‘ring.');
    const reservation=limits.get(failures);
    if(Number(request.headers.get('content-length')||0)>2048)return json({error:'So‘rov juda katta.'},413);
    const {username,password}=await request.json();if(typeof username!=='string'||typeof password!=='string'||username.length>80||password.length>200)return json({error:'Login yoki parol noto‘g‘ri.'},401);
    // Digest comparisons avoid exposing the configured password in the client or source.
    const candidate=await sha(password);const userHash=await sha(username);const expectedUserHash=await sha(env.ACCOUNT_USERNAME);
    let diff=0;for(let i=0;i<64;i++)diff|=candidate.charCodeAt(i)^env.ACCOUNT_PASSWORD_SHA256.charCodeAt(i)|userHash.charCodeAt(i)^expectedUserHash.charCodeAt(i);
    if(diff)return json({error:'Login yoki parol noto‘g‘ri.'},401);
    reservation.n--;
    return json({user:{id:'zuild-test',name:env.ACCOUNT_USERNAME},elevenlabs:!!env.ELEVENLABS_API_KEY},200,{'Set-Cookie':cookie(await tokenFor(request,env))});
   }
   if(url.pathname==='/api/logout'&&request.method==='POST')return json({ok:true},200,{'Set-Cookie':cookie('')});
   const roomRoute=url.pathname.startsWith('/api/rooms/');
   const speechOp=url.pathname==='/api/speech'?'speech':url.pathname==='/api/transcribe'?'transcribe':null;
   const scopedSpeech=speechOp&&request.headers.has('x-imkon-room');
   // Invitees use a room capability only. A joined guest never gets an account cookie.
   const user=url.pathname==='/api/rooms/join'?null:await session(request,env);
   if(roomRoute)return await routeRoom(request,env,user,takeLimit);
   if(!scopedSpeech&&!user)return json({error:'Davom etish uchun hisobingizga kiring.'},401);
   let speechBody;
   if(speechOp){
    if(request.method!=='POST')return json({error:'Usul qo‘llanmaydi.'},405);
    speechBody=await speechInput(request,env,user,speechOp,scopedSpeech);
    if(!speechBody.ok)return speechBody;
   }
   if(url.pathname==='/api/session'&&request.method==='GET')return json({user:{id:user.sub,name:user.name},elevenlabs:!!env.ELEVENLABS_API_KEY});
   if(!env.ELEVENLABS_API_KEY)return json({error:'Ovoz xizmati hali ulanmagan.'},503);
   if(url.pathname==='/api/speech'&&request.method==='POST'){
    const text=(await speechBody.json())?.text;if(typeof text!=='string'||!text.trim()||text.length>1000)return json({error:'Ovozga aylantirish uchun 1–1000 belgili matn yozing.'},400);
    const response=await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(env.ELEVENLABS_VOICE_ID||'agoC45V78njTIxYzwmSb')}/stream?output_format=mp3_44100_128`,{method:'POST',headers:{'xi-api-key':env.ELEVENLABS_API_KEY,'Content-Type':'application/json','Accept':'audio/mpeg'},body:JSON.stringify({text:text.trim(),model_id:env.ELEVENLABS_MODEL_ID||'eleven_v4',language_code:'uz',voice_settings:{stability:.5,similarity_boost:.75}}),signal:AbortSignal.timeout(45000)});
    if(!response.ok)return providerError(response.status);
    return new Response(response.body,{headers:{'Content-Type':'audio/mpeg','Cache-Control':'private, no-store, no-transform','X-Accel-Buffering':'no','X-Content-Type-Options':'nosniff'}});
   }
   if(url.pathname==='/api/transcribe'&&request.method==='POST'){
    const form=await speechBody.formData();const audio=form.get('audio');
    if(!audio||typeof audio==='string'||audio.size<100||audio.size>8*1024*1024||!['audio/webm','audio/ogg','audio/mp4','audio/wav'].some(t=>audio.type.startsWith(t)))return json({error:'Mos formatda qisqa audio yozing.'},400);
    const body=new FormData();body.set('file',audio,'speech.'+(audio.type.includes('mp4')?'mp4':'webm'));body.set('model_id','scribe_v2');body.set('language_code','uzb');body.set('tag_audio_events','false');body.set('diarize','false');
    const response=await fetch('https://api.elevenlabs.io/v1/speech-to-text',{method:'POST',headers:{'xi-api-key':env.ELEVENLABS_API_KEY},body,signal:AbortSignal.timeout(60000)});
    if(!response.ok)return providerError(response.status);const result=await response.json();return json({text:typeof result.text==='string'?result.text.slice(0,2000):''});
   }
   return json({error:'Sahifa topilmadi.'},404);
  }catch(e){return json({error:e.name==='TimeoutError'?'Ovoz xizmati sekin javob bermoqda. Qayta urinib ko‘ring.':'So‘rovni bajarib bo‘lmadi. Qayta urinib ko‘ring.'},e instanceof SyntaxError?400:502);}
 }
};
