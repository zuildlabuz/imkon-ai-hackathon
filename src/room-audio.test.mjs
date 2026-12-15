import test from 'node:test';
import assert from 'node:assert/strict';
import {createRoomAudio} from './room-audio.js';
import {listenForTurns} from './live-voice.js';

const settle = () => new Promise(resolve => setImmediate(resolve));
const member = (id, mode='voice') => ({id, name:id, mode});
const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
function replace(t, target, key, value) {
  const previous = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, {value, configurable:true});
  t.after(() => previous ? Object.defineProperty(target, key, previous) : delete target[key]);
}

function setup(t) {
  const pcs = [], audio = [];
  class MediaStream {
    constructor(tracks) { this.tracks = tracks; }
    getAudioTracks() { return this.tracks.filter(track => track.kind === 'audio'); }
  }
  class Audio {
    constructor() { audio.push(this); this.paused = true; }
    async play() {
      if (!this.allowed) throw new DOMException('Blocked', 'NotAllowedError');
      this.paused = false;
      this.onplaying?.();
    }
    pause() { this.paused = true; this.onpause?.(); }
  }
  class Connection {
    constructor(options) {
      pcs.push(this);
      this.options = options;
      this.iceGatheringState = 'complete';
      this.connectionState = 'new';
      this.sender = {replaceTrack:async track => {this.sent = track;}};
      this.transceiver = {sender:this.sender, receiver:{track:{kind:'audio'}}};
    }
    addTransceiver(kind, {direction}) {
      assert.equal(kind, 'audio');
      assert.equal(direction, 'sendrecv');
      return this.transceiver;
    }
    getTransceivers() { return [this.transceiver]; }
    async createOffer() { return {type:'offer', sdp}; }
    async createAnswer() { return {type:'answer', sdp}; }
    async setLocalDescription(value) { this.localDescription = value; }
    async setRemoteDescription(value) { this.remoteDescription = value; }
    change(status) { this.connectionState = status; this.onconnectionstatechange?.(); }
    close() { this.closed = true; }
  }
  replace(t, globalThis, 'MediaStream', MediaStream);
  replace(t, globalThis, 'Audio', Audio);
  replace(t, globalThis, 'RTCPeerConnection', Connection);
  return {pcs, audio, MediaStream};
}

test('one audio-only offer per voice pair, including listen-only peers and delayed rosters', async t => {
  const {pcs, MediaStream} = setup(t);
  const roster = [member('a'), member('b'), member('c'), member('d','sign')];
  const rooms = {}, signals = [];
  for (const self of roster) {
    rooms[self.id] = createRoomAudio({self, sendSignal:async (id, signal) => {
      signals.push([self.id, id, signal.type]);
      rooms[id].receive(self.id, signal);
    }});
    t.after(() => rooms[self.id].close());
  }
  rooms.a.update(roster);
  await settle();
  assert.equal(pcs.length, 2, 'early offers wait for recipient membership');
  const mic = {kind:'audio'}, camera = {kind:'video'};
  rooms.b.setStream(new MediaStream([camera, mic]));
  for (const room of Object.values(rooms)) room.update(roster);
  await settle();
  assert.equal(pcs.length, 6);
  assert.deepEqual(signals.filter(s => s[2] === 'offer').map(s => s.slice(0,2)), [['a','b'], ['a','c'], ['b','c']]);
  assert.equal(signals.filter(s => s[2] === 'answer').length, 3);
  assert.equal(pcs.filter(pc => pc.sent === mic).length, 2);
  assert.equal(pcs.filter(pc => pc.sent === null).length, 4);
  assert.ok(pcs.every(pc => pc.remoteDescription && pc.options.iceServers.length === 0));
  rooms.b.setStream(null);
  rooms.a.setStream(new MediaStream([mic]));
  assert.equal(pcs.filter(pc => pc.sent === mic).length, 2);
  assert.equal(signals.length, 6, 'muting and replacing a microphone do not renegotiate');
  rooms.a.update([member('a'),member('c')]);
  assert.ok(pcs[0].closed);
  assert.ok(!pcs[1].closed);
  rooms.a.close();
  rooms.a.update(roster);
  assert.ok(pcs[1].closed);
  assert.equal(pcs.length, 6);
});

