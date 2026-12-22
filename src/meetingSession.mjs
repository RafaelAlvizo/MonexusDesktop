// Firestore stops delivering snapshots after an error. The heartbeat is
// authoritative for membership while the roster and room listeners recover.
export function watchMeetingState(subscribe, receive) {
  let stopped = false, off, retry;
  function listen() {
    off = subscribe(value => {
      if (!stopped) receive(value);
    }, () => {
      if (!stopped) retry = setTimeout(listen, 4000);
    });
  }
  listen();
  return () => { stopped = true; clearTimeout(retry); off?.(); };
}

// Coalesce device updates while a request is in flight. Timer, foreground and
// native wake events share one deadline so a hidden WebView can't build a queue.
export function meetingHeartbeat(send, connection, denied) {
  let due = Date.now() + 20000, sending, dirty = false, stopped = false, refusals = 0;
  function update() {
    if (stopped) return Promise.resolve();
    if (sending) { dirty = true; return sending; }
    sending = Promise.resolve().then(send).then(() => {
      if (stopped) return;
      refusals = 0;
      due = Date.now() + 20000;
      connection(true);
    }, error => {
      if (stopped) return;
      due = Date.now() + 4000;
      connection(false);
      const refused = ['functions/permission-denied','functions/failed-precondition',
        'functions/unauthenticated','functions/invalid-argument','functions/not-found'].includes(error.code);
      refusals = refused ? refusals + 1 : 0;
      if (refusals >= 2) {
        stopped = true;
        denied(error);
      }
    }).finally(() => {
      sending = null;
      if (dirty && !stopped) { dirty = false; update(); }
    });
    return sending;
  }
  function wake() {
    if (!sending && Date.now() >= due) update();
  }
  const timer = setInterval(wake, 4000);
  return { wake, update, close() { stopped = true; clearInterval(timer); } };
}
