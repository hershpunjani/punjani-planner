import { describe, expect, it } from 'vitest';
import { addDays, addMinutes, londonNow, londonToUtcMs, weekday } from '../public/js/shared/dates.js';
import { expand, expandAll } from '../public/js/shared/recur.js';
import { enRange, guRange, whenText, enTime, guTime } from '../public/js/shared/format.js';
import { buildIcs } from '../src/ics.js';
import { draftFromAi, normaliseEvent, ValidationError } from '../src/validate.js';
import { mockParse } from '../src/mock-ai.js';
import { fromGoogle, toGoogle } from '../src/google.js';

describe('dates', () => {
  it('adds days across months and leap years', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addMinutes('2026-11-24T23:30', 60)).toBe('2026-11-25T00:30');
  });
  it('knows 23 Nov 2026 is a Monday', () => {
    expect(weekday('2026-11-23')).toBe(1);
  });
  it('converts UK time to UTC in winter and summer', () => {
    expect(new Date(londonToUtcMs('2026-11-24T15:00')).toISOString()).toBe('2026-11-24T15:00:00.000Z');
    expect(new Date(londonToUtcMs('2026-07-01T15:00')).toISOString()).toBe('2026-07-01T14:00:00.000Z');
    expect(londonNow(Date.parse('2026-07-01T14:00:00Z')).local).toBe('2026-07-01T15:00');
  });
});

describe('repeating plans', () => {
  const base = { id: 'a', all_day: false, start: '2026-11-02T18:00', end: '2026-11-02T19:00' };
  it('expands weekly plans into the range', () => {
    const occ = expand({ ...base, repeat: 'weekly' }, '2026-11-20', '2026-12-05');
    expect(occ.map((o) => o.occStart)).toEqual(['2026-11-23T18:00', '2026-11-30T18:00']);
  });
  it('skips months without the day', () => {
    const ev = { id: 'b', all_day: true, start: '2026-01-31', end: '2026-01-31', repeat: 'monthly' };
    const occ = expand(ev, '2026-01-01', '2026-05-31').map((o) => o.occKey);
    expect(occ).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
  });
  it('keeps multi-day plans that started before the range', () => {
    const ev = { id: 'c', all_day: true, start: '2026-11-27', end: '2026-11-29', repeat: 'none' };
    expect(expand(ev, '2026-11-28', '2026-11-28')).toHaveLength(1);
  });
  it('sorts all-day plans first on a day', () => {
    const list = expandAll([
      { ...base, id: 't', start: '2026-11-23T11:00', end: '2026-11-23T12:00', repeat: 'none' },
      { id: 'd', all_day: true, start: '2026-11-23', end: '2026-11-23', repeat: 'none' }
    ], '2026-11-23', '2026-11-23');
    expect(list.map((o) => o.id)).toEqual(['d', 't']);
  });
});

describe('words for times', () => {
  it('writes English ranges like a person would', () => {
    expect(enRange('15:00', '16:00')).toBe('3–4pm');
    expect(enRange('10:00', '14:00')).toBe('10am–2pm');
    expect(enRange('19:30', '22:00')).toBe('7:30–10pm');
    expect(enTime('00:00')).toBe('12am');
  });
  it('writes Gujarati times with the part of the day', () => {
    expect(guTime('15:00')).toBe('બપોરે 3');
    expect(guRange('15:00', '16:00')).toBe('બપોરે 3 થી 4');
    expect(guRange('10:00', '14:00')).toBe('સવારે 10 થી બપોરે 2');
  });
  it('describes all-day and multi-day plans', () => {
    expect(whenText({ all_day: true, start: '2026-11-23', end: '2026-11-23' }, 'en')).toBe('All day');
    expect(whenText({ all_day: true, start: '2026-11-27', end: '2026-11-29' }, 'en')).toBe('Fri 27 Nov – Sun 29 Nov');
    expect(whenText({ all_day: false, start: '2026-11-24T15:00', end: '2026-11-24T16:00' }, 'en', { withDate: true, today: '2026-11-23' }))
      .toBe('Tomorrow, 3–4pm');
  });
});

