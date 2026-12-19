import test from 'node:test';
import assert from 'node:assert/strict';
import {connectRoom, readEvents} from './room-client.js';

const bytes = new TextEncoder();
const settle = () => new Promise(resolve => setImmediate(resolve));
const old = {id:'old', text:'Tarix'};
const room = {code:'ABCDEF2345', token:'test-only', messages:[old]};
const snapshot = (messages=[old]) => ({type:'snapshot', members:[{id:'a'}], messages});

function channel() {
  let writer, cancelled = false;
  const body = new ReadableStream({
    start(controller) { writer = controller; },
    cancel() { cancelled = true; }
  });
  return {
    body,
    get cancelled() { return cancelled; },
    write:line => writer.enqueue(bytes.encode(line)),
    send:event => writer.enqueue(bytes.encode(JSON.stringify(event)+'\n')),
    end:() => writer.close()
  };
}

function setup(t, {events, action}={}) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const window = new EventTarget();
  Object.defineProperty(globalThis, 'window', {configurable:true,value:window});
  t.mock.timers.enable({apis:['setTimeout']});
  const streams = [], calls = [], messages = [], members = [], signals = [], states = [], ends = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization,'Bearer '+room.token);
    assert.equal(options.headers['X-Imkon-Room'],room.code);
    if (url === '/api/rooms/'+room.code+'/events') {
      const stream = channel();
      streams.push(stream);
      return events?.(streams.length, stream) ?? new Response(stream.body);
    }
    assert.equal(url, '/api/rooms/'+room.code+'/action');
    const body = JSON.parse(options.body);
    calls.push({body, options});
    if (body.type === 'leave') return new Response(null,{status:204});
    return action(body, options);
  });
  const client = connectRoom(room, {
    onMessage:value=>messages.push(value), onMembers:value=>members.push(value),
    onSignal:(...args)=>signals.push(args), onEnd:e=>ends.push(e), onConnection:s=>states.push(s)
  });
  t.after(() => {
    client.close(false);
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  });
  const advance = async ms => { t.mock.timers.tick(ms); await settle(); };
  return {client, window, advance, streams, calls, messages, members, signals, states, ends};
}

test('NDJSON preserves split UTF-8, batched events and empty heartbeat lines', async () => {
  const stream = channel(), data = [], controller = new AbortController();
  const result = readEvents(stream.body, controller.signal, item => data.push(item));
  const message = {text:'G‘alaba, o‘zbekcha 👋🏽\nIkkinchi qator'};
  const encoded = bytes.encode(JSON.stringify(message)+'\r\n');
  const parts = new ReadableStream({
    start(c) {
      for (const byte of encoded) c.enqueue(Uint8Array.of(byte));
      c.enqueue(bytes.encode('\n{"id":1}\n{"id":2}\n'));
      c.close();
    }
  });
  await readEvents(parts,controller.signal,item=>data.push(item));
  assert.deepEqual(data,[message,null,{id:1},{id:2}]);
  assert.equal(parts.locked,false);
  stream.write('{"incomplete":');
  controller.abort();
  await result;
  assert.equal(stream.cancelled,true);
  assert.equal(stream.body.locked,false);
});

test('a pre-aborted read does not lock an unused stream', async () => {
  const stream = channel();
  await assert.rejects(readEvents(stream.body, AbortSignal.abort(), assert.fail), {name:'AbortError'});
  assert.equal(stream.body.locked,false);
});

test('retry, send reply, stream echo and reconnect snapshot deliver each message once', async t => {
  const first = {id:'one',kind:'voice',text:'Bir'};
  const second = {id:'two',kind:'sign',text:'Ikki'};
  const third = {id:'three',kind:'text',text:'Uch'};
  let attempts = 0;
  const {client,streams,states,advance,messages,members,signals} = setup(t, {
    action(body) {
      if (++attempts === 1) {
        streams[0].send({type:'message',message:first});
        throw new TypeError('reply lost');
      }
      return Response.json({message:body.id===first.id ? first : second});
    }
  });
  streams[0].send(snapshot());
  await settle();
  const action = {type:'message',...first};
  await assert.rejects(client.send(action), /reply lost/);
  await client.send(action);
  await client.send({type:'message',...second});
  streams[0].send({type:'message',message:second});
  streams[0].end();
  await settle();
  assert.deepEqual(messages,[first,second]);
  assert.deepEqual(states,['online','connecting']);
  await advance(450);
  assert.equal(streams.length,2);
  streams[1].send(snapshot([old,first,second,third]));
  streams[1].send({type:'message',message:third});
  streams[1].send({type:'members',members:[{id:'b'}]});
  streams[1].send({type:'signal',from:'b',signal:{type:'restart'}});
  await settle();
  assert.deepEqual(messages,[first,second,third]);
  assert.deepEqual(states,['online','connecting','online']);
  assert.deepEqual(members.at(-1),[{id:'b'}]);
  assert.deepEqual(signals,[['b',{type:'restart'}]]);
});

