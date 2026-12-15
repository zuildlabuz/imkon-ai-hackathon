// One volatile room per Durable Object. Local Vite explicitly opts in to the same
// state machine in one Node process. No transcripts or signaling are stored on disk.
const localRooms = new Map();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const grace = 30_000;
const headers = {'Cache-Control':'private, no-store, no-transform', 'X-Content-Type-Options':'nosniff'};
const reply = (data, status = 200) => Response.json(data, {status, headers});
const error = (status, message) => reply({error:message}, status);
const expired = () => error(404, 'Xona topilmadi yoki suhbat tugagan.');
const forbidden = () => error(403, 'Xonaga qayta kiring.');
const invalid = () => error(400, 'So‘rov ma’lumotlarini tekshiring.');
const record = value => value && typeof value === 'object' && !Array.isArray(value);

function throttled(seconds = 60) {
  return Response.json({error:'So‘rovlar ko‘paydi. Biroz kutib qayta urinib ko‘ring.'},
    {status:429, headers:{...headers, 'Retry-After':String(seconds)}});
}
function randomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), n => alphabet[n & 31]).join('');
}
function normalizedCode(value) {
  if (typeof value !== 'string' || value.length > 32) return null;
  const code = value.toUpperCase().replace(/[\s-]/g, '');
  return /^[A-HJ-NP-Z2-9]{10}$/.test(code) ? code : null;
}

// Bound bytes even for chunked requests with no Content-Length.
export async function boundedBody(request, limit) {
  if (!request.body) return invalid();
  const tooLarge = () => error(413, 'So‘rov juda katta.');
  if (Number(request.headers.get('content-length')) > limit) return tooLarge();
  const reader = request.body.getReader();
  const chunks = [];
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      limit -= value.byteLength;
      if (limit < 0) {
        reader.cancel().catch(() => {});
        return tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body=new Blob(chunks);
  return new Response(body,{headers:{'Content-Type':request.headers.get('content-type') || '',
    'Content-Length':String(body.size)}});
}

async function readInput(request, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) return invalid();
  const input = await boundedBody(request,limit);
  if (!input.ok) return input;
  const body = await input.json().catch(() => null);
  return record(body) ? body : invalid();
}

// Each minute holds 120 units per participant, 240 per room. Long requests
// keep the previous ceilings of 12 syntheses or 8 transcriptions. A short
// 32 kbit/s microphone turn fits in 32 KiB including multipart overhead.
export const speechBudget = 120;
export const speechRates = {
  speech: {small:3, full:10, shortBytes:300, maxBytes:10000},
  transcribe: {small:4, full:15, shortBytes:32*1024, maxBytes:8*1024*1024}
};

export async function routeRoom(request, env, user, takeLimit, weight) {
  const path = new URL(request.url).pathname;
  const route = /^\/api\/rooms\/(?:([A-Za-z0-9-]+)\/(events|action)|(create|join))$/.exec(path);
  const op = route?.[2] || route?.[3] || ({'/api/speech':'speech','/api/transcribe':'transcribe'})[path];
  if (!op) return error(404, 'Sahifa topilmadi.');
  if (request.method !== (op === 'events' ? 'GET' : 'POST')) return error(405, 'Usul qo‘llanmaydi.');
  const origin = request.headers.get('origin');
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') return forbidden();
  const create = op === 'create';
  const entering = create || op === 'join';
  if (create && !user) return error(401, 'Xona ochish uchun hisobingizga kiring.');
  const token = /^Bearer ([\da-f-]{36})$/i.exec(request.headers.get('authorization') || '')?.[1];
  if (!entering && (!token || !uuid.test(token))) return forbidden();
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  // Bound failed attempts before allocating a remote object. Shared networks
  // still have separate per-participant limits inside the room.
  const max = create ? 12 : entering ? 40 : 1200;
  if (!takeLimit('rooms:' + op + ':' + ip, max, 60_000)) return throttled();
  const data = entering || op === 'action' ? await readInput(request, entering ? 1024 : 40 * 1024) : {};
  if (data instanceof Response) return data;
  const code = create ? randomCode() : normalizedCode(op === 'join' ? data.code : route?.[1] || request.headers.get('x-imkon-room'));
  if (!code) return error(400, 'Xona kodini tekshiring.');
  if (entering) {
    if (typeof data.name !== 'string' || /[\p{Cc}\p{Cf}]/u.test(data.name)) return invalid();
    data.name = data.name.normalize('NFKC').trim().replace(/\s+/gu,' ');
    if (!data.name || [...data.name].length > 40 || !['voice','sign'].includes(data.mode)) return invalid();
    if (create && ![2,8].includes(data.capacity)) return invalid();
  }
  const input = {op,code,data,token,weight,session:user?.sid,expires:user ? user.exp * 1000 : undefined};
  if (env.ROOMS) {
    // Only the Worker constructs this internal envelope. No cookies, provider
    // credentials, request headers, or speech request bodies cross this boundary.
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    return stub.fetch(new Request('https://room.internal/', {
      method:'POST', body:JSON.stringify(input), signal:request.signal
    }));
  }
  if (env.LOCAL_ROOMS !== true) return error(503, 'Xonalar xizmati sozlanmagan.');
  let room = localRooms.get(code);
  if (create && !room) {
    if (localRooms.size >= 256) return throttled();
    room = new ConversationRoom(undefined,env);
    room.onEmpty = () => localRooms.delete(code);
    localRooms.set(code,room);
  }
  return room ? room.handle(input, request.signal) : expired();
}

