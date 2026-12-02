const sessions = new WeakMap();

export function conversationReactions(api, channel) {
  if (!sessions.has(api)) sessions.set(api, new Map());
  const conversations = sessions.get(api);
  if (conversations.has(channel)) return conversations.get(channel);
  const entries = new Map(), listeners = new Set();
  let snapshot = new Map();

  function publish() {
    snapshot = new Map();
    for (const entry of entries.values()) {
      if (!snapshot.has(entry.id)) snapshot.set(entry.id, new Map());
      snapshot.get(entry.id).set(entry.emoji, entry.desired);
    }
    for (const notify of listeners) notify();
  }
  function remove(entry) {
    clearTimeout(entry.expiry);
    entries.delete(entry.key);
    publish();
  }
  async function flush(entry, fail) {
    entry.running = true;
    try {
      // The server toggles the current user's reaction. Keep only the latest
      // intent while a toggle is in flight, so double taps cannot race.
      while (entry.written !== entry.desired) {
        await api.command('channel.react', { channel, id: entry.id, emoji: entry.emoji });
        entry.written = !entry.written;
      }
      entry.running = false;
      if (entry.observed === entry.desired) remove(entry);
      else entry.expiry = setTimeout(() => remove(entry), 15000);
    } catch (error) {
      remove(entry);
      fail(error);
    }
  }
  const queue = {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    snapshot: () => snapshot,
    toggle(message, emoji, fail) {
      const id = message.id, key = id + '/' + emoji;
      const selected = !!message.reactions?.[emoji]?.[api.uid];
      const entry = entries.get(key) || { key, id, emoji, desired: selected, observed: selected, written: selected };
      clearTimeout(entry.expiry);
      entry.desired = !entry.desired;
      entries.set(key, entry);
      publish();
      if (!entry.running) flush(entry, fail);
    },
    observe(messages) {
      for (const entry of entries.values()) {
        const row = messages.get(entry.id);
        if (!row) continue;
        entry.observed = !!row.reactions?.[entry.emoji]?.[api.uid];
        if (!entry.running && (row.deleted || entry.observed === entry.desired)) remove(entry);
      }
    }
  };
  conversations.set(channel, queue);
  return queue;
}

export function displayedReactions(reactions, pending, uid) {
  if (!pending) return reactions;
  const next = { ...reactions };
  for (const [emoji, selected] of pending) {
    const users = { ...next[emoji] };
    if (selected) users[uid] = true;
    else delete users[uid];
    next[emoji] = users;
  }
  return next;
}
