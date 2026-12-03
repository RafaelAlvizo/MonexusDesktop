const delay = 10 * 60 * 1000;

export function unreadReminderPlan(rows, history, now) {
  const next = {}, due = [];
  let wait = Infinity;
  for (const row of rows) {
    if (!row.peer || !row.firstUnread) continue;
    const at = Number(row.firstUnread.split('_')[0]);
    if (!Number.isSafeInteger(at) || at <= 0) continue;
    const previous = history[row.channel];
    const same = previous && previous.read === row.readThrough;
    const first = same ? Math.min(at, previous.first) : at;
    const sent = !!(same && previous.sent);
    next[row.channel] = { read:row.readThrough, first, sent };
    if (sent || !row.confirmed) continue;
    const remaining = first + delay - now;
    if (remaining <= 0) due.push(row);
    else wait = Math.min(wait,remaining);
  }
  return { next, due, wait };
}
