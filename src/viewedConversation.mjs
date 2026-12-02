let currentConversation = '';

function lockName(account, channel) {
  return 'monexus.viewing.' + JSON.stringify([account, channel]);
}

export function trackViewedConversation(account, channel) {
  if (!channel) return;
  const name = lockName(account, channel);
  currentConversation = name;
  // A pop-out shares its focused conversation with the notification listener
  // in the main window. The browser releases the lock if the pop-out closes.
  let release;
  function clear() {
    release?.();
    release = null;
  }
  function sync() {
    if (document.hidden || !document.hasFocus()) return clear();
    if (release || !navigator.locks) return;
    const held = new Promise(resolve => { release = resolve; });
    navigator.locks.request(name, { mode: 'shared' }, () => held).catch(clear);
  }
  window.addEventListener('focus', sync);
  window.addEventListener('blur', clear);
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    currentConversation = '';
    clear();
    window.removeEventListener('focus', sync);
    window.removeEventListener('blur', clear);
    window.removeEventListener('pagehide', clear);
    window.removeEventListener('pageshow', sync);
    document.removeEventListener('visibilitychange', sync);
  };
}

export async function isViewingConversation(account, channel) {
  const name = lockName(account, channel);
  if (!document.hidden && document.hasFocus()) return currentConversation === name;
  const locks = await navigator.locks?.query().catch(() => null);
  return !!locks?.held.some(lock => lock.name === name);
}
