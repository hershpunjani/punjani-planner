// Phone notifications (Web Push), sent straight from the Worker with PushForge.
import { buildPushHTTPRequest } from '@pushforge/builder';
import { titleIn, whenText } from '../public/js/shared/format.js';
import { logError } from './log.js';

export function langOf(user) {
  try {
    const s = JSON.parse(user.settings || '{}');
    if (s.lang) return s.lang;
  } catch { /* fall through */ }
  return user.id === 'dad' ? 'both' : 'en';
}

const VERBS = {
  create: { en: 'added a plan', gu: 'એ પ્લાન ઉમેર્યો' },
  update: { en: 'changed a plan', gu: 'એ પ્લાન બદલ્યો' },
  delete: { en: 'cancelled a plan', gu: 'એ પ્લાન રદ કર્યો' }
};

/** Words for "Dad added a plan: Dentist appointment, Tue 24 Nov, 3–4pm" in the reader's language. */
export function changeMessage(kind, actor, ev, reader, today) {
  const lang = langOf(reader);
  const en = {
    title: `${actor.name_en} ${VERBS[kind].en}`,
    body: `${titleIn(ev, 'en')}, ${whenText(ev, 'en', { withDate: true, today })}`
  };
  const gu = {
    title: `${actor.name_gu}${VERBS[kind].gu}`,
    body: `${titleIn(ev, 'gu')}, ${whenText(ev, 'gu', { withDate: true, today })}`
  };
  if (lang === 'en') return en;
  if (lang === 'gu') return gu;
  return { title: `${gu.title} / ${en.title}`, body: `${gu.body}\n${en.body}` };
}

export function reminderMessage(ev, reader, today) {
  const lang = langOf(reader);
  const en = { title: `Reminder: ${titleIn(ev, 'en')}`, body: whenText(ev, 'en', { withDate: true, today }) };
  const gu = { title: `યાદ રાખો: ${titleIn(ev, 'gu')}`, body: whenText(ev, 'gu', { withDate: true, today }) };
  if (lang === 'en') return en;
  if (lang === 'gu') return gu;
  return { title: `${gu.title} / ${en.title}`, body: `${gu.body}\n${en.body}` };
}

/** Send one message to every phone a person has turned notifications on for. */
export async function sendToUser(env, userId, message) {
  if (!env.VAPID_PRIVATE_JWK) return 0;
  const privateJWK = typeof env.VAPID_PRIVATE_JWK === 'string' ? JSON.parse(env.VAPID_PRIVATE_JWK) : env.VAPID_PRIVATE_JWK;
  const { results } = await env.DB.prepare('SELECT * FROM push_subs WHERE user_id = ?').bind(userId).all();
  let sent = 0;
  for (const sub of results) {
    try {
      const req = await buildPushHTTPRequest({
        privateJWK,
        subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        message: {
          payload: { title: message.title, body: message.body, url: message.url || '/', icon: '/icons/icon-192.png' },
          adminContact: env.PUSH_CONTACT || 'mailto:punjani-planner@example.com',
          options: { ttl: 60 * 60 * 24, urgency: 'high' }
        }
      });
      const res = await fetch(req.endpoint, { method: 'POST', headers: req.headers, body: req.body });
      if (res.status === 404 || res.status === 410) {
        // That phone unsubscribed or reinstalled the app: forget it.
        await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(sub.endpoint).run();
      } else if (res.ok) {
        sent++;
      }
    } catch (err) {
      logError('push failed', err, { user: userId });
    }
  }
  return sent;
}
