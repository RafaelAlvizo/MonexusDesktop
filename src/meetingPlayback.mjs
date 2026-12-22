// Keep playback independent of tile visibility, screen sharing and recording.
export function meetingPlayback(onBlocked) {
  const players = new Map();
  function report() {
    onBlocked([...players.values()].some(p => p.blocked));
  }
  function remove(id, p) {
    players.delete(id);
    p.track.removeEventListener('unmute', p.play);
    p.audio.pause();
    p.audio.srcObject = null;
  }
  function attach(id, track) {
    const audio = new Audio();
    const p = { audio, track, blocked: false };
    players.set(id, p);
    audio.srcObject = new MediaStream([track]);
    p.play = () => {
      if (!audio.paused || track.readyState === 'ended') return;
      audio.play().then(() => {
        if (players.get(id) !== p) return;
        p.blocked = false;
        report();
      }, () => {
        if (players.get(id) !== p) return;
        p.blocked = true;
        report();
      });
    };
    track.addEventListener('unmute', p.play);
    return p;
  }
  function resume(reset = false) {
    for (const [id, p] of [...players]) {
      const { audio, track } = p;
      // A stalled element can report paused=false even with live RTP.
      if (reset || audio.error || audio.ended || p.stalled) {
        remove(id, p);
        const replacement = attach(id, track);
        replacement.audio.volume = audio.volume;
        replacement.play();
      } else p.play();
    }
  }
  const check = () => resume();
  const timer = setInterval(() => {
    for (const p of players.values()) {
      const { audio, track } = p;
      p.stalled = !track.muted && !audio.paused && audio.currentTime === p.time && track.readyState === 'live';
      p.time = audio.currentTime;
    }
    resume();
  }, 4000);
  window.addEventListener('focus', check);
  document.addEventListener('click', check);
  return {
    sync(remote, volumeFor) {
      for (const [id, p] of players) {
        if (p.track !== remote[id]?.getAudioTracks()[0]) remove(id, p);
      }
      for (const [id, stream] of Object.entries(remote)) {
        const track = stream?.getAudioTracks()[0];
        if (!track) continue;
        const p = players.get(id) || attach(id, track);
        p.audio.volume = volumeFor(id);
        p.play();
      }
      report();
    },
    reconnect: () => resume(true),
    close() {
      clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('click', check);
      for (const [id, p] of players) remove(id, p);
    },
  };
}