function minute(limits, key, now) {
  if (!limits[key] || limits[key].until <= now) limits[key] = {count:0,until:now + 60_000};
  return limits[key];
}

function quota(limits, key, max) {
  const now = Date.now();
  const window = minute(limits,key,now);
  return ++window.count <= max ? null : throttled(Math.ceil((window.until-now)/1000));
}

function validSignal(signal) {
  if (!record(signal)) return false;
  if (signal.type === 'restart') return Object.keys(signal).length === 1;
  return ['offer','answer'].includes(signal.type) && typeof signal.sdp === 'string' &&
    signal.sdp.length > 0 && encoder.encode(signal.sdp).length <= 32768 &&
    (signal.exchange === undefined || (typeof signal.exchange === 'string' && signal.exchange.length <= 128)) &&
    Object.keys(signal).every(key => ['type','sdp','exchange'].includes(key));
}

// Only allow TURN addresses, without inline credentials or arbitrary query strings.
function relayConfig({TURN_SECRET:secret, TURN_URLS, TURN_URL}) {
  if (!secret) return null;
  for (const value of [TURN_URLS, TURN_URL]) {
    if (!value) continue;
    let candidates;
    try {
      candidates = value.trim().startsWith('[') ? JSON.parse(value) : value.split(/[,;\s]+/);
    } catch { continue; }
    const urls = candidates.filter(url => {
      if (typeof url !== 'string') return false;
      const match = /^turns?:(?:[a-z\d.-]+|\[[a-f\d:]+\])(?::(\d{1,5}))?(?:\?transport=(?:tcp|udp))?$/i.exec(url);
      return match && (!match[1] || (+match[1] > 0 && +match[1] <= 65535));
    });
    if (urls.length) return {secret,urls:[...new Set(urls)]};
  }
  return null;
}

async function relayAdmission(admission, {secret,urls}, expires) {
  // coturn REST uses a Unix timestamp and the Base64 HMAC-SHA1 of the username.
  // Use the room's deadline even if the guest joined much later than the owner.
  const username = Math.ceil(expires / 1000) + ':' + admission.self.id;
  const key = await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-1'},false,['sign']);
  const mac = await crypto.subtle.sign('HMAC',key,encoder.encode(username));
  const credential = btoa(String.fromCharCode(...new Uint8Array(mac)));
  return reply({...admission,iceServers:[{urls,username,credential}]});
}

export class ConversationRoom {
  constructor(_state, env = {}) {
    this.relay = relayConfig(env);
  }

  peers = new Map();
  messages = [];
  limits = {};

  async fetch(request) {
    return this.handle(await request.json(), request.signal);
  }

