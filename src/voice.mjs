// Camera and screen share switch tracks on the same negotiated video transceiver.
export function voiceRoom({ api, room, session, ice, onRemote, onState, onError }) {
  const peers = new Map(),
    pending = new Map();
  let closed = false,
    mic = null,
    videoTrack = null;
  function dispose(p) {
    p.pc.ontrack = null;
    p.pc.onconnectionstatechange = null;
    p.pc.close();
    peers.delete(p.uid);
    onRemote(p.uid, null);
  }
  async function gather(pc) {
    if (pc.iceGatheringState === 'complete') return;
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', change);
        resolve();
      };
      const change = () => {
        if (pc.iceGatheringState === 'complete') done();
      };
      const timer = setTimeout(done, 9000);
      pc.addEventListener('icegatheringstatechange', change);
      change();
    });
  }
  async function send(p) {
    await gather(p.pc);
    if (closed || peers.get(p.uid) !== p) return;
    const { type, sdp } = p.pc.localDescription;
    await api.command('meeting.signal', {
      id: room,
      session,
      target: p.uid,
      targetSession: p.session,
      type,
      sdp,
      generation: p.generation,
    });
  }
  function queue(p, fn) {
    p.queue = p.queue
      .then(async () => {
        if (!closed && peers.get(p.uid) === p) await fn();
      })
      .catch((e) => {
        if (!closed && peers.get(p.uid) === p) {
          p.retryAfter = Date.now() + 3000;
          p.retry = true;
          onError(e);
        }
      });
  }
  // Only the elected offerer creates an ICE restart. The answerer can request
  // one if it loses inbound audio while the other side still looks connected.
  function recover(p) {
    if (closed || peers.get(p.uid) !== p || p.recovering || Date.now() < p.retryAfter) return;
    p.retry = false;
    p.recovering = true;
    p.retryAfter = Date.now() + 18000;
    p.lastAudio = Date.now();
    if (p.initiator) offer(p, true);
    else
      queue(p, () =>
        api.command('meeting.signal', {
          id: room,
          session,
          target: p.uid,
          targetSession: p.session,
          type: 'restart',
          generation: crypto.randomUUID(),
        }),
      );
    p.queue.finally(() => {
      p.recovering = false;
    });
  }
  async function monitor(p) {
    if (p.checking || p.recovering) return;
    const now = Date.now(),
      state = p.pc.connectionState;
    if (
      p.retry ||
      state === 'failed' ||
      (state !== 'connected' && now - p.changed > (state === 'disconnected' ? 5000 : 22000))
    ) {
      recover(p);
      return;
    }
    if (state !== 'connected' || p.muted || !p.audio) {
      p.lastAudio = now;
      return;
    }
    p.checking = true;
    try {
      // Silence is normal. Only a lack of incoming packets while the remote
      // microphone is on should cause a restart.
      const stats = await p.audio.receiver.getStats();
      let packets = 0;
      stats.forEach((row) => {
        if (row.type === 'inbound-rtp') packets += row.packetsReceived || 0;
      });
      if (packets !== p.packets) p.lastAudio = now;
      else if (!p.muted && now - p.lastAudio >= 10000) recover(p);
      p.packets = packets;
    } catch {
      /* Connection state still provides recovery on older runtimes. */
    } finally {
      p.checking = false;
    }
  }
  const watchdog = setInterval(() => {
    for (const p of peers.values()) monitor(p);
  }, 2500);
  function offer(p, restart = false) {
    return queue(p, async () => {
      p.generation = crypto.randomUUID();
      await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart: restart }));
      await send(p);
    });
  }
  function signal(msg) {
    const p = peers.get(msg.from);
    if (!p || p.session !== msg.session) {
      pending.set(msg.session, msg);
      return;
    }
    if (msg.type === 'restart') {
      if (p.initiator && msg.generation !== p.lastRequest) {
        p.lastRequest = msg.generation;
        recover(p);
      }
      return;
    }
    queue(p, async () => {
      if (msg.type === 'offer' && !p.initiator) {
        if (p.generation === msg.generation) return;
        p.generation = msg.generation;
        await p.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        // Answer on the offered media lines. Creating additional transceivers here
        // would attach outgoing tracks to lines the offer never negotiated.
        for (const transceiver of p.pc.getTransceivers()) {
          const kind = transceiver.receiver.track.kind;
          if (kind !== 'audio' && kind !== 'video') continue;
          p[kind] = transceiver;
          transceiver.direction = 'sendrecv';
          await transceiver.sender.replaceTrack(kind === 'audio' ? mic : videoTrack);
        }
        await p.pc.setLocalDescription(await p.pc.createAnswer());
        await send(p);
      } else if (
        msg.type === 'answer' &&
        p.initiator &&
        msg.generation === p.generation &&
        p.pc.signalingState === 'have-local-offer'
      ) {
        await p.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      }
    });
  }
  let off, retryListener;
  function listen() {
    off = api.watchSignals(room, session, signal, (e) => {
      if (closed) return;
      onError(e);
      retryListener = setTimeout(listen, 4000);
    });
  }
  listen();
  function add(row) {
    const pc = new RTCPeerConnection({ iceServers: ice }),
      remote = new MediaStream();
    const initiator = session < row.session;
    const audio = initiator ? pc.addTransceiver('audio', { direction: 'sendrecv' }) : null,
      video = initiator ? pc.addTransceiver('video', { direction: 'sendrecv' }) : null;
    const p = {
      pc,
      session: row.session,
      uid: row.uid,
      remote,
      audio,
      video,
      changed: Date.now(),
      lastAudio: Date.now(),
      retryAfter: 0,
      muted: row.muted,
      queue: Promise.resolve(),
      initiator,
    };
    peers.set(row.uid, p);
    pc.ontrack = (e) => {
      for (const old of remote.getTracks())
        if (old.kind === e.track.kind && old !== e.track) remote.removeTrack(old);
      if (!remote.getTracks().includes(e.track)) remote.addTrack(e.track);
      onRemote(row.uid, remote);
    };
    pc.onconnectionstatechange = () => {
      onState(row.uid, pc.connectionState);
      p.changed = Date.now();
      if (pc.connectionState === 'connected') {
        p.lastAudio = p.changed;
        p.retry = false;
      }
      if (pc.connectionState === 'failed') recover(p);
    };
    queue(p, async () => {
      await audio?.sender.replaceTrack(mic);
      await video?.sender.replaceTrack(videoTrack);
    });
    if (p.initiator) offer(p);
    if (pending.has(row.session)) {
      signal(pending.get(row.session));
      pending.delete(row.session);
    }
  }
  return {
    sync(rows) {
      const live = rows.filter((x) => x.uid !== api.uid && x.status === 'admitted');
      for (const p of peers.values())
        if (!live.some((row) => row.uid === p.uid && row.session === p.session)) dispose(p);
      for (const row of live) {
        const p = peers.get(row.uid);
        if (!p) add(row);
        else p.muted = row.muted;
      }
    },
    updateIce(servers) {
      ice = servers;
      for (const peer of peers.values())
        peer.pc.setConfiguration({ ...peer.pc.getConfiguration(), iceServers: servers });
    },
    async microphone(track) {
      mic = track;
      await Promise.all([...peers.values()].map((p) => p.audio?.sender.replaceTrack(track)));
    },
    async video(track) {
      videoTrack = track;
      await Promise.all([...peers.values()].map((p) => p.video?.sender.replaceTrack(track)));
    },
    close() {
      closed = true;
      clearInterval(watchdog);
      clearTimeout(retryListener);
      off?.();
      for (const p of peers.values()) dispose(p);
      pending.clear();
    },
  };
}
