export const messageSounds = [
  ['dew', 'Dewdrop'], ['marimba', 'Marimba'], ['glass', 'Glass bells'],
  ['bloom', 'Bloom'], ['tap', 'Soft tap'], ['orbit', 'Orbit'],
];
export function messageSound(uid) {
  const value = localStorage.getItem('monexus.messageSound.' + uid);
  return messageSounds.some(([id]) => id === value) ? value : 'dew';
}
export function messageVolume(uid) {
  const raw = localStorage.getItem('monexus.messageVolume.' + uid);
  const level = Number(raw);
  return raw?.trim() && Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0.75;
}
export function playMessageSound(id, volume) {
  const audio = new Audio('/chat-sounds/' + id + '.wav');
  audio.volume = volume;
  if (volume > 0) audio.play().catch(() => {});
  return () => audio.pause();
}
