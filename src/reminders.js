// Sends plan reminders to phones (for people who haven't connected Google Calendar).
import { addDays, londonNow, londonToUtcMs } from '../public/js/shared/dates.js';
import { expandAll } from '../public/js/shared/recur.js';
import { reminderMessage, sendToUser } from './push.js';
import { getUsers } from './db.js';

export async function sendReminders(env, nowMs = Date.now()) {
  const users = await getUsers(env);
  const today = londonNow(nowMs).date;
  const { results } = await env.DB.prepare('SELECT * FROM events WHERE deleted = 0 AND reminder_min IS NOT NULL').all();
  const occs = expandAll(results.map((e) => ({ ...e, all_day: !!e.all_day })), addDays(today, -1), addDays(today, 8));
  let count = 0;
  for (const occ of occs) {
    // All-day plans count from 9am that day.
    const startLocal = occ.all_day ? `${occ.occStart.slice(0, 10)}T09:00` : occ.occStart;
    const at = londonToUtcMs(startLocal) - occ.reminder_min * 60000;
    if (at > nowMs || at <= nowMs - 6 * 60000) continue;
    const people = occ.owner === 'both' ? ['dad', 'hersh'] : [occ.owner];
    for (const pid of people) {
      const person = users[pid];
      if (!person || person.google_refresh) continue; // Google Calendar reminds people who have connected it
      const fresh = await env.DB.prepare('INSERT OR IGNORE INTO sent_reminders (event_id, occurrence, user_id) VALUES (?, ?, ?)')
        .bind(occ.id, occ.occKey, pid).run();
      if (!fresh.meta.changes) continue;
      await sendToUser(env, pid, { ...reminderMessage(occ, person, today), url: `/#/day/${occ.occStart.slice(0, 10)}` });
      count++;
    }
  }
  return count;
}

