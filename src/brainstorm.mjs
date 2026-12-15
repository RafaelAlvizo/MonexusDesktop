// Limit traffic during continuous typing. Each send builds on the preceding
// acknowledgement, even if the author types faster than the network.
export function noteWriter(save, notify, delay = 320) {
  let key,
    pending,
    timer,
    request,
    rev = 0,
    active = true;
  function status(value) {
    if (active) notify(value);
  }
  function schedule() {
    if (!timer && !request) timer = setTimeout(() => flush().catch(() => {}), delay);
  }
  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (request) {
      await request;
      return flush();
    }
    if (!pending) return;
    const next = pending;
    pending = null;
    request = Promise.resolve()
      .then(() => save({ ...next, rev }))
      .then((note) => {
        rev = note.rev;
        status(pending ? { saving: true } : { saved: true });
      })
      .catch((error) => {
        pending ??= next;
        status({ error: error.message });
        throw error;
      })
      .finally(() => {
        request = null;
      });
    await request;
    if (pending) return flush();
  }
  return {
    write(note) {
      if (key !== note.id) {
        key = note.id;
        rev = note.rev;
      }
      // Clearing the editor cancels unsent text. Already shared notes need
      // an explicit delete so selecting all and replacing text is safe.
      if (!note.text.trim()) {
        clearTimeout(timer);
        timer = pending = null;
        if (!request) status({ saved: rev > 0 });
        return;
      }
      pending = note;
      status({ saving: true });
      schedule();
    },
    flush,
    reset() {
      clearTimeout(timer);
      timer = pending = key = null;
      status({});
    },
    dispose() {
      clearTimeout(timer);
      active = false;
    },
  };
}
