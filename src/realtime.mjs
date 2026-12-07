// Ignore an older HTTPS response when a live snapshot has already arrived.
export function subscribeWithFallback({ watchConnection, watchRows, read, update, fail, interval = 5000 }) {
  let active = true, connected = false, streaming = false, pending = false;
  let revision = 0, timer, receivedOffline = false, confirmConnection = false;
  function schedule(delay) {
    clearTimeout(timer);
    if (active && !pending && !streaming) timer = setTimeout(refresh, delay);
  }
  async function refresh() {
    if (!active || pending || streaming) return;
    pending = true;
    const start = revision;
    try {
      const rows = await read();
      if (active && revision === start) {
        streaming = connected && confirmConnection;
        confirmConnection = false;
        update(rows, streaming);
      }
    } catch (error) {
      if (active && revision === start) fail(error);
    } finally {
      pending = false;
      schedule(confirmConnection && revision !== start ? 0 : interval);
    }
  }
  const stopConnection = watchConnection(online => {
    connected = online;
    if (!online) { revision++; receivedOffline = false; confirmConnection = false; streaming = false; schedule(0); }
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
    fail(error);
    schedule(0);
  });
  schedule(0);
  return () => { active = false; clearTimeout(timer); stopRows(); stopConnection(); };
}
