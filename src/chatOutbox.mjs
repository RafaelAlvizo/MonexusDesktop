import { newId } from '../functions/core/model.mjs';

// A conversation keeps its pending sends when its feed is closed and reopened.
const sessions = new WeakMap();
export function conversationOutbox(api, channel) {
  if (!sessions.has(api)) sessions.set(api, new Map());
  const conversations = sessions.get(api);
  if (conversations.has(channel)) return conversations.get(channel);
  const entries = new Map(), listeners = new Set();
  let snapshot = [], writes = Promise.resolve();

  function publish() {
    snapshot = [...entries.values()].map(({ message, phase, error, file, progress }) =>
      ({ message, phase, error, file, progress }));
    for (const listener of listeners) listener();
  }
  function complete(entry) {
    entry.phase = 'sent';
    entry.file = null;
    if (entry.seen) entries.delete(entry.payload.id);
    else {
      // Retain acknowledgments across navigation until the feed catches up.
      const confirmed = [...entries.values()].filter(item => item.phase === 'sent');
      if (confirmed.length > 50) entries.delete(confirmed[0].payload.id);
    }
    publish();
  }
  async function upload(entry) {
    entry.phase = 'uploading'; entry.error = '';
    publish();
    try {
      if (entry.bytesStored) {
        await api.command('file.finish', { id: entry.fileId });
      } else {
        entry.fileId = 'f_' + crypto.randomUUID();
        await api.upload({ kind: 'channel', container: channel, item: entry.payload.id },
          entry.file, percent => { if (entry.progress !== percent) { entry.progress = percent; publish(); } },
          undefined, entry.fileId, () => { entry.bytesStored = true; });
      }
      complete(entry);
    } catch (error) {
      entry.phase = 'uploadFailed'; entry.error = error.message;
      publish();
    }
  }
  function accept(entry) {
    entry.unlock?.();
    if (entry.accepted) return;
    entry.accepted = true;
    if (entry.file) upload(entry);
    else complete(entry);
  }
  function post(entry) {
    entry.phase = 'sending'; entry.error = '';
    publish();
    // Order quick successive posts, releasing the next on the first proof of delivery.
    // Attachment uploads run independently of subsequent messages.
    writes = writes.then(async () => {
      if (entry.accepted) return;
      const echoed = new Promise(resolve => { entry.unlock = resolve; });
      const request = api.command('channel.post', entry.payload)
        .then(() => accept(entry), error => {
          if (!entry.accepted) { entry.phase = 'failed'; entry.error = error.message; publish(); }
        });
      await Promise.race([echoed, request]);
      entry.unlock = null;
    });
  }
  const outbox = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    snapshot: () => snapshot,
    send(fields, file) {
      const payload = { ...fields, id: newId('msg'), channel, hasMedia: !!file };
      const message = { ...payload, by: api.uid, at: Date.now(),
        ...(fields.options ? { poll: { options: fields.options } } : {}) };
      const entry = { payload, message, file, progress: 0, accepted: false, seen: false };
      entries.set(payload.id, entry); post(entry);
    },
    observe(rows) {
      if (!entries.size) return;
      for (const row of rows) {
        const entry = entries.get(row.id);
        if (!entry || row.by !== api.uid) continue;
        entry.seen = true;
        if (row.deleted || (entry.fileId && row.mediaVersion === entry.fileId)) {
          entry.accepted = true; entry.unlock?.(); entries.delete(row.id); publish();
        } else if (entry.phase === 'sent') { entries.delete(row.id); publish(); }
        else accept(entry);
      }
    },
    retry(id) {
      const entry = entries.get(id);
      if (entry?.phase === 'failed') post(entry);
      if (entry?.phase === 'uploadFailed') upload(entry);
    },
    dismiss(id) {
      if (entries.get(id)?.phase === 'failed') { entries.delete(id); publish(); }
    },
  };
  conversations.set(channel, outbox);
  return outbox;
}
