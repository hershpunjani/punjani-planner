// Date helpers shared by the phone app and the server.
// Plans are stored as UK wall-clock time ("2026-11-24T15:00"), so most maths is plain calendar maths.

export const TZ = 'Europe/London';

export const pad = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' -> Date at UTC midnight (used only for calendar arithmetic). */
export function parseYmd(ymd) {
  const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function toYmd(date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function addDays(ymd, n) {
  const d = parseYmd(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return toYmd(d);
}

export function daysBetween(a, b) {
  return Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
}

/** 0 = Sunday ... 6 = Saturday */
export function weekday(ymd) {
  return parseYmd(ymd).getUTCDay();
}

export function isValidYmd(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return toYmd(parseYmd(s)) === s;
}

export function isValidHm(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** Minutes after midnight for 'YYYY-MM-DDTHH:MM' (0 for a bare date). */
export function minutesOf(local) {
  if (local.length <= 10) return 0;
  const [h, m] = local.slice(11, 16).split(':').map(Number);
  return h * 60 + m;
}

/** Add minutes to a 'YYYY-MM-DDTHH:MM' string, rolling over days. */
export function addMinutes(local, mins) {
  const total = minutesOf(local) + mins;
  const dayShift = Math.floor(total / 1440);
  const rest = ((total % 1440) + 1440) % 1440;
  return `${addDays(local.slice(0, 10), dayShift)}T${pad(Math.floor(rest / 60))}:${pad(rest % 60)}`;
}

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
});

function londonParts(ms) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Current UK date and time: { date: 'YYYY-MM-DD', time: 'HH:MM', local: 'YYYY-MM-DDTHH:MM' } */
export function londonNow(ms = Date.now()) {
  const p = londonParts(ms);
  const date = `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
  const time = `${pad(p.h)}:${pad(p.mi)}`;
  return { date, time, local: `${date}T${time}` };
}

/** UK wall-clock 'YYYY-MM-DDTHH:MM' -> UTC milliseconds (handles summer time). */
export function londonToUtcMs(local) {
  const [date, time = '00:00'] = local.split('T');
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = londonParts(guess);
    const shown = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    guess += wanted - shown;
  }
  return guess;
}
