export const messageSounds = [
  ['dew', 'Dewdrop'], ['marimba', 'Marimba'], ['glass', 'Glass bells'],
  ['bloom', 'Bloom'], ['tap', 'Soft tap'], ['orbit', 'Orbit'],
];
export function messageSound(uid) {
  const value = localStorage.getItem('monexus.messageSound.' + uid);
  return messageSounds.some(([id]) => id === value) ? value : 'dew';
}
export function playMessageSound(id) {
  const audio = new Audio('/chat-sounds/' + id + '.wav');
  audio.play().catch(() => {});
  return () => audio.pause();
}
