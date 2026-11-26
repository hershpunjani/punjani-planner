// A tiny rule-based stand-in for the AI, used only in local development and tests
// (so the app can be tried without any accounts). Understands simple English like
// "dentist on tuesday at 3pm" or "golf saturday 10am to 2pm".
import { addDays, weekday } from '../public/js/shared/dates.js';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const GU = { dentist: 'ડેન્ટિસ્ટ', doctor: 'ડૉક્ટર', golf: 'ગોલ્ફ', dinner: 'ડિનર', mandir: 'મંદિર', football: 'ફૂટબોલ' };

function toTime(h, m, ap) {
  let hour = Number(h);
  if (ap === 'pm' && hour < 12) hour += 12;
  if (ap === 'am' && hour === 12) hour = 0;
  if (!ap && hour >= 1 && hour <= 7) hour += 12;
  return `${String(hour).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
}

export function mockParse(text, { speaker, now }) {
  const lower = text.toLowerCase();
  let date = now.date;
  if (/tomorrow/.test(lower)) date = addDays(now.date, 1);
  const dayIdx = DAYS.findIndex((d) => lower.includes(d));
  if (dayIdx >= 0) {
    let diff = (dayIdx - weekday(now.date) + 7) % 7;
    if (diff === 0) diff = 7;
    date = addDays(now.date, diff);
  }
  const times = [...lower.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/g)]
    .filter((m) => m[3] || m[2] || /at|to|-/.test(lower));
  const start_time = times[0] ? toTime(times[0][1], times[0][2], times[0][3]) : null;
  const end_time = times[1] ? toTime(times[1][1], times[1][2], times[1][3] || times[0][3]) : null;

  const word = Object.keys(GU).find((w) => lower.includes(w));
  const cleaned = text.replace(/\b(on|at|to|this|next|tomorrow|today)\b/gi, ' ')
    .replace(new RegExp(DAYS.join('|'), 'gi'), ' ')
    .replace(/\b\d{1,2}(:\d{2})?\s*(am|pm)?\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  const title_en = cleaned ? cleaned[0].toUpperCase() + cleaned.slice(1) : 'Plan';

  return {
    action: /cancel|delete/.test(lower) ? 'unclear' : 'create',
    target_id: null,
    owner: /\b(we|both|family)\b/.test(lower) ? 'both' : speaker,
    title_en,
    title_gu: word ? GU[word] : title_en,
    all_day: !start_time,
    start_date: date,
    start_time,
    end_date: date,
    end_time,
    repeat: /every week/.test(lower) ? 'weekly' : 'none',
    reminder_minutes: /remind/.test(lower) ? 60 : null,
    location: null,
    notes: null,
    question_en: /cancel|delete/.test(lower) ? 'Which plan should I cancel?' : null,
    question_gu: /cancel|delete/.test(lower) ? 'કયો પ્લાન રદ કરું?' : null
  };
}