  // All room mutations are synchronous after the request is decoded. Concurrent
  // joins cannot take the same seat and a retried message is broadcast once.
  handle({op,code,data,token,weight,session,expires}, signal) {
    this.prune();
    if (op === 'create') {
      if (this.code) return error(409, 'Yangi xona ochib qayta urinib ko‘ring.');
      this.code = code;
      this.capacity = data.capacity;
      this.expires = expires;
      this.limits = {};
      this.timer = setInterval(() => {
        this.prune();
        for (const peer of this.peers.values()) peer.stream?.send(null);
      }, 12_000);
      this.timer.unref?.();
      return this.enter(data,session);
    }
    if (this.code !== code) return expired();
    if (op === 'join') return this.enter(data);
    const peer = [...this.peers.values()].find(p => p.token === token);
    if (!peer || (peer.session && peer.session !== session)) return forbidden();
    if (op === 'events') {
      return quota(peer.limits,'streams',20) || this.connect(peer,signal);
    }
    if (op === 'speech' || op === 'transcribe') {
      const {small,full}=speechRates[op];
      // A chunked upload has to prove membership before its size is known.
      // It still needs a second, weighted permit before any provider call.
      if (weight===0) {
        const max=speechBudget/small;
        return quota(peer.limits,op+'Upload',max) || quota(this.limits,op+'Upload',max*2)
          || new Response(null,{status:204});
      }
      if (weight!==small && weight!==full) return invalid();
      const now=Date.now(), individual=minute(peer.limits,op,now), shared=minute(this.limits,op,now);
      const retry=Math.max(individual.count+weight>speechBudget ? individual.until-now : 0,
                           shared.count+weight>2*speechBudget ? shared.until-now : 0);
      if (retry) return throttled(Math.ceil(retry/1000));
      individual.count+=weight;
      shared.count+=weight;
      return new Response(null,{status:204});
    }
    if (op !== 'action') return invalid();
    if (data.type === 'leave') {
      this.remove(peer);
      this.membersChanged();
      return reply({ok:true});
    }
    if (data.type === 'message') return this.message(peer,data);
    if (data.type === 'playback') return this.playback(peer,data);
    if (data.type === 'signal') return this.forward(peer,data);
    return invalid();
  }

  enter({name,mode},session) {
    if (this.peers.size >= this.capacity) return error(409, 'Xona to‘la.');
    const names = new Set(this.members().map(member => member.name.toLowerCase()));
    let alias = name;
    for (let suffix = 2; names.has(alias.toLowerCase()); suffix++) alias = name + ' (' + suffix + ')';
    const self = {id:crypto.randomUUID(),name:alias,mode};
    const token = crypto.randomUUID();
    this.peers.set(self.id, {self,session,token,limits:{},pending:[],sent:new Map(),until:Date.now() + grace});
    this.membersChanged();
    const admission = {code:this.code,capacity:this.capacity,self,token,members:this.members(),messages:this.messages};
    // The seat is reserved before signing. Never put credentials in members or events.
    if (mode === 'voice' && this.relay) return relayAdmission(admission,this.relay,this.expires);
    return reply(admission);
  }

  members() {
    return [...this.peers.values()].map(peer => peer.self);
  }

  broadcast(event) {
    for (const peer of this.peers.values()) peer.stream?.send(event);
  }

  membersChanged() {
    if (this.peers.size) return this.broadcast({type:'members',members:this.members()});
    clearInterval(this.timer);
    this.code = null;
    this.messages = [];
    this.onEmpty?.();
  }

  remove(peer) {
    this.peers.delete(peer.self.id);
    peer.stream?.close();
    for (const other of this.peers.values()) {
      other.pending = other.pending.filter(item => item.from !== peer.self.id);
    }
  }

  prune() {
    const now = Date.now();
    const before = this.peers.size;
    for (const peer of this.peers.values()) {
      if (this.expires <= now || peer.until <= now) this.remove(peer);
    }
    if (before !== this.peers.size) this.membersChanged();
  }

