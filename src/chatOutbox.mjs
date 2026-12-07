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
    snapshot = [...entries.values()].map(({ message, phase, error, attachments }) => ({
      message, phase, error, files: attachments.map(a => a.file),
      progress: Math.round(attachments.reduce((sum,a) => sum + a.progress,0) / (attachments.length || 1)),
    }));
    for (const listener of listeners) listener();
  }
  function complete(entry) {
    entry.phase = 'sent';
    entry.attachments = [];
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
    const pending = entry.attachments.filter(a => !a.done);
    async function worker() {
      while (pending.length) {
        const a = pending.shift();
        try {
          if (a.stored) await api.command('file.finish', {id:a.id});
          else {
            a.id = 'f_' + crypto.randomUUID();
            await api.upload({kind:'channel',container:channel,item:entry.payload.id}, a.file,
              percent => { if (a.progress !== percent) { a.progress = percent; publish(); } },
              undefined, a.id, () => { a.stored = true; });
          }
          a.done = true;
        } catch (error) { entry.error = a.file.name + ' · ' + error.message; }
      }
    }
    await Promise.all(Array.from({length:Math.min(3,pending.length)},worker));
    if (entry.attachments.every(a => a.done)) complete(entry);
    else { entry.phase = 'uploadFailed'; publish(); }
  }
  function accept(entry) {
    entry.unlock?.();
    if (entry.accepted) return;
    entry.accepted = true;
    if (entry.attachments.length) upload(entry);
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
    send(fields, files = []) {
      const attachments = (Array.isArray(files) ? files : [files]).map(file => ({file,progress:0}));
      const payload = { ...fields, id: newId('msg'), channel, hasMedia: !!attachments.length,
        ...(attachments.length && {attachmentCount:attachments.length}) };
      const message = { ...payload, by: api.uid, at: api.serverNow?.() ?? Date.now(),
        ...(fields.options ? { poll: { options: fields.options } } : {}) };
      const entry = { payload, message, attachments, accepted: false, seen: false };
      entries.set(payload.id, entry); post(entry);
    },
    observe(rows) {
      if (!entries.size) return;
      for (const row of rows) {
        const entry = entries.get(row.id);
        if (!entry || row.by !== api.uid) continue;
        entry.seen = true;
        entry.message = row;
        for (const a of entry.attachments)
          if (a.id && (row.mediaFiles?.[a.id] || row.mediaVersion === a.id)) a.done = true;
        if (row.deleted || (entry.attachments.length && entry.attachments.every(a => a.done))) {
          entry.accepted = true; entry.unlock?.(); entries.delete(row.id); publish();
        } else if (entry.phase === 'sent') { entries.delete(row.id); publish(); }
        else accept(entry);
      }
      if (rows.length >= 50) {
        for (const [id,entry] of entries) {
          if (entry.phase === 'sent' && entry.message.at < rows[0].at) {
            entries.delete(id); publish();
          }
        }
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
