import { useSyncExternalStore } from 'react';

// A shared Web Lock belongs to the call window and is released by the browser
// if that window closes or crashes. Concurrent calls can each hold a lock.
const name = 'monexus.presentation';
const channel = new BroadcastChannel(name);
const listeners = new Set();
let privateMode = true, revision = 0, recovery;
function update(value) {
  if (value === privateMode) return;
  privateMode = value;
  listeners.forEach(fn => fn());
}
async function refresh() {
  const current = ++revision;
  const locks = await navigator.locks?.query();
  if (current !== revision) return;
  update(!!locks?.held.some(lock => lock.name === name));
  clearTimeout(recovery);
  if (privateMode) recovery = setTimeout(refresh, 3000);
}
channel.onmessage = refresh;
window.addEventListener('pageshow', refresh);
refresh();
export const presentationPrivate = () => privateMode;
function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const usePresentationPrivacy = () => useSyncExternalStore(subscribe, presentationPrivate);

export function protectPresentation() {
  if (!navigator.locks) throw Error('This browser cannot protect notifications during sharing.');
  let acquired, release;
  const ready = new Promise(resolve => { acquired = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  const task = navigator.locks.request(name, {mode:'shared'}, async () => {
    ++revision;
    update(true);
    channel.postMessage('sharing');
    acquired();
    await held;
  }).finally(() => { channel.postMessage('refresh'); refresh(); });
  return { ready: Promise.race([ready, task]), release };
}
