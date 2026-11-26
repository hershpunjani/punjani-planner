// Words for dates and times in Gujarati and English (used on screen, in notifications and read aloud).
import { addDays, parseYmd, weekday } from './dates.js';

export const EN_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const EN_DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const GU_DAYS = ['રવિવાર', 'સોમવાર', 'મંગળવાર', 'બુધવાર', 'ગુરુવાર', 'શુક્રવાર', 'શનિવાર'];
export const GU_DAYS_SHORT = ['રવિ', 'સોમ', 'મંગળ', 'બુધ', 'ગુરુ', 'શુક્ર', 'શનિ'];
export const GU_DAYS_LETTER = ['ર', 'સો', 'મં', 'બુ', 'ગુ', 'શુ', 'શ'];
export const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const EN_MONTHS_SHORT = EN_MONTHS.map((m) => m.slice(0, 3));
export const GU_MONTHS = ['જાન્યુઆરી', 'ફેબ્રુઆરી', 'માર્ચ', 'એપ્રિલ', 'મે', 'જૂન', 'જુલાઈ', 'ઓગસ્ટ', 'સપ્ટેમ્બર', 'ઓક્ટોબર', 'નવેમ્બર', 'ડિસેમ્બર'];

const hm = (local) => local.slice(11, 16);
const split = (t) => t.split(':').map(Number);

/** "15:00" -> "3pm", "15:30" -> "3:30pm" */
export function enTime(t, withSuffix = true) {
  const [h, m] = split(t);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const base = m ? `${h12}:${String(m).padStart(2, '0')}` : `${h12}`;
  return withSuffix ? base + (h < 12 ? 'am' : 'pm') : base;
}

/** "15:00","16:00" -> "3–4pm"; "10:00","14:00" -> "10am–2pm" */
export function enRange(a, b) {
  const sameHalf = (split(a)[0] < 12) === (split(b)[0] < 12);
  return sameHalf ? `${enTime(a, false)}–${enTime(b)}` : `${enTime(a)}–${enTime(b)}`;
}

export function guPeriod(h) {
  if (h < 4) return 'રાત્રે';
  if (h < 12) return 'સવારે';
  if (h < 17) return 'બપોરે';
  if (h < 21) return 'સાંજે';
  return 'રાત્રે';
}

function guClock(t) {
  const [h, m] = split(t);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m ? `${h12}:${String(m).padStart(2, '0')}` : `${h12}`;
}

/** "15:00" -> "બપોરે 3" */
export function guTime(t) {
  return `${guPeriod(split(t)[0])} ${guClock(t)}`;
}

/** "15:00","16:00" -> "બપોરે 3 થી 4"; "10:00","14:00" -> "સવારે 10 થી બપોરે 2" */
export function guRange(a, b) {
  const pa = guPeriod(split(a)[0]);
  const pb = guPeriod(split(b)[0]);
  return pa === pb ? `${pa} ${guClock(a)} થી ${guClock(b)}` : `${pa} ${guClock(a)} થી ${pb} ${guClock(b)}`;
}

export function enDate(ymd, { long = false, year = false } = {}) {
  const d = parseYmd(ymd);
  const day = long ? EN_DAYS[d.getUTCDay()] : EN_DAYS_SHORT[d.getUTCDay()];
  const month = long ? EN_MONTHS[d.getUTCMonth()] : EN_MONTHS_SHORT[d.getUTCMonth()];
  return `${day} ${d.getUTCDate()} ${month}${year ? ` ${d.getUTCFullYear()}` : ''}`;
}

export function guDate(ymd, { long = false, year = false } = {}) {
  const d = parseYmd(ymd);
  const day = long ? GU_DAYS[d.getUTCDay()] : GU_DAYS_SHORT[d.getUTCDay()];
  return `${day} ${d.getUTCDate()} ${GU_MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`;
}

/** "Today", "Tomorrow" or a date, in either language. */
export function dayWord(ymd, today, lang) {
  if (ymd === today) return lang === 'gu' ? 'આજે' : 'Today';
  if (ymd === addDays(today, 1)) return lang === 'gu' ? 'આવતીકાલે' : 'Tomorrow';
  return lang === 'gu' ? guDate(ymd) : enDate(ymd);
}

/**
 * When a plan happens, e.g. "3–4pm", "All day", "Fri 27 – Sun 29 Nov".
 * `occ` has occStart/occEnd (or start/end) and all_day.
 */
export function whenText(occ, lang, { withDate = false, today } = {}) {
  const s = occ.occStart || occ.start;
  const e = occ.occEnd || occ.end;
  const sd = s.slice(0, 10);
  const ed = e.slice(0, 10);
  const gu = lang === 'gu';
  const date = (ymd) => (today ? dayWord(ymd, today, lang) : gu ? guDate(ymd) : enDate(ymd));
  if (occ.all_day) {
    if (sd === ed) return withDate ? `${date(sd)}, ${gu ? 'આખો દિવસ' : 'all day'}` : (gu ? 'આખો દિવસ' : 'All day');
    return `${date(sd)} – ${date(ed)}`;
  }
  if (sd !== ed) {
    return gu ? `${date(sd)} ${guTime(hm(s))} – ${date(ed)} ${guTime(hm(e))}`
      : `${date(sd)} ${enTime(hm(s))} – ${date(ed)} ${enTime(hm(e))}`;
  }
  const range = gu ? guRange(hm(s), hm(e)) : enRange(hm(s), hm(e));
  return withDate ? `${date(sd)}, ${range}` : range;
}

export function titleIn(ev, lang) {
  if (lang === 'gu') return ev.title_gu || ev.title_en;
  return ev.title_en || ev.title_gu;
}

export { weekday };
