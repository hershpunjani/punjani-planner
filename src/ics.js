// Calendar feed (.ics) so plans show up in any phone calendar by "subscribing".
// Built with ical-generator (github.com/sebbo2002/ical-generator), which handles the
// quirks of Apple, Google and Outlook calendars, plus a proper UK time zone block.
import ical, { ICalAlarmType, ICalCalendarMethod, ICalEventRepeatingFreq } from 'ical-generator';
import { addDays, londonToUtcMs } from '../public/js/shared/dates.js';

const FREQ = {
  daily: ICalEventRepeatingFreq.DAILY,
  weekly: ICalEventRepeatingFreq.WEEKLY,
  monthly: ICalEventRepeatingFreq.MONTHLY,
  yearly: ICalEventRepeatingFreq.YEARLY
};
const SEQUENCE_EPOCH = Date.UTC(2026, 0, 1);

// UK time zone rules (GMT in winter, BST in summer). Written out here because the usual
// time-zone add-on reads files from disk, which Cloudflare Workers can't do.
const LONDON_VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/London', 'X-LIC-LOCATION:Europe/London',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0100', 'TZNAME:BST',
  'DTSTART:19700329T010000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0000', 'TZNAME:GMT',
  'DTSTART:19701025T020000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE'
].join('\r\n');
const timezoneGenerator = (tz) => (tz === 'Europe/London' ? LONDON_VTIMEZONE : null);

export function ownerLabel(owner, names) {
  return owner === 'both' ? 'Both' : names[owner] || owner;
}

export function titleFor(ev, lang) {
  if (lang === 'gu') return ev.title_gu || ev.title_en;
  if (lang === 'both' && ev.title_gu && ev.title_en && ev.title_gu !== ev.title_en) return `${ev.title_gu} / ${ev.title_en}`;
  return ev.title_en || ev.title_gu;
}

/** Build a whole feed. `lang` picks which title to show: 'en', 'gu' or 'both'. */
export function buildIcs(events, { names, lang = 'en', calName = 'Punjani Planner', host = 'punjani-planner' }) {
  const cal = ical({
    name: calName,
    prodId: { company: 'Punjani family', product: 'Punjani Planner', language: 'EN' },
    method: ICalCalendarMethod.PUBLISH,
    timezone: { name: 'Europe/London', generator: timezoneGenerator },
    ttl: 15 * 60
  });
  for (const ev of events) {
    const title = titleFor(ev, lang);
    const updated = ev.updated_at ? Date.parse(ev.updated_at) : Date.now();
    const data = {
      id: `${ev.id}@${host}`,
      summary: `${title} (${ownerLabel(ev.owner, names)})`,
      location: ev.location || undefined,
      description: ev.notes || undefined,
      stamp: new Date(updated),
      lastModified: new Date(updated),
      // A higher number tells calendar apps the plan changed, so they refresh it.
      sequence: Math.max(0, Math.floor((updated - SEQUENCE_EPOCH) / 1000))
    };
    if (ev.all_day) {
      Object.assign(data, { allDay: true, start: ev.start.slice(0, 10), end: addDays(ev.end.slice(0, 10), 1) });
    } else {
      Object.assign(data, {
        timezone: 'Europe/London',
        start: new Date(londonToUtcMs(ev.start)),
        end: new Date(londonToUtcMs(ev.end))
      });
    }
    if (FREQ[ev.repeat]) data.repeating = { freq: FREQ[ev.repeat] };
    if (Number.isInteger(ev.reminder_min)) {
      data.alarms = [{ type: ICalAlarmType.display, trigger: ev.reminder_min * 60, description: title }];
    }
    cal.createEvent(data);
  }
  return cal.toString();
}
