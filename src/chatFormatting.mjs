// Map formatting offsets through a single textarea replacement (including paste and undo).
export function textChange(before, after, caret) {
  let start = 0, end = before.length, nextEnd = after.length;
  const limit = Number.isInteger(caret) ? Math.max(0, Math.min(caret, nextEnd)) : nextEnd;
  while (end > 0 && nextEnd > limit && before[end - 1] === after[nextEnd - 1]) {
    end--; nextEnd--;
  }
  while (start < end && start < limit && before[start] === after[start]) start++;
  while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) {
    end--; nextEnd--;
  }
  return { start, end, nextEnd };
}

export function shiftFormats(formats, { start, end, nextEnd }, active = []) {
  const delta = nextEnd - end;
  const next = [];
  for (const mark of formats) {
    if (mark.end <= start) next.push(mark);
    else if (mark.start >= end) next.push({ ...mark, start: mark.start + delta, end: mark.end + delta });
    else {
      if (mark.start < start) next.push({ ...mark, end: start });
      if (mark.start < start && mark.end > end && nextEnd > start)
        next.push({ ...mark, start, end: nextEnd });
      if (mark.end > end) next.push({ ...mark, start: nextEnd, end: mark.end + delta });
    }
  }
  if (nextEnd > start) for (const kind of active) next.push({ kind, start, end: nextEnd });
  return mergeFormats(next);
}

function mergeFormats(marks) {
  const sorted = [...marks].sort((a,b) => a.kind.localeCompare(b.kind) ||
    (a.href || '').localeCompare(b.href || '') || a.start - b.start);
  const merged = [];
  for (const mark of sorted) {
    const last = merged.at(-1);
    if (last && last.kind === mark.kind && last.href === mark.href && last.end >= mark.start)
      last.end = Math.max(last.end, mark.end);
    else merged.push({ ...mark });
  }
  return merged;
}

export function toggleFormat(formats, start, end, kind, href) {
  const off = formats.some(m => m.kind === kind && m.start <= start && m.end >= end && m.href === href);
  const next = formats.flatMap(m => {
    if (m.kind !== kind || m.end <= start || m.start >= end) return [m];
    return [...(m.start < start ? [{ ...m, end: start }] : []), ...(m.end > end ? [{ ...m, start: end }] : [])];
  });
  if (!off) next.push({ start, end, kind, ...(href ? { href } : {}) });
  return mergeFormats(next);
}

export function trimChat(body, formats) {
  const offset = body.length - body.trimStart().length, text = body.trim();
  return { body: text, formats: formats.map(m => ({ ...m, start: Math.max(0, m.start - offset),
    end: Math.min(text.length, m.end - offset) })).filter(m => m.end > m.start) };
}
