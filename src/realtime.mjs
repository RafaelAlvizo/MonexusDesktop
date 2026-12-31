// Ignore an older HTTPS response when a live snapshot has already arrived.
export function subscribeWithFallback({ watchConnection, watchRows, read, update, fail, grace = 2500, interval = 3000, maxInterval = 30000, watchChanges }) {
  let active = true, connected = false, streaming = false, pending = false;
  let revision = 0, timer, receivedOffline = false, confirmConnection = false;
  let delay = interval, previous, requested = false, denied = false;
  const forbidden = error => /permission[-_ ]denied/i.test(error?.code || error?.message || '');
  function schedule(delay) {
    clearTimeout(timer);
    if (active && !pending && !streaming && !denied) timer = setTimeout(refresh, delay);
  }
  async function refresh() {
    if (!active || pending || streaming) return;
    pending = true; requested = false;
    const start = revision;
    try {
      const rows = await read();
      if (active && revision === start) {
        const signature = JSON.stringify(rows);
        delay = signature === previous ? Math.min(maxInterval, delay * 2) : interval;
        previous = signature;
        streaming = connected && confirmConnection;
        confirmConnection = false;
        update(rows, streaming);
      }
    } catch (error) {
      if (active && revision === start) {
        denied = forbidden(error);
        delay = Math.min(maxInterval, delay * 2);
        fail(error);
      }
    } finally {
      pending = false;
      schedule(requested || (confirmConnection && revision !== start) ? 0 : delay);
    }
  }
  const stopConnection = watchConnection(online => {
    connected = online;
    if (!online) { revision++; receivedOffline = streaming || receivedOffline; confirmConnection = false; streaming = false; delay = interval; previous = undefined; schedule(grace); }
    else if (receivedOffline) {
      // Confirm a snapshot that preceded the connection callback, then rely on live updates.
      revision++;
      confirmConnection = true;
      receivedOffline = false;
      schedule(0);
    }
  });
  const stopRows = watchRows(rows => {
    if (!active) return;
    if (!connected) { receivedOffline = true; return; }
    revision++;
    confirmConnection = false;
    streaming = true;
    clearTimeout(timer);
    update(rows, true);
  }, error => {
    if (!active) return;
    revision++;
    streaming = false;
    receivedOffline = false;
    confirmConnection = false;
    // A blocked stream can still have an authorized HTTPS fallback.
    fail(error);
    schedule(grace);
  });
  // Mutations and incoming notices wake the fallback even during backoff.
  const stopChanges = watchChanges?.(() => {
    if (!active || streaming || denied) return;
    requested = true;
    schedule(100);
  });
  schedule(grace);
  return () => { active = false; clearTimeout(timer); stopRows(); stopConnection(); stopChanges?.(); };
}
