// Punjani Planner server: API, calendar feed, Google sign-in and the 5-minute background job.
import { Hono } from 'hono';
import { addDays, londonNow } from '../public/js/shared/dates.js';
import { transcribe, understand } from './ai.js';
import { buildIcs } from './ics.js';
import { normaliseEvent, draftFromAi, ValidationError } from './validate.js';
import { changeMessage, sendToUser, langOf } from './push.js';
import * as google from './google.js';
import { sendReminders } from './reminders.js';
import { getUsers } from './db.js';
import { logError } from './log.js';
import { serveStatic } from './static.js';

const app = new Hono();
const SETTING_KEYS = ['lang', 'paper', 'ink', 'dad', 'hersh', 'size', 'autoRead'];
const MAX_AUDIO = 4 * 1024 * 1024;

const nowIso = () => new Date().toISOString();
const otherOf = (id) => (id === 'dad' ? 'hersh' : 'dad');


const names = (users) => ({ dad: users.dad?.name_en || 'Dad', hersh: users.hersh?.name_en || 'Hersh' });

const publicEvent = (ev) => ({
  id: ev.id, owner: ev.owner, title_en: ev.title_en, title_gu: ev.title_gu, all_day: !!ev.all_day,
  start: ev.start, end: ev.end, repeat: ev.repeat, reminder_min: ev.reminder_min,
  location: ev.location, notes: ev.notes, created_by: ev.created_by, updated_at: ev.updated_at
});

/** After any change: tell the other person, and update everyone's Google calendar. */
async function afterChange(env, kind, ev, actorId, { fromGoogleUser = null } = {}) {
  const users = await getUsers(env);
  const actor = users[actorId];
  const reader = users[otherOf(actorId)];
  const today = londonNow().date;
  const jobs = [google.pushEvent(env, ev, { skipUser: fromGoogleUser })];
  if (actor && reader) {
    const msg = changeMessage(kind, actor, ev, reader, today);
    jobs.push(sendToUser(env, reader.id, { ...msg, url: `/#/day/${ev.start.slice(0, 10)}` }));
  }
  await Promise.allSettled(jobs);
}

// ---------- sign-in: every API call carries the person's secret token ----------
app.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/config') return next();
  const header = c.req.header('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return c.json({ error: 'Open the app from your setup link first.' }, 401);
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE token = ?').bind(token).first();
  if (!user) return c.json({ error: 'This setup link is not valid any more.' }, 401);
  c.set('user', user);
  return next();
});

app.onError((err, c) => {
  if (err instanceof ValidationError) return c.json({ error: err.message }, 400);
  logError('unhandled error', err, { path: c.req.path, method: c.req.method });
  return c.json({ error: 'Something went wrong on the server. Try again in a moment.' }, 500);
});

app.get('/api/config', (c) => c.json({
  vapidPublicKey: c.env.VAPID_PUBLIC_KEY || '',
  googleEnabled: google.googleEnabled(c.env)
}));

app.get('/api/me', async (c) => {
  const me = c.get('user');
  const users = await getUsers(c.env);
  const origin = new URL(c.req.url).origin;
  let settings = {};
  try { settings = JSON.parse(me.settings || '{}'); } catch { settings = {}; }
  return c.json({
    me: {
      id: me.id, name_en: me.name_en, name_gu: me.name_gu, settings,
      google: !!me.google_refresh, feedUrl: `${origin}/cal/${me.feed_token}.ics`
    },
    // Each person's colour is the one they chose for themselves, shown the same on both phones.
    people: Object.fromEntries(Object.values(users).map((u) => {
      let colour = null;
      try { colour = JSON.parse(u.settings || '{}')[u.id] || null; } catch { colour = null; }
      return [u.id, { name_en: u.name_en, name_gu: u.name_gu, colour }];
    })),
    today: londonNow().date
  });
});

