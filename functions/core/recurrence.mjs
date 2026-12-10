import { check } from './model.mjs';
const day = 86400000;

export function localClock(timeZone) {
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone, year:'numeric', month:'numeric', day:'numeric',
      hour:'numeric', minute:'numeric', second:'numeric', hourCycle:'h23' });
  } catch { check(false, 'Choose a valid meeting time zone.'); }
  return at => {
    const p = Object.fromEntries(fmt.formatToParts(at).map(({type,value}) => [type,Number(value)]));
    return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second) + (at % 1000);
  };
}

export function repeatRule(value, start, instant) {
  if (value === null || value === undefined) return null;
  check(!instant && Array.isArray(value.days) && value.days.length > 0 && value.days.length <= 7 &&
    value.days.every(n => Number.isInteger(n) && n >= 0 && n <= 6) && typeof value.timeZone === 'string' &&
    value.timeZone.length > 0 && value.timeZone.length <= 100, 'Select meeting weekdays and a time zone.');
  const days = [...new Set(value.days)].sort((a,b) => a-b);
  check(days.includes(new Date(localClock(value.timeZone)(start)).getUTCDay()), 'Include the weekday of the first meeting.');
  return {days,timeZone:value.timeZone};
}

// Iterate calendar dates in the organizer's zone. Across a spring-forward gap,
// use the later instant. Across a repeated hour, use its first occurrence.
export function repeatStarts(template, after, through) {
  const clock = localClock(template.recurrence.timeZone);
  const anchor = clock(template.start);
  const first = Math.max(1, Math.floor((clock(after) - anchor) / day));
  const starts = [];
  for (let wall = anchor + first * day; wall <= through + day; wall += day) {
    if (!template.recurrence.days.includes(new Date(wall).getUTCDay())) continue;
    const at = wallInstant(clock,wall);
    if (at > after && at <= through) starts.push(at);
  }
  return starts;
}

export function wallInstant(clock,wall) {
  const offsets = [wall-day,wall+day].map(t => clock(t)-t);
  const candidates = offsets.map(offset => wall-offset).sort((a,b) => a-b);
  return candidates.find(t => clock(t) === wall) ?? candidates.at(-1);
}