test('heartbeats renew the deadline, online bypasses backoff and pagehide leaves once', async t => {
  const {client,streams,window,advance,calls,states,ends} = setup(t);
  streams[0].send(snapshot());
  await settle();
  await advance(24000);
  streams[0].write('\n');
  await settle();
  await advance(24000);
  assert.equal(streams[0].cancelled,false);
  await advance(1001);
  assert.equal(streams[0].cancelled,true);
  assert.equal(states.at(-1),'connecting');
  window.dispatchEvent(new Event('online'));
  streams[1].send(snapshot());
  await settle();
  await advance(5000);
  assert.equal(streams.length,2);
  assert.equal(states.at(-1),'online');
  window.dispatchEvent(new Event('pagehide'));
  client.close();
  window.dispatchEvent(new Event('online'));
  await advance(60000);
  assert.equal(streams[1].cancelled,true);
  assert.equal(streams.length,2);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].body,{type:'leave'});
  assert.equal(calls[0].options.keepalive,true);
  assert.deepEqual(ends,[]);
  await assert.rejects(client.send({type:'message'}),{name:'AbortError'});
});

test('offline aborts the current stream and waits for online before filling the gap', async t => {
  const {window,streams,advance,messages,states,ends,client} = setup(t);
  const first = {id:'first',text:'Salom'};
  const missed = {id:'missed',text:'Tarmoq tiklandi'};
  streams[0].send(snapshot([old,first]));
  await settle();
  window.dispatchEvent(new Event('offline'));
  await advance(60000);
  assert.equal(streams[0].cancelled,true);
  assert.equal(streams.length,1);
  assert.equal(states.at(-1),'connecting');
  window.dispatchEvent(new Event('online'));
  streams[1].send(snapshot([old,first,missed]));
  await settle();
  assert.equal(states.at(-1),'online');
  assert.deepEqual(messages,[first,missed]);
  assert.deepEqual(ends,[]);
  client.close(false);
  const count = states.length;
  window.dispatchEvent(new Event('offline'));
  window.dispatchEvent(new Event('online'));
  await advance(60000);
  assert.equal(states.length,count);
  assert.equal(streams.length,2);
});

test('closing cancels an in-flight action and ignores a late success response', async t => {
  let resolve;
  const {client,streams,calls,messages,ends} = setup(t, {
    action:()=>new Promise(done=>{resolve=done;})
  });
  streams[0].send(snapshot());
  await settle();
  const pending = client.send({type:'message',id:'late'});
  client.close(false);
  await assert.rejects(pending,{name:'AbortError'});
  assert.ok(calls[0].options.signal.aborted);
  resolve(Response.json({message:{id:'late'}}));
  await settle();
  assert.equal(streams[0].cancelled,true);
  assert.deepEqual(messages,[]);
  assert.deepEqual(ends,[]);
});

test('an obsolete stream error cannot close a newer online connection', async t => {
  let finish;
  const {window,streams,states,ends} = setup(t, {
    events:index => index===1 ? {ok:false,status:403,json:()=>new Promise(r=>{finish=r;})} : undefined
  });
  await settle();
  window.dispatchEvent(new Event('online'));
  streams[1].send(snapshot());
  await settle();
  finish({error:'obsolete connection'});
  await settle();
  assert.equal(states.at(-1),'online');
  assert.deepEqual(ends,[]);
  assert.equal(streams[1].cancelled,false);
});

test('expired stream membership ends once and never schedules a reconnect', async t => {
  const {streams,ends,window,advance,calls} = setup(t, {
    events:()=>Response.json({error:'Xona yopildi.'},{status:404})
  });
  await settle();
  window.dispatchEvent(new Event('online'));
  await advance(60000);
  assert.equal(streams.length,1);
  assert.deepEqual(calls,[]);
  assert.deepEqual(ends.map(e=>e.status),[404]);
});

test('a terminal send error stops the live stream while a transient error permits retry', async t => {
  let status = 503;
  const {client,streams,ends,advance} = setup(t, {
    action:()=>Response.json({error:'failed'},{status})
  });
  streams[0].send(snapshot());
  await settle();
  await assert.rejects(client.send({type:'message'}),{status:503});
  assert.equal(streams[0].cancelled,false);
  assert.deepEqual(ends,[]);
  status = 403;
  await assert.rejects(client.send({type:'message'}),{status:403});
  await advance(60000);
  assert.equal(streams[0].cancelled,true);
  assert.equal(streams.length,1);
  assert.deepEqual(ends.map(e=>e.status),[403]);
});

test('consecutive signs survive slow responses and one failure without blocking signals or replaying an echo',async t=>{
  let finish;
  const {client,calls,streams,messages}=setup(t,{action:body=>{
    if(body.type==='signal')return new Response(null,{status:204});
    if(body.id==='a')return new Promise(resolve=>{finish=()=>resolve(Response.json({message:body}));});
    if(body.id==='b')return Response.json({error:'offline'},{status:503});
    return Response.json({message:body});
  }});
  streams[0].send(snapshot());await settle();
  const post=(id,text)=>client.send({type:'message',kind:'sign',id,text});
  const first=post('a','kitob');
  const failed=assert.rejects(post('b','metro'),{status:503});
  const third=post('c','ochish');
  await client.send({type:'signal'});
  assert.deepEqual(calls.map(c=>c.body.type),['message','signal']);
  streams[0].send({type:'message',message:calls[0].body});
  await settle();finish();
  await Promise.all([first,failed,third]);
  assert.deepEqual(messages.map(m=>m.text),['kitob','ochish']);
  assert.deepEqual(calls.filter(c=>c.body.type==='message').map(c=>c.body.id),['a','b','c']);
});