test('blocked playback can resume and inbound activity clears when someone leaves', async t => {
  const {pcs, audio} = setup(t);
  t.mock.timers.enable({apis:['setInterval']});
  const blocked = [], speaking = [], states = [];
  const room = createRoomAudio({self:member('a'), sendSignal:async()=>{},
    onBlocked:value=>blocked.push(value), onSpeaking:(...event)=>speaking.push(event),
    onState:(...event)=>states.push(event)});
  t.after(room.close);
  room.update([member('b')]);
  const [pc] = pcs;
  pc.getStats = async () => [{type:'inbound-rtp', kind:'audio', audioLevel:.1}];
  pc.change('connected');
  pc.ontrack({track:{kind:'video'}});
  assert.equal(audio.length, 0);
  pc.ontrack({track:{kind:'audio'}});
  await settle();
  assert.deepEqual(blocked, [true]);
  audio[0].allowed = true;
  room.resume();
  await settle();
  assert.deepEqual(blocked, [true,false]);
  room.setOutput(false);
  assert.equal(audio[0].muted, true);
  assert.equal(audio[0].paused, false);
  room.setOutput(true);
  assert.equal(audio[0].muted, false);
  t.mock.timers.tick(301);
  await settle();
  assert.deepEqual(speaking, [['b',true]]);
  room.update([]);
  assert.deepEqual(speaking.at(-1), ['b',false]);
  assert.equal(audio[0].srcObject, null);
  assert.equal(audio[0].paused, true);
  assert.deepEqual(states, [['b','connecting'],['b','connected'],['b','closed']]);
});

test('stale answers are ignored after ICE failure and closing cancels gathering', async t => {
  const {pcs} = setup(t);
  t.mock.timers.enable({apis:['setTimeout']});
  const offers = [];
  const room = createRoomAudio({self:member('a'), sendSignal:async (_, signal) => offers.push(signal)});
  t.after(room.close);
  room.update([member('b')]);
  await settle();
  pcs[0].change('failed');
  t.mock.timers.tick(501);
  await settle();
  assert.equal(offers.length, 2);
  assert.notEqual(offers[0].exchange, offers[1].exchange);
  room.receive('b', {...offers[0], type:'answer'});
  assert.equal(pcs[1].remoteDescription, undefined);
  room.receive('b', {...offers[1], type:'answer'});
  assert.equal(pcs[1].remoteDescription.type, 'answer');
  room.update([member('c')]);
  pcs[2].iceGatheringState = 'gathering';
  await settle();
  room.close();
  t.mock.timers.tick(30000);
  await settle();
  assert.ok(pcs.every(pc => pc.closed));
  assert.equal(offers.length, 2);
});

test('only confirmed voice members can negotiate and unsupported browsers report failure', async t => {
  const {pcs} = setup(t);
  const states = [];
  const room = createRoomAudio({self:member('z'), sendSignal:async()=>{}, onState:(_,state)=>states.push(state)});
  t.after(room.close);
  room.receive('a',{type:'offer',sdp});
  room.update([member('a','sign'),member('b')]);
  room.receive('b',{type:'offer',sdp:sdp+'m=video 9 UDP/TLS/RTP/SAVPF 96\r\n'});
  assert.equal(pcs.length, 0);
  room.update([]);
  replace(t, globalThis, 'RTCPeerConnection', undefined);
  room.update([member('c')]);
  assert.equal(states.at(-1), 'failed');
});

test('rejoining the same roster requests an offer immediately and never reuses a dropped mic',async t=>{
  const {pcs,MediaStream}=setup(t);
  const signals=[];
  const call=createRoomAudio({self:member('z'),sendSignal:async(_id,m)=>signals.push(m.type)});
  t.after(call.close);
  call.update([member('a')]);
  call.setStream(new MediaStream([{kind:'audio'}]));
  call.receive('a',{type:'offer',sdp,exchange:'old'});
  await settle();
  assert.equal(pcs[0].sent.kind,'audio');
  call.update([]);
  call.update([member('a')]);
  await settle();
  assert.deepEqual(signals,['answer','restart']);
  call.receive('a',{type:'offer',sdp,exchange:'new'});
  await settle();
  assert.equal(pcs[1].sent,null);
  assert.ok(pcs[0].closed);
});

test('failed peers retry without roster churn and stop after bounded recovery windows',async t=>{
  const {pcs}=setup(t);
  t.mock.timers.enable({apis:['setTimeout']});
  const states=[];
  const room=createRoomAudio({self:member('a'),sendSignal:async()=>{},onState:(_,v)=>states.push(v)});
  t.after(room.close);
  room.update([member('z')]);
  await settle();
  for (let i=0;i<3;i++) {
    pcs.at(-1).change('failed');
    t.mock.timers.tick(501);await settle();
  }
  assert.equal(states.at(-1),'failed');
  t.mock.timers.tick(4001);await settle();
  assert.equal(pcs.length,4);
  for(let i=0;i<20;i++) {
    t.mock.timers.tick(20000);await settle();
  }
  assert.equal(states.at(-1),'failed');
  const exhausted=pcs.length;
  t.mock.timers.tick(500000);await settle();
  assert.equal(pcs.length,exhausted);
  room.resume();await settle();
  assert.equal(pcs.length,exhausted+1);
});