  connect(peer,signal) {
    if (signal?.aborted) return error(400,'Ulanish uzildi.');
    peer.stream?.close();
    let controller;
    const close = () => {
      if (peer.stream !== stream) return;
      peer.stream = null;
      peer.until = Date.now() + grace;
      signal?.removeEventListener('abort',close);
      try { controller.close(); } catch { /* reader already cancelled */ }
    };
    const stream = {close,send(event) {
      // A stalled client must reconnect from a fresh snapshot instead of
      // growing an unbounded queue or slowing down the other participants.
      if (controller.desiredSize <= 0) { close(); return false; }
      controller.enqueue(encoder.encode((event ? JSON.stringify(event) : '') + '\n'));
      return true;
    }};
    const body = new ReadableStream({
      start(c) { controller = c; },
      cancel:close
    }, {highWaterMark:512 * 1024,size:chunk => chunk.byteLength});
    peer.stream = stream;
    peer.until = Infinity;
    signal?.addEventListener('abort',close,{once:true});
    stream.send({type:'snapshot',members:this.members(),messages:this.messages});
    for (const status of peer.receipts?.values() || []) stream.send(status);
    while (peer.pending.length && peer.stream && stream.send(peer.pending[0])) peer.pending.shift();
    return new Response(body, {headers:{...headers,'Content-Type':'application/x-ndjson; charset=utf-8','X-Accel-Buffering':'no'}});
  }

  message(peer,{id,kind,text}) {
    if (typeof id !== 'string' || !uuid.test(id) || !['text',peer.self.mode].includes(kind) ||
        typeof text !== 'string' || !text.trim() || text.length > 1000) return invalid();
    text = text.trim();
    // A busy eight-person room can roll past the visible history before
    // the sender's request times out. Keep a bounded retry cache per sender.
    const existing = peer.sent.get(id) || this.messages.find(message => message.id === id);
    if (existing) {
      return existing.author.id === peer.self.id && existing.kind === kind && existing.text === text
        ? reply({message:existing}) : error(409, 'Xabar identifikatori band.');
    }
    const limit = quota(peer.limits,'messages',60);
    if (limit) return limit;
    const message = {id,author:peer.self,kind,text,time:Date.now()};
    peer.sent.set(id,message);
    if (peer.sent.size > 60) peer.sent.delete(peer.sent.keys().next().value);
    this.messages.push(message);
    if (this.messages.length > 50) this.messages.shift();
    this.broadcast({type:'message',message});
    return reply({message});
  }

  // Only a voice listener can acknowledge playback of a recent sign. Route
  // the result back to its signer, never to the room log or to an arbitrary ID.
  playback(peer,{id,status,order}) {
    if(peer.self.mode!=='voice' || !Number.isSafeInteger(order) || order<=0 ||
      !['queued','blocked','playing','played','muted','failed'].includes(status))return invalid();
    const message=this.messages.find(item=>item.id===id && item.kind==='sign');
    if(!message)return invalid();
    const author=this.peers.get(message.author.id);
    if(!author)return reply({ok:true});
    const limit=quota(peer.limits,'playback',240);
    if(limit)return limit;
    peer.playback ??= new Map();
    if(peer.playback.get(id)?.order>=order)return reply({ok:true});
    peer.playback.set(id,{order,status});
    if(peer.playback.size>50)peer.playback.delete(peer.playback.keys().next().value);
    author.receipts ??= new Map();
    // Multiple listeners can be muted or have different autoplay settings.
    const states=[...this.peers.values()].map(p=>p.playback?.get(id)?.status);
    const best=['played','playing','queued','blocked','failed','muted'].find(s=>states.includes(s));
    const previous=author.receipts.get(id)?.status;
    if(previous!=='played' && previous!==best) {
      const event={type:'playback',id,status:best};
      author.receipts.set(id,event);
      if(author.receipts.size>50)author.receipts.delete(author.receipts.keys().next().value);
      author.stream?.send(event);
    }
    return reply({ok:true});
  }

  forward(peer,{to,signal}) {
    const other = this.peers.get(to);
    if (!other || peer === other || !validSignal(signal)) return invalid();
    const limit = quota(peer.limits,'signals',90);
    if (limit) return limit;
    const event = {type:'signal',from:peer.self.id,signal};
    if (!other.stream?.send(event)) {
      // Offers can race the recipient's initial stream registration.
      if (other.pending.length >= 14) return throttled(2);
      other.pending.push(event);
    }
    return reply({ok:true});
  }
}
