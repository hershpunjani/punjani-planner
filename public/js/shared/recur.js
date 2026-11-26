// Turns one stored plan into the occurrences that fall inside a date range
// (needed for repeating plans like a weekly mandir visit or a yearly birthday).
import { addDays, daysBetween, minutesOf, parseYmd, toYmd, pad } from './dates.js';

function stepDate(startYmd, repeat, i) {
  const d = parseYmd(startYmd);
  if (repeat === 'daily') d.setUTCDate(d.getUTCDate() + i);
  else if (repeat === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * i);
  else if (repeat === 'monthly' || repeat === 'yearly') {
    const day = d.getUTCDate();
    const target = new Date(Date.UTC(
      d.getUTCFullYear() + (repeat === 'yearly' ? i : 0),
      d.getUTCMonth() + (repeat === 'monthly' ? i : 0),
      1
    ));
    target.setUTCDate(day);
    // Skip months that don't have this day (e.g. 31st, or 29 Feb outside leap years).
    if (target.getUTCDate() !== day) return null;
    return toYmd(target);
  }
  return toYmd(d);
}

/**
 * @param ev stored plan ({ start, end, all_day, repeat, ... })
 * @param from 'YYYY-MM-DD' first day of the range (inclusive)
 * @param to 'YYYY-MM-DD' last day of the range (inclusive)
 * @returns occurrences: { ...ev, occStart, occEnd, occKey }
 */
export function expand(ev, from, to) {
  const startDay = ev.start.slice(0, 10);
  const endDay = ev.end.slice(0, 10);
  const spanDays = Math.max(0, daysBetween(startDay, endDay));
  const timeStart = ev.all_day ? '' : ev.start.slice(10);
  const timeEnd = ev.all_day ? '' : ev.end.slice(10);
  const out = [];
  const repeat = ev.repeat || 'none';

  const push = (dayYmd) => {
    const occEndDay = addDays(dayYmd, spanDays);
    if (dayYmd <= to && occEndDay >= from) {
      out.push({ ...ev, occStart: dayYmd + timeStart, occEnd: occEndDay + timeEnd, occKey: dayYmd });
    }
  };

  if (repeat === 'none') {
    push(startDay);
    return out;
  }

  // Jump close to the range for daily/weekly so long-running repeats stay fast.
  let i = 0;
  if (repeat === 'daily' || repeat === 'weekly') {
    const step = repeat === 'daily' ? 1 : 7;
    const gap = daysBetween(startDay, from) - spanDays;
    if (gap > 0) i = Math.floor(gap / step);
  } else if (repeat === 'monthly') {
    const gapMonths = (parseYmd(from).getUTCFullYear() - parseYmd(startDay).getUTCFullYear()) * 12
      + parseYmd(from).getUTCMonth() - parseYmd(startDay).getUTCMonth() - 1;
    if (gapMonths > 0) i = gapMonths;
  } else if (repeat === 'yearly') {
    const gapYears = parseYmd(from).getUTCFullYear() - parseYmd(startDay).getUTCFullYear() - 1;
    if (gapYears > 0) i = gapYears;
  }

  for (let guard = 0; guard < 1000; guard++, i++) {
    const day = stepDate(startDay, repeat, i);
    if (day === null) continue;
    if (day > to) break;
    push(day);
  }
  return out;
}

/** Expand many plans and sort them: all-day first, then by start time. */
export function expandAll(events, from, to) {
  return events
    .flatMap((ev) => expand(ev, from, to))
    .sort((a, b) => {
      if (a.occStart.slice(0, 10) !== b.occStart.slice(0, 10)) return a.occStart < b.occStart ? -1 : 1;
      if (a.all_day !== b.all_day) return a.all_day ? -1 : 1;
      return minutesOf(a.occStart) - minutesOf(b.occStart);
    });
}

export { pad };
