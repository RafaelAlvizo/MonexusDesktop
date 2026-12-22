const defaultRingVolume = 0.9;

// Route the cue to local speakers only, never through the outgoing call mix.
export function joinChime(context, volume) {
  if (!volume || !context || context.state === 'closed') return;
  for (const [offset, frequency] of [[0, 587.33], [0.12, 880]]) {
    const note = context.createOscillator(), gain = context.createGain();
    const start = context.currentTime + offset;
    note.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.12 * volume, start + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
    note.connect(gain).connect(context.destination);
    note.onended = () => { note.disconnect(); gain.disconnect(); };
    note.start(start);
    note.stop(start + 0.33);
  }
}

export function meetingSoundEnabled(uid, setting) {
  return localStorage.getItem('monexus.audio.' + uid + '.' + setting) !== 'off';
}

export function setMeetingSound(uid, setting, enabled) {
  localStorage.setItem('monexus.audio.' + uid + '.' + setting, enabled ? 'on' : 'off');
}

export function ringtoneVolume(uid) {
  const value = localStorage.getItem('monexus.audio.' + uid + '.ringVolume');
  return value === null || !Number.isFinite(Number(value)) ? defaultRingVolume : Math.max(0, Math.min(1, Number(value)));
}
export function setRingtoneVolume(uid, value) {
  localStorage.setItem('monexus.audio.' + uid + '.ringVolume', String(Math.max(0, Math.min(1, value))));
}

export const meetingRingtones = [
  { id: 'classic', name: 'Classic', notes: [[0, 440], [0.19, 554.37]] },
  { id: 'chime', name: 'Chime', notes: [[0, 659.25], [0.18, 783.99], [0.36, 987.77]] },
  { id: 'soft', name: 'Soft bell', notes: [[0, 523.25], [0.32, 392]] },
  { id: 'pulse', name: 'Pulse', notes: [[0, 493.88], [0.16, 493.88], [0.40, 659.25]] },
  { id: 'cascade', name: 'Cascade (long)', notes: [
    [0, 523.25, 0.42], [0.42, 659.25, 0.42], [0.84, 783.99, 0.65],
    [1.65, 880, 0.45], [2.1, 783.99, 0.45], [2.55, 659.25, 0.85],
  ] },
  { id: 'long-bell', name: 'Long bell', notes: [
    [0, 587.33, 0.8], [0.85, 739.99, 0.95], [2.2, 587.33, 0.8],
    [3.05, 739.99, 0.95], [4.2, 880, 1.1],
  ] },
];

function ringtoneFor(id) {
  return meetingRingtones.find(tone => tone.id === id) || meetingRingtones[0];
}

export function getMeetingRingtone(uid) {
  return ringtoneFor(localStorage.getItem('monexus.audio.' + uid + '.ringtoneChoice')).id;
}

export function setMeetingRingtone(uid, id) {
  localStorage.setItem('monexus.audio.' + uid + '.ringtoneChoice', ringtoneFor(id).id);
}

// A preview plays one complete phrase. Invitations repeat it until dismissed or expired.
export function ringMeeting(duration, id, volume = defaultRingVolume) {
  const { notes } = ringtoneFor(id);
  const phraseMs = 1000 * Math.max(...notes.map(([delay, , length = 0.27]) => delay + length));
  if (!volume || (duration != null && duration <= 0)) return () => {};
  const audio = new AudioContext();
  let stopped = false;
  function ring() {
    if (stopped || audio.state !== 'running') return;
    const now = audio.currentTime, peak = Math.max(0.0001, 0.4 * volume);
    for (const [delay, frequency, length = 0.27] of notes) {
      const start = now + delay;
      const note = audio.createOscillator(), gain = audio.createGain();
      note.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.035);
      gain.gain.setValueAtTime(peak, start + length * 0.45);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      note.connect(gain).connect(audio.destination);
      note.start(start); note.stop(start + length);
      note.onended = () => { note.disconnect(); gain.disconnect(); };
    }
  }
  let repeat;
  let timeout = duration == null ? null : setTimeout(stop, duration);
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(repeat); clearTimeout(timeout);
    if (audio.state !== 'closed') audio.close().catch(() => {});
  }
  audio.resume().then(() => {
    if (stopped) return;
    ring();
    if (duration == null) timeout = setTimeout(stop, phraseMs + 50);
    else repeat = setInterval(ring, Math.max(2300, phraseMs + 1200));
  }).catch(stop);
  return stop;
}
