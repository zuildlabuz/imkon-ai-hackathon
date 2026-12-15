// One audio transceiver per pair. The lower ID always offers, even before
// either side grants microphone access. Replacing its track needs no SDP offer.
export function createRoomAudio({self, sendSignal, onBlocked, onState, onSpeaking, iceServers = []}) {
  const peers = new Map(), earlyOffers = new Map(), interrupted=new Set();
  let closed = false, microphone = null, blocked = false, output = true;
  const current = (peer, call) => !closed && peer.call === call && peers.get(peer.id) === peer;

  function state(peer, value) {
    if (peer.state === value) return;
    peer.state = value;
    onState?.(peer.id, value);
  }

  function updateBlocked() {
    const next = output && [...peers.values()].some(peer => peer.call?.blocked);
    if (next !== blocked) {
      blocked = next;
      onBlocked?.(blocked);
    }
  }

  function speaking(peer, value) {
    if (Boolean(peer.speaking) === value) return;
    peer.speaking = value;
    onSpeaking?.(peer.id, value);
  }

  function audible(peer, call) {
    return current(peer,call) && peer.state==='connected' && output &&
      call.remote && !call.remote.muted && call.audio && !call.audio.paused && !call.blocked;
  }

  function silence(peer, call) {
    call.lastVoice=-Infinity;
    speaking(peer,false);
  }

  // Inbound RTP stats avoid a second capture graph or recording remote speech.
  async function measure(peer, call) {
    if (!audible(peer,call)) return;
    if (call.reading) {
      // A browser can leave getStats pending during an audio route change.
      if (performance.now()-call.lastVoice>1000) speaking(peer,false);
      return;
    }
    call.reading = true;
    try {
      const stats = await call.pc.getStats();
      if (!audible(peer,call)) return;
      let level = 0;
      stats.forEach(row => {
        if (row.type !== 'inbound-rtp' || (row.kind || row.mediaType) !== 'audio') return;
        if (Number.isFinite(row.audioLevel)) level = row.audioLevel;
        else if (row.totalSamplesDuration > call.duration) {
          level = Math.sqrt(Math.max(0, row.totalAudioEnergy - call.energy) /
            (row.totalSamplesDuration - call.duration));
        }
        call.duration = row.totalSamplesDuration;
        call.energy = row.totalAudioEnergy;
      });
      if (level > .012) call.lastVoice = performance.now();
      speaking(peer, performance.now() - call.lastVoice < 450);
    } catch {
      if (current(peer, call)) speaking(peer, false);
    } finally {
      call.reading = false;
    }
  }

  function dispose(peer) {
    clearTimeout(peer.recovery);
    const call = peer.call;
    if (!call) return;
    peer.call = null;
    clearTimeout(call.deadline);
    clearTimeout(call.playTimer);
    clearInterval(call.meter);
    call.finishGathering?.();
    if (call.audio) {
      call.audio.onpause = call.audio.onplaying = call.audio.onerror = null;
      call.audio.pause();
      call.audio.srcObject = null;
    }
    if (call.remote) call.remote.onmute = call.remote.onunmute = call.remote.onended = null;
    if (call.pc) {
      call.pc.ontrack = call.pc.onconnectionstatechange = call.pc.oniceconnectionstatechange = null;
      call.pc.close();
    }
    speaking(peer, false);
    updateBlocked();
  }

  function failed(peer, call) {
    if (!current(peer, call)) return;
    dispose(peer);
    peer.failedAt = Date.now();
    state(peer, 'failed');
    // The roster can stay unchanged through a network handoff. Allow two
    // additional recovery windows without requiring a join/leave event.
    if (globalThis.RTCPeerConnection && peer.recoveries<2) {
      const delay=[4000,12000][peer.recoveries++];
      peer.recovery=setTimeout(()=>{
        if (closed || peers.get(peer.id)!==peer || peer.state!=='failed') return;
        peer.retries=1;
        start(peer);
      },delay);
    }
  }

  function retry(peer, call) {
    if (!current(peer, call)) return;
    if (peer.retries++ >= 2) return failed(peer, call);
    start(peer);
  }

  function watch(peer, call, delay) {
    clearTimeout(call.deadline);
    call.deadline = setTimeout(() => retry(peer, call), delay);
  }

  function play(peer, call) {
    if (!output || !current(peer, call) || !call.audio) return;
    const attempt = ++call.playAttempt;
    const result = stopped => {
      if (!current(peer, call) || attempt !== call.playAttempt) return;
      clearTimeout(call.playTimer);
      call.blocked = stopped;
      if (stopped) silence(peer,call);
      updateBlocked();
    };
    clearTimeout(call.playTimer);
    call.playTimer = setTimeout(() => result(true), 5000);
    call.audio.onplaying = () => result(false);
    call.audio.onpause = () => result(true);
    try {
      Promise.resolve(call.audio.play()).then(() => result(false), () => result(true));
    } catch { result(true); }
  }

  function listen(peer, call, track) {
    if (!current(peer, call) || track.kind !== 'audio' || call.remote) return;
    try {
      call.remote = track;
      const audio = call.audio = new Audio();
      audio.playsInline = true;
      audio.muted = !output;
      audio.onerror = () => failed(peer, call);
      audio.srcObject = new MediaStream([track]);
      track.onended = () => retry(peer, call);
      // An empty sender is normal when the remote user is still deciding
      // whether to grant access. Do not show a blocked playback warning for it.
      track.onunmute = () => play(peer, call);
      track.onmute = () => { if (current(peer,call)) silence(peer,call); };
      if (!track.muted) play(peer, call);
    } catch { failed(peer, call); }
  }

  function connectionChanged(peer, call) {
    if (!current(peer, call)) return;
    const pc = call.pc;
    const status = pc.connectionState || pc.iceConnectionState;
    if (status === 'connected' || status === 'completed') {
      clearTimeout(call.deadline);
      peer.retries = 0;
      peer.recoveries = 0;
      state(peer, 'connected');
      if (onSpeaking && pc.getStats && !call.meter) {
        call.meter = setInterval(() => measure(peer, call), 140);
      }
    } else if (status === 'disconnected' || status === 'failed' || status === 'closed') {
      clearInterval(call.meter);
      call.meter = null;
      silence(peer,call);
      state(peer, 'connecting');
      watch(peer, call, status === 'disconnected' ? 4500 : 500);
    }
  }

  // Send one self-contained SDP per direction. No STUN/TURN server is
  // contacted unless the caller explicitly supplies its own iceServers.
  async function sendDescription(peer, call, description) {
    const pc = call.pc;
    if (!current(peer, call)) return;
    await pc.setLocalDescription(description);
    if (!current(peer, call)) return;
    if (pc.iceGatheringState !== 'complete') {
      await new Promise(resolve => {
        const finish = () => {
          clearTimeout(timeout);
          pc.onicegatheringstatechange = null;
          call.finishGathering = null;
          resolve();
        };
        const timeout = setTimeout(finish, 6000);
        call.finishGathering = finish;
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') finish();
        };
      });
    }
    if (!current(peer, call)) return;
    const {type, sdp} = pc.localDescription;
    await sendSignal(peer.id, {type, sdp, exchange:call.exchange});
  }

  async function negotiate(peer, call, offer) {
    const pc = call.pc;
    if (offer) {
      await pc.setRemoteDescription({type:'offer', sdp:offer.sdp});
      if (!current(peer, call)) return;
    }
    const audio = offer
      ? pc.getTransceivers().find(t => t.receiver.track.kind === 'audio')
      : pc.addTransceiver('audio', {direction:'sendrecv'});
    audio.direction = 'sendrecv';
    call.sender = audio.sender;
    await call.sender.replaceTrack(microphone);
    if (!current(peer, call)) return;
    await sendDescription(peer, call, offer ? await pc.createAnswer() : await pc.createOffer());
  }

  function start(peer, offer, requestRestart=false) {
    dispose(peer);
    const call = peer.call = {playAttempt:0, lastVoice:-Infinity, exchange:offer?.exchange};
    state(peer, 'connecting');
    if (!globalThis.RTCPeerConnection || !globalThis.Audio || !globalThis.MediaStream) {
      return failed(peer, call);
    }
    watch(peer, call, 18000);
    const signalFailed = () => {
      if (current(peer, call)) watch(peer, call, 1200);
    };
    if (!peer.offers && !offer) {
      if (peer.retries || requestRestart) Promise.resolve().then(() => {
        if (current(peer, call)) return sendSignal(peer.id, {type:'restart'});
      }).catch(signalFailed);
      return;
    }
    try {
      if (!offer) call.exchange = crypto.randomUUID();
      const pc = call.pc = new RTCPeerConnection({iceServers});
      pc.ontrack = ({track}) => listen(peer, call, track);
      pc.onconnectionstatechange = pc.oniceconnectionstatechange = () => connectionChanged(peer, call);
      negotiate(peer, call, offer).catch(signalFailed);
    } catch { failed(peer, call); }
  }

  function receive(fromId, signal) {
    if (closed || self.mode !== 'voice' || fromId === self.id || !fromId || !signal) return;
    const peer = peers.get(fromId);
    if (signal.type === 'restart') {
      if (peer?.offers && Date.now() - (peer.lastRestart || 0) > 1500) {
        peer.lastRestart = Date.now();
        start(peer);
      }
      return;
    }
    if (typeof signal.sdp !== 'string' || signal.sdp.length > 32768) return;
    const media = signal.sdp.match(/^m=\S+/gm);
    if (media?.length !== 1 || media[0] !== 'm=audio') return;
    if (signal.type === 'offer' && fromId < self.id) {
      if (!peer) {
        // Server events can overtake the first roster snapshot. Never answer
        // until the peer is confirmed to have joined in voice mode.
        if (earlyOffers.size < 24) earlyOffers.set(fromId, {signal, time:Date.now()});
      } else if (peer.call?.exchange !== signal.exchange || !peer.call?.pc) {
        start(peer, signal);
      }
    } else if (signal.type === 'answer' && peer?.offers) {
      const call = peer.call;
      if (!call?.pc || call.answered || call.exchange !== signal.exchange) return;
      call.answered = true;
      call.pc.setRemoteDescription({type:'answer', sdp:signal.sdp}).catch(() => retry(peer, call));
    }
  }

  function update(members) {
    if (closed || self.mode !== 'voice') return;
    if (!members.length) {
      microphone=null;
      earlyOffers.clear();
      for (const id of peers.keys()) interrupted.add(id);
    }
    const ids = new Set(members.filter(m => m.mode === 'voice' && m.id !== self.id).map(m => m.id));
    for (const [id, peer] of peers) {
      if (ids.has(id)) continue;
      peers.delete(id);
      dispose(peer);
      state(peer, 'closed');
    }
    for (const id of ids) {
      let peer = peers.get(id);
      if (!peer) {
        peer = {id, offers:self.id < id, retries:0, recoveries:0};
        peers.set(id, peer);
        const early = earlyOffers.get(id);
        earlyOffers.delete(id);
        start(peer, early && Date.now() - early.time < 18000 ? early.signal : undefined, interrupted.has(id));
      } else if (peer.state === 'failed' && Date.now() - peer.failedAt > 10000) {
        peer.retries = 1;
        start(peer);
      }
    }
    if (members.length) interrupted.clear();
  }

  function setStream(stream) {
    if (closed || self.mode !== 'voice') return;
    const track = stream?.getAudioTracks().find(t => t.kind === 'audio' && t.readyState !== 'ended') || null;
    if (track === microphone) return;
    microphone = track;
    for (const peer of peers.values()) {
      const call = peer.call;
      call?.sender?.replaceTrack(track).catch(() => retry(peer, call));
    }
  }

  function resume() {
    if (closed || !output) return;
    for (const peer of peers.values()) {
      const call = peer.call;
      if (peer.state==='failed' && globalThis.RTCPeerConnection) {
        peer.retries=1;
        start(peer);
        continue;
      }
      if (call?.remote && !call.remote.muted && (call.audio.paused || call.blocked)) play(peer, call);
    }
  }

  function setOutput(enabled) {
    output = Boolean(enabled);
    for (const peer of peers.values()) {
      const call=peer.call;
      if (!output && call) silence(peer,call);
      const audio = call?.audio;
      if (audio) audio.muted = !output;
    }
    if (output) resume();
    updateBlocked();
  }

  function close() {
    if (closed) return;
    closed = true;
    for (const peer of peers.values()) {
      dispose(peer);
      state(peer, 'closed');
    }
    peers.clear();
    earlyOffers.clear();
    interrupted.clear();
    microphone = null;
  }
  return {update, setStream, setOutput, receive, resume, close};
}