test('muted and interrupted remote tracks do not keep the AI voice on hold',async t=>{
  const {pcs,audio}=setup(t);
  t.mock.timers.enable({apis:['setInterval']});
  const activity=[];
  const room=createRoomAudio({self:member('a'),sendSignal:async()=>{},onSpeaking:(_,v)=>activity.push(v)});
  t.after(room.close);
  room.update([member('b')]);
  const pc=pcs[0],track={kind:'audio',muted:false};
  pc.getStats=async()=>[{type:'inbound-rtp',kind:'audio',audioLevel:.05}];
  pc.change('connected');
  pc.ontrack({track});
  await settle();
  t.mock.timers.tick(150);await settle();
  assert.deepEqual(activity,[]);
  audio[0].allowed=true;
  room.resume();await settle();
  t.mock.timers.tick(150);await settle();
  assert.deepEqual(activity,[true]);
  room.setOutput(false);
  t.mock.timers.tick(400);await settle();
  assert.deepEqual(activity,[true,false]);
  room.setOutput(true);
  t.mock.timers.tick(150);await settle();
  track.muted=true;
  track.onmute();
  assert.deepEqual(activity,[true,false,true,false]);
});

test('room mic shares only capture audio, mutes for TTS, and clears its level on stop', async t => {
  let busy = false, tick, stopped = 0, volume = 150, now = 0;
  const levels = [], streams = [], requests = [], captions = [], errors = [];
  const track = {kind:'audio', enabled:true, addEventListener(){}, stop(){stopped++;}};
  const stream = {getTracks:()=>[track], getAudioTracks:()=>[track]};
  class Recorder {
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({data:new Blob([new Uint8Array(200)])});
      this.onstop();
    }
  }
  class AudioContext {
    async resume() {}
    async close() {}
    createMediaStreamSource() { return {connect(){}}; }
    createAnalyser() { return {getByteTimeDomainData:array => array.fill(volume)}; }
  }
  replace(t, globalThis, 'window', {MediaRecorder:Recorder, AudioContext});
  replace(t, globalThis, 'MediaRecorder', Recorder);
  replace(t, navigator, 'mediaDevices', {getUserMedia:async options => {
    assert.equal(options.audio.echoCancellation, true);
    assert.equal(options.video, false);
    return stream;
  }});
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', fn => {tick = fn; return 0;});
  t.mock.method(globalThis, 'fetch', async (url,options) => {
    requests.push({url,options});
    if (requests.length === 1) return Response.json({error:'band'}, {status:503});
    return Response.json({text:'Ovoz'});
  });
  const controller = new AbortController();
  t.after(()=>controller.abort());
  await listenForTurns({signal:controller.signal, speakerBusy:()=>busy, room:{code:'EXAMPLE123',token:'test-guest'},
    onStream:value=>streams.push(value), onLevel:value=>levels.push(value), onStatus(){}, onText:t=>captions.push(t),
    onTranscriptionError:error=>errors.push(error), onError:assert.fail});
  assert.deepEqual(streams,[stream]);
  tick();
  assert.ok(levels[0] > 0 && levels[0] <= 1);
  busy = true;
  tick();
  assert.equal(track.enabled,false);
  assert.equal(levels.at(-1),0);
  busy = false;
  tick();tick();
  assert.equal(track.enabled,true);
  volume = 128;
  now = 900;
  tick();
  await settle();
  assert.equal(requests[0].options.headers['X-Imkon-Room'],'EXAMPLE123');
  assert.equal(requests[0].options.headers.Authorization,'Bearer test-guest');
  assert.equal(errors[0].status,503);
  assert.equal(stopped,0);
  volume = 150;
  tick();tick();
  volume = 128;
  now = 1800;
  tick();
  await settle();
  assert.deepEqual(captions,['Ovoz']);
  controller.abort();
  assert.equal(stopped,1);
  assert.equal(levels.at(-1),0);
  assert.deepEqual(streams,[stream,null]);
});

test('each voice connection uses its own room relay, including after a restart',async t=>{
  const {pcs}=setup(t);
  const iceServers=[{urls:['turn:relay.test:3478'],username:'fixture',credential:'fixture'}];
  const audio=createRoomAudio({self:member('a'),iceServers,sendSignal:async()=>{}});
  t.after(audio.close);
  audio.update([member('b')]);
  await settle();
  audio.receive('b',{type:'restart'});
  await settle();
  assert.equal(pcs.length,2);
  assert.ok(pcs.every(pc=>pc.options.iceServers===iceServers));
});
