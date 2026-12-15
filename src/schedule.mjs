import { meetingEnded } from '../functions/core/model.mjs';
import { localClock, wallInstant } from '../functions/core/recurrence.mjs';

export const dayKey = (d) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');

export function firstMeeting(start, days, zone, now) {
  const clock = localClock(zone);
  let wall = Date.parse(start + 'Z');
  if (!Number.isFinite(wall)) return null;
  if (!days.length) return wallInstant(clock, wall);
  // Keep the chosen time even if today's slot has passed or the first day is a weekend.
  const day = 86400000;
  wall += Math.max(0, Math.floor(clock(now) / day) - Math.floor(wall / day)) * day;
  for (let i = 0; i <= 7; i++, wall += day) {
    if (!days.includes(new Date(wall).getUTCDay())) continue;
    const at = wallInstant(clock, wall);
    if (at >= now) return at;
  }
  return null;
}

export function scheduleRows(rooms, now, day) {
  const today = dayKey(new Date(now));
  const scheduled = [],
    calendar = [],
    upcoming = [],
    live = [],
    history = [],
    series = new Set();
  // The subscription is ordered by start. Keep the full sequence for calendar navigation.
  for (const m of rooms) {
    const date = dayKey(new Date(m.start));
    if (meetingEnded(m, now) || (m.seriesId && m.end == null && date < today)) {
      history.push(m);
      continue;
    }
    if (!m.instant && date === today) scheduled.push(m);
    if (m.start <= now) {
      live.push(m);
      continue;
    }
    if (date === day) calendar.push(m);
    if (m.seriesId && series.has(m.seriesId)) continue;
    if (m.seriesId) series.add(m.seriesId);
    upcoming.push(m);
  }
  return { scheduled, calendar, upcoming, live, history: history.reverse() };
}