app.put('/api/settings', async (c) => {
  const me = c.get('user');
  const body = await c.req.json();
  let current = {};
  try { current = JSON.parse(me.settings || '{}'); } catch { current = {}; }
  for (const k of SETTING_KEYS) {
    if (body[k] === undefined) continue;
    if (k === 'lang' && !['gu', 'en', 'both'].includes(body[k])) continue;
    if (k === 'size' && ![0, 1, 2].includes(body[k])) continue;
    if (['dad', 'hersh'].includes(k) && k !== me.id) continue; // you can only choose your own colour
    if (['paper', 'ink', 'dad', 'hersh'].includes(k) && !/^#[0-9a-fA-F]{6}$/.test(body[k])) continue;
    if (k === 'autoRead' && typeof body[k] !== 'boolean') continue;
    current[k] = body[k];
  }
  await c.env.DB.prepare('UPDATE users SET settings = ? WHERE id = ?').bind(JSON.stringify(current), me.id).run();
  return c.json({ settings: current });
});

app.get('/api/events', async (c) => {
  const from = c.req.query('from') || londonNow().date;
  const to = c.req.query('to') || addDays(from, 42);
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM events WHERE deleted = 0 AND (repeat != 'none' OR (substr(start, 1, 10) <= ? AND substr("end", 1, 10) >= ?))`
  ).bind(to, from).all();
  return c.json({ events: results.map(publicEvent) });
});

app.get('/api/search', async (c) => {
  const q = (c.req.query('q') || '').trim().slice(0, 80);
  if (!q) return c.json({ events: [] });
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM events WHERE deleted = 0 AND (title_en LIKE ? OR title_gu LIKE ? OR location LIKE ? OR notes LIKE ?)
     ORDER BY start DESC LIMIT 50`
  ).bind(like, like, like, like).all();
  return c.json({ events: results.map(publicEvent) });
});

