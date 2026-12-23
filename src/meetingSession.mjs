// Firestore stops delivering snapshots after an error. The heartbeat is
// authoritative for membership while the roster and room listeners recover.
export function watchMeetingState(subscribe, receive) {
  let stopped = false, off, retry;
  function listen() {
    off = subscribe(value => {
      if (!stopped) receive(value);
    }, () => {
      if (!stopped) retry = setTimeout(listen, 1500);
    });
  }
  listen();
  return () => { stopped = true; clearTimeout(retry); off?.(); };
}

// A missed Firestore update is not a hang-up. Keep an existing live link
// visible briefly, but never start one from an expired or replaced seat.
export function meetingRoster(rows, now, uid, connected) {
  return rows.filter(row => row.status === 'admitted' && (
    row.seen > now - 90000 ||
    (row.seen > now - 300000 && (row.uid === uid || connected(row)))
  ));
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
      due = Date.now() + 1500;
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
  const timer = setInterval(wake, 1500);
  return { wake, update, close() { stopped = true; clearInterval(timer); } };
}