describe('checking plans', () => {
  it('fills in a one-hour end time', () => {
    const ev = normaliseEvent({ owner: 'dad', title_en: 'Dentist', start: '2026-11-24T15:00' });
    expect(ev.end).toBe('2026-11-24T16:00');
  });
  it('refuses a plan with no name or owner', () => {
    expect(() => normaliseEvent({ owner: 'dad', start: '2026-11-24' })).toThrow(ValidationError);
    expect(() => normaliseEvent({ owner: 'mum', title_en: 'x', start: '2026-11-24' })).toThrow(ValidationError);
  });
  it('turns an AI answer into a draft', () => {
    const d = draftFromAi({
      action: 'create', owner: 'dad', title_en: 'Golf with Ravi', title_gu: 'રવિ સાથે ગોલ્ફ', all_day: false,
      start_date: '2026-11-28', start_time: '10:00', end_date: null, end_time: '14:00', repeat: 'none', reminder_minutes: null
    }, { speaker: 'dad', today: '2026-11-23' });
    expect(d.event).toMatchObject({ start: '2026-11-28T10:00', end: '2026-11-28T14:00', owner: 'dad', all_day: 0 });
  });
  it('treats a plan with no time as all day', () => {
    const d = draftFromAi({ action: 'create', title_en: 'Masi’s birthday', start_date: '2026-11-23' }, { speaker: 'hersh', today: '2026-11-23' });
    expect(d.event).toMatchObject({ all_day: 1, start: '2026-11-23', end: '2026-11-23', owner: 'hersh' });
  });
  it('the practice parser understands simple English', () => {
    const ai = mockParse('golf saturday 10am to 2pm', { speaker: 'dad', now: { date: '2026-11-23', time: '20:00' } });
    expect(ai).toMatchObject({ start_date: '2026-11-28', start_time: '10:00', end_time: '14:00' });
  });
});

describe('calendar feed', () => {
  it('builds a valid-looking feed', () => {
    const ics = buildIcs([
      { id: 'x', owner: 'dad', title_en: 'Dentist, check-up', title_gu: 'ડેન્ટિસ્ટ', all_day: 0, start: '2026-11-24T15:00', end: '2026-11-24T16:00', repeat: 'none', reminder_min: 60 },
      { id: 'y', owner: 'both', title_en: 'Masi staying', title_gu: '', all_day: 1, start: '2026-11-27', end: '2026-11-29', repeat: 'none', reminder_min: null }
    ], { names: { dad: 'Dad', hersh: 'Hersh' } });
    expect(ics).toContain('DTSTART;TZID=Europe/London:20261124T150000');
    expect(ics).toContain('SUMMARY:Dentist\\, check-up (Dad)');
    expect(ics).toContain('DTEND;VALUE=DATE:20261130');
    expect(ics).toContain('TRIGGER:-PT1H');
    expect(ics).toContain('BEGIN:VTIMEZONE');
  });
  it('keeps long Gujarati lines within the 75-byte limit without breaking letters', () => {
    const title = 'ડેન્ટિસ્ટ એપોઇન્ટમેન્ટ '.repeat(5).trim();
    const ics = buildIcs([{ id: 'z', owner: 'dad', title_en: '', title_gu: title, all_day: 1, start: '2026-11-24', end: '2026-11-24', repeat: 'none', reminder_min: null }],
      { names: { dad: 'Dad', hersh: 'Hersh' }, lang: 'gu' });
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n /g, '')).toContain(title);
  });
});

describe('Google mapping', () => {
  it('round-trips a timed plan', () => {
    const ev = { id: 'x', owner: 'dad', title_en: 'Dentist', title_gu: 'ડેન્ટિસ્ટ', all_day: 0, start: '2026-11-24T15:00', end: '2026-11-24T16:00', repeat: 'weekly', reminder_min: 30, location: '', notes: '' };
    const g = toGoogle(ev, { id: 'hersh', settings: '{"lang":"en"}' });
    expect(g.summary).toBe('Dentist (Dad)');
    expect(g.reminders.overrides).toEqual([]);
    const back = fromGoogle({ ...g, start: { dateTime: '2026-11-24T15:00:00Z' }, end: { dateTime: '2026-11-24T16:00:00Z' } });
    expect(back).toMatchObject({ title: 'Dentist', start: '2026-11-24T15:00', end: '2026-11-24T16:00', repeat: 'weekly' });
  });
  it('maps all-day plans with Google’s exclusive end date', () => {
    expect(fromGoogle({ summary: 'Trip', start: { date: '2026-11-27' }, end: { date: '2026-11-30' } }))
      .toMatchObject({ all_day: 1, start: '2026-11-27', end: '2026-11-29' });
  });
});