app.post('/api/events', async (c) => {
  const me = c.get('user');
  const ev = normaliseEvent(await c.req.json());
  const id = crypto.randomUUID();
  const now = nowIso();
  await c.env.DB.prepare(`INSERT INTO events (id, owner, title_en, title_gu, all_day, start, "end", repeat, reminder_min, location, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, ev.owner, ev.title_en, ev.title_gu, ev.all_day, ev.start, ev.end, ev.repeat, ev.reminder_min, ev.location, ev.notes, me.id, now, now).run();
  const saved = { id, ...ev, created_by: me.id, created_at: now, updated_at: now, deleted: 0 };
  c.executionCtx.waitUntil(afterChange(c.env, 'create', saved, me.id));
  return c.json({ event: publicEvent(saved) }, 201);
});

app.put('/api/events/:id', async (c) => {
  const me = c.get('user');
  const existing = await c.env.DB.prepare('SELECT * FROM events WHERE id = ? AND deleted = 0').bind(c.req.param('id')).first();
  if (!existing) return c.json({ error: 'That plan was not found. It may have been deleted.' }, 404);
  const ev = normaliseEvent(await c.req.json());
  const now = nowIso();
  await c.env.DB.prepare(`UPDATE events SET owner = ?, title_en = ?, title_gu = ?, all_day = ?, start = ?, "end" = ?, repeat = ?, reminder_min = ?, location = ?, notes = ?, updated_at = ? WHERE id = ?`)
    .bind(ev.owner, ev.title_en, ev.title_gu, ev.all_day, ev.start, ev.end, ev.repeat, ev.reminder_min, ev.location, ev.notes, now, existing.id).run();
  const saved = { ...existing, ...ev, updated_at: now };
  c.executionCtx.waitUntil(afterChange(c.env, 'update', saved, me.id));
  return c.json({ event: publicEvent(saved) });
});

app.delete('/api/events/:id', async (c) => {
  const me = c.get('user');
  const existing = await c.env.DB.prepare('SELECT * FROM events WHERE id = ? AND deleted = 0').bind(c.req.param('id')).first();
  if (!existing) return c.json({ ok: true });
  const now = nowIso();
  await c.env.DB.prepare('UPDATE events SET deleted = 1, updated_at = ? WHERE id = ?').bind(now, existing.id).run();
  c.executionCtx.waitUntil(afterChange(c.env, 'delete', { ...existing, deleted: 1 }, me.id));
  return c.json({ ok: true });
});

/** Undo a delete (the app offers this for a few seconds after deleting). */
app.post('/api/events/:id/restore', async (c) => {
  const me = c.get('user');
  const existing = await c.env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(c.req.param('id')).first();
  if (!existing) return c.json({ error: 'That plan was not found.' }, 404);
  const now = nowIso();
  await c.env.DB.prepare('UPDATE events SET deleted = 0, updated_at = ? WHERE id = ?').bind(now, existing.id).run();
  const saved = { ...existing, deleted: 0, updated_at: now };
  c.executionCtx.waitUntil(afterChange(c.env, 'create', saved, me.id));
  return c.json({ event: publicEvent(saved) });
});

// ---------- understanding speech ----------
async function draftFor(c, text) {
  const me = c.get('user');
  const users = await getUsers(c.env);
  const now = londonNow();
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM events WHERE deleted = 0 AND (repeat != 'none' OR substr("end", 1, 10) >= ?) ORDER BY start LIMIT 60`
  ).bind(addDays(now.date, -1)).all();
  const upcoming = results.filter((e) => e.repeat !== 'none' || e.start.slice(0, 10) <= addDays(now.date, 90));
  const ai = await understand(c.env, { text, speaker: me.id, now, upcoming, names: names(users) });
  const draft = draftFromAi(ai, { speaker: me.id, today: now.date });
  if (draft.action === 'update' || draft.action === 'delete') {
    const before = results.find((e) => e.id === draft.target_id);
    if (!before) {
      return { action: 'unclear', question_en: 'Which plan do you mean? Try saying its name and day.', question_gu: 'કયો પ્લાન? તેનું નામ અને દિવસ બોલો.' };
    }
    draft.before = publicEvent(before);
    if (draft.action === 'update' && draft.event) draft.event.reminder_min ??= before.reminder_min;
  }
  return draft;
}

/** Keep the free AI allowance safe from runaway retries: a few requests a minute per person. */
async function withinLimit(c) {
  if (!c.env.AI_LIMIT) return true;
  const { success } = await c.env.AI_LIMIT.limit({ key: c.get('user').id });
  return success;
}
const SLOW_DOWN = { error: 'That’s a lot of plans at once. Wait a minute and try again.' };

app.post('/api/understand', async (c) => {
  if (!(await withinLimit(c))) return c.json(SLOW_DOWN, 429);
  const { text } = await c.req.json();
  const clean = String(text || '').trim().slice(0, 1000);
  if (!clean) return c.json({ error: 'Say or type what the plan is.' }, 400);
  try {
    return c.json({ text: clean, draft: await draftFor(c, clean) });
  } catch (err) {
    logError('understand failed', err, { user: c.get('user').id });
    return c.json({ error: 'I couldn’t work that out. Try again, or type it.', text: clean }, 502);
  }
});

app.post('/api/voice', async (c) => {
  if (Number(c.req.header('content-length') || 0) > MAX_AUDIO) return c.json({ error: 'That recording is too long. Keep it under a minute.' }, 413);
  if (!(await withinLimit(c))) return c.json(SLOW_DOWN, 429);
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (!buf.length) return c.json({ error: 'No sound was recorded. Hold the button while you talk.' }, 400);
  if (buf.length > MAX_AUDIO) return c.json({ error: 'That recording is too long. Keep it under a minute.' }, 413);
  let text;
  try {
    text = await transcribe(c.env, buf);
  } catch (err) {
    logError('transcribe failed', err, { user: c.get('user').id });
    return c.json({ error: 'I couldn’t hear that clearly. Try again, or type it.' }, 502);
  }
  if (!text) return c.json({ error: 'I didn’t catch any words. Try again a little closer to the phone.' }, 422);
  try {
    return c.json({ text, draft: await draftFor(c, text) });
  } catch (err) {
    logError('understand failed', err, { user: c.get('user').id });
    return c.json({ error: 'I heard you but couldn’t work out the plan. Try again, or type it.', text }, 502);
  }
});

// ---------- notifications ----------
app.post('/api/push/subscribe', async (c) => {
  const me = c.get('user');
  const sub = await c.req.json();
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return c.json({ error: 'Bad subscription' }, 400);
  await c.env.DB.prepare('INSERT OR REPLACE INTO push_subs (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(sub.endpoint, me.id, sub.keys.p256dh, sub.keys.auth, nowIso()).run();
  return c.json({ ok: true });
});

app.post('/api/push/test', async (c) => {
  const me = c.get('user');
  const lang = langOf(me);
  const msg = lang === 'en' ? { title: 'Punjani Planner', body: 'Notifications are working.' }
    : lang === 'gu' ? { title: 'પંજાણી પ્લાનર', body: 'સૂચનાઓ ચાલુ છે.' }
      : { title: 'પંજાણી પ્લાનર', body: 'સૂચનાઓ ચાલુ છે. Notifications are working.' };
  const sent = await sendToUser(c.env, me.id, msg);
  return c.json({ sent });
});

// ---------- UK bank holidays (official gov.uk list, cached for a day) ----------
app.get('/api/holidays', async (c) => {
  const cache = caches.default;
  const key = new Request('https://cache.punjani-planner/holidays-ew');
  let res = await cache.match(key);
  if (!res) {
    try {
      const r = await fetch('https://www.gov.uk/bank-holidays.json', { headers: { 'user-agent': 'punjani-planner' } });
      const data = await r.json();
      const list = (data['england-and-wales']?.events || []).map((e) => ({ date: e.date, title_en: e.title }));
      res = new Response(JSON.stringify({ holidays: list }), {
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=86400' }
      });
      c.executionCtx.waitUntil(cache.put(key, res.clone()));
    } catch {
      return c.json({ holidays: [] });
    }
  }
  return new Response(res.body, res);
});

// ---------- app manifest (keeps the person's setup key in the Home Screen app on iPhones) ----------
app.get('/manifest.webmanifest', (c) => {
  const k = c.req.query('k') || '';
  const startUrl = /^[A-Za-z0-9_-]{16,80}$/.test(k) ? `/?k=${k}#/` : '/#/';
  return c.json({
    name: 'Punjani Planner', short_name: 'Planner', description: 'Dad and Hersh’s plans in one place.',
    start_url: startUrl, scope: '/', display: 'standalone', orientation: 'portrait',
    background_color: '#F4F5F2', theme_color: '#F4F5F2', lang: 'gu',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ]
  }, 200, { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache' });
});

// ---------- calendar feed (subscribe link) ----------
app.get('/cal/:file', async (c) => {
  const token = c.req.param('file').replace(/\.ics$/, '');
  const reader = await c.env.DB.prepare('SELECT * FROM users WHERE feed_token = ?').bind(token).first();
  if (!reader) return c.text('Not found', 404);
  const users = await getUsers(c.env);
  const { results } = await c.env.DB.prepare('SELECT * FROM events WHERE deleted = 0').all();
  const body = buildIcs(results, { names: names(users), lang: langOf(reader), host: new URL(c.req.url).hostname });
  return new Response(body, { headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-cache' } });
});

// ---------- Google Calendar connect ----------
app.get('/google/connect', async (c) => {
  if (!google.googleEnabled(c.env)) return c.text('Google sync is not set up yet. See SETUP.md.', 400);
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE token = ?').bind(c.req.query('t') || '').first();
  if (!user) return c.text('Open this from the app.', 401);
  const redirect = `${new URL(c.req.url).origin}/google/callback`;
  return c.redirect(google.authUrl(c.env, redirect, await google.makeState(c.env, user.id)));
});

app.get('/google/callback', async (c) => {
  const userId = await google.readState(c.env, c.req.query('state'));
  if (!userId || !c.req.query('code')) return c.redirect('/#/settings?google=failed');
  try {
    await google.finishConnect(c.env, userId, c.req.query('code'), `${new URL(c.req.url).origin}/google/callback`);
    c.executionCtx.waitUntil(google.pushAllTo(c.env, userId));
    return c.redirect('/#/settings?google=ok');
  } catch (err) {
    logError('google connect failed', err, { user: userId });
    return c.redirect('/#/settings?google=failed');
  }
});

app.post('/api/google/disconnect', async (c) => {
  const me = c.get('user');
  await c.env.DB.prepare('UPDATE users SET google_refresh = NULL, google_calendar_id = NULL, google_sync_token = NULL WHERE id = ?').bind(me.id).run();
  await c.env.DB.prepare('DELETE FROM google_map WHERE user_id = ?').bind(me.id).run();
  return c.json({ ok: true });
});

// ---------- the phone app's own files ----------
app.get('*', (c) => serveStatic(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(Promise.allSettled([
      sendReminders(env),
      google.pullAll(env, (kind, ev, user) => afterChange(env, kind, ev, user.id, { fromGoogleUser: user.id }))
    ]));
  }
};
