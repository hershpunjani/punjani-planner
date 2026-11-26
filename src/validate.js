// Checks and tidies every plan before it is saved, whoever (or whatever AI) wrote it.
import { addDays, addMinutes, isValidHm, isValidYmd } from '../public/js/shared/dates.js';

export const OWNERS = ['dad', 'hersh', 'both'];
export const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'yearly'];

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export class ValidationError extends Error {}

/** Normalise a plan sent by the app. Throws ValidationError with a plain message. */
export function normaliseEvent(input) {
  const owner = OWNERS.includes(input.owner) ? input.owner : null;
  if (!owner) throw new ValidationError('Choose whose plan this is.');

  const title_en = str(input.title_en, 200);
  const title_gu = str(input.title_gu, 200);
  if (!title_en && !title_gu) throw new ValidationError('Give the plan a name.');

  const all_day = input.all_day ? 1 : 0;
  let start = str(input.start, 16);
  let end = str(input.end, 16);

  if (all_day) {
    start = start.slice(0, 10);
    end = (end || start).slice(0, 10);
    if (!isValidYmd(start) || !isValidYmd(end)) throw new ValidationError('That date doesn’t look right.');
    if (end < start) end = start;
  } else {
    const ok = (s) => s.length === 16 && isValidYmd(s.slice(0, 10)) && s[10] === 'T' && isValidHm(s.slice(11));
    if (!ok(start)) throw new ValidationError('That start time doesn’t look right.');
    if (!ok(end)) end = addMinutes(start, 60);
    if (end <= start) end = addMinutes(start, 60);
  }

  const repeat = REPEATS.includes(input.repeat) ? input.repeat : 'none';
  let reminder_min = input.reminder_min;
  reminder_min = Number.isInteger(reminder_min) && reminder_min >= 0 && reminder_min <= 10080 ? reminder_min : null;

  return {
    owner, title_en, title_gu, all_day, start, end, repeat, reminder_min,
    location: str(input.location, 300),
    notes: str(input.notes, 2000)
  };
}

/**
 * Turn the AI's answer into a draft the app can show for checking.
 * The AI gives separate date/time fields, which are easier for it to get right.
 */
export function draftFromAi(ai, { speaker, today }) {
  const action = ['create', 'update', 'delete', 'unclear'].includes(ai.action) ? ai.action : 'unclear';
  const out = {
    action,
    target_id: typeof ai.target_id === 'string' ? ai.target_id : null,
    question_en: str(ai.question_en, 300),
    question_gu: str(ai.question_gu, 300)
  };
  if (action === 'unclear' || action === 'delete') return out;

  const all_day = !!ai.all_day;
  const startDate = isValidYmd(ai.start_date) ? ai.start_date : today;
  const startTime = isValidHm(ai.start_time) ? ai.start_time : null;
  let endDate = isValidYmd(ai.end_date) ? ai.end_date : startDate;
  const endTime = isValidHm(ai.end_time) ? ai.end_time : null;
  if (endDate < startDate) endDate = startDate;

  let start; let end;
  if (all_day || !startTime) {
    start = startDate;
    end = endDate;
  } else {
    start = `${startDate}T${startTime}`;
    end = endTime ? `${endDate}T${endTime}` : addMinutes(start, 60);
    if (end <= start) end = endTime && endDate === startDate ? `${addDays(startDate, 1)}T${endTime}` : addMinutes(start, 60);
  }

  out.event = normaliseEvent({
    owner: OWNERS.includes(ai.owner) ? ai.owner : speaker,
    title_en: ai.title_en,
    title_gu: ai.title_gu,
    all_day: all_day || !startTime,
    start, end,
    repeat: ai.repeat,
    reminder_min: Number.isInteger(ai.reminder_minutes) ? ai.reminder_minutes : null,
    location: ai.location || '',
    notes: ai.notes || ''
  });
  return out;
}
