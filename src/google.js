// Two-way sync with Google Calendar.
// Each person connects their Google account once. The app makes a calendar called
// "Punjani Planner" in it and keeps every family plan there, so it shows in their normal
// calendar app (Google Calendar on Android, the iPhone Calendar via the Google account).
// Plans they add or change in that calendar come back into the app.
import { addDays, londonNow } from '../public/js/shared/dates.js';
import { langOf } from './push.js';
import { logError } from './log.js';

const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const API = 'https://www.googleapis.com/calendar/v3';
const COLOURS = { dad: '7', hersh: '3', both: '2' }; // Google's Peacock, Grape and Sage

export const googleEnabled = (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.STATE_SECRET);

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Compare two secrets in constant time (hash first so length doesn't leak). */
async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

export async function makeState(env, userId) {
  const body = `${userId}.${Date.now() + 10 * 60 * 1000}`;
  return `${body}.${await hmac(env.STATE_SECRET, body)}`;
}

export async function readState(env, state) {
  const [userId, exp, sig] = String(state || '').split('.');
  if (!userId || !exp || !sig) return null;
  if (Number(exp) < Date.now()) return null;
  return (await sameSecret(await hmac(env.STATE_SECRET, `${userId}.${exp}`), sig)) ? userId : null;
}

export function authUrl(env, redirectUri, state) {
  const p = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code',
    scope: SCOPE, access_type: 'offline', prompt: 'consent', state
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(env, params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google token error: ${data.error || res.status}`);
  return data;
}

export async function finishConnect(env, userId, code, redirectUri) {
  const tokens = await tokenRequest(env, { code, grant_type: 'authorization_code', redirect_uri: redirectUri });
  if (!tokens.refresh_token) throw new Error('Google did not give a refresh token. Remove the app at myaccount.google.com/permissions and try again.');
  const cal = await gfetch(tokens.access_token, `${API}/calendars`, {
    method: 'POST', body: JSON.stringify({ summary: 'Punjani Planner', timeZone: 'Europe/London' })
  });
  await env.DB.prepare('UPDATE users SET google_refresh = ?, google_calendar_id = ?, google_sync_token = NULL WHERE id = ?')
    .bind(tokens.refresh_token, cal.id, userId).run();
}

async function gfetch(accessToken, url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', ...(init.headers || {}) }
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Google API ${res.status}: ${data.error?.message || ''}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Access tokens are cached per job (passed in), never in module-level state shared between requests.
async function accessTokenFor(env, user, cache) {
  const hit = cache.get(user.id);
  if (hit) return hit;
  const data = await tokenRequest(env, { refresh_token: user.google_refresh, grant_type: 'refresh_token' });
  cache.set(user.id, data.access_token);
  return data.access_token;
}

const NAME_SUFFIX = { dad: ' (Dad)', hersh: ' (Hersh)', both: ' (Both)' };
const GU_SUFFIX = { dad: ' (પપ્પા)', hersh: ' (હર્ષ)', both: ' (બંને)' };

function summaryFor(ev, user) {
  const lang = langOf(user);
  const title = lang === 'gu' ? (ev.title_gu || ev.title_en)
    : lang === 'both' && ev.title_gu && ev.title_en && ev.title_gu !== ev.title_en ? `${ev.title_gu} / ${ev.title_en}`
      : (ev.title_en || ev.title_gu);
  if (ev.owner === user.id) return title;
  return title + (lang === 'gu' ? GU_SUFFIX[ev.owner] : NAME_SUFFIX[ev.owner]);
}

export function toGoogle(ev, user) {
  const body = {
    summary: summaryFor(ev, user),
    location: ev.location || '',
    description: ev.notes || '',
    colorId: COLOURS[ev.owner],
    extendedProperties: { private: { ppId: ev.id, ppOwner: ev.owner } },
    reminders: { useDefault: false, overrides: [] }
  };
  if (ev.all_day) {
    body.start = { date: ev.start.slice(0, 10) };
    body.end = { date: addDays(ev.end.slice(0, 10), 1) };
  } else {
    body.start = { dateTime: `${ev.start}:00`, timeZone: 'Europe/London' };
    body.end = { dateTime: `${ev.end}:00`, timeZone: 'Europe/London' };
  }
  const freq = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' }[ev.repeat];
  body.recurrence = freq ? [`RRULE:FREQ=${freq}`] : [];
  // Only remind people about their own (or shared) plans.
  const mine = ev.owner === user.id || ev.owner === 'both';
  if (mine && Number.isInteger(ev.reminder_min)) body.reminders.overrides = [{ method: 'popup', minutes: ev.reminder_min }];
  return body;
}

/** Google event -> the fields we store (null if it can't be used). */
export function fromGoogle(item) {
  const strip = (s) => String(s || '').replace(/ \((Dad|Hersh|Both|પપ્પા|હર્ષ|બંને)\)$/, '').trim();
  const out = { title: strip(item.summary) || 'Plan', location: item.location || '', notes: item.description || '' };
  if (item.start?.date) {
    out.all_day = 1;
    out.start = item.start.date;
    out.end = addDays(item.end?.date || addDays(item.start.date, 1), -1);
    if (out.end < out.start) out.end = out.start;
  } else if (item.start?.dateTime) {
    out.all_day = 0;
    out.start = londonNow(Date.parse(item.start.dateTime)).local;
    out.end = londonNow(Date.parse(item.end?.dateTime || item.start.dateTime)).local;
  } else {
    return null;
  }
  const rule = (item.recurrence || []).find((r) => r.startsWith('RRULE:')) || '';
  const m = rule.match(/FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/);
  out.repeat = m ? m[1].toLowerCase() : 'none';
  const pop = item.reminders?.overrides?.find((o) => o.method === 'popup');
  out.reminder_min = pop ? pop.minutes : null;
  return out;
}

async function connectedUsers(env) {
  const { results } = await env.DB.prepare('SELECT * FROM users WHERE google_refresh IS NOT NULL AND google_calendar_id IS NOT NULL').all();
  return results;
}

/** Copy one plan (new, changed or deleted) into everyone's Google calendar. */
export async function pushEvent(env, ev, { skipUser = null, onlyUser = null, cache = new Map() } = {}) {
  if (!googleEnabled(env)) return;
  for (const user of await connectedUsers(env)) {
    if (user.id === skipUser) continue;
    if (onlyUser && user.id !== onlyUser) continue;
    try {
      const token = await accessTokenFor(env, user, cache);
      const calUrl = `${API}/calendars/${encodeURIComponent(user.google_calendar_id)}/events`;
      const map = await env.DB.prepare('SELECT google_id FROM google_map WHERE event_id = ? AND user_id = ?').bind(ev.id, user.id).first();
      if (ev.deleted) {
        if (map) {
          await gfetch(token, `${calUrl}/${map.google_id}`, { method: 'DELETE' }).catch((e) => { if (e.status !== 404 && e.status !== 410) throw e; });
          await env.DB.prepare('DELETE FROM google_map WHERE event_id = ? AND user_id = ?').bind(ev.id, user.id).run();
        }
        continue;
      }
      const body = JSON.stringify(toGoogle(ev, user));
      if (map) {
        try {
          await gfetch(token, `${calUrl}/${map.google_id}`, { method: 'PUT', body });
          continue;
        } catch (e) {
          if (e.status !== 404 && e.status !== 410) throw e;
        }
      }
      const created = await gfetch(token, calUrl, { method: 'POST', body });
      await env.DB.prepare('INSERT OR REPLACE INTO google_map (event_id, user_id, google_id) VALUES (?, ?, ?)')
        .bind(ev.id, user.id, created.id).run();
    } catch (err) {
      logError('google push failed', err, { user: user.id, event: ev.id });
    }
  }
}

/** Copy every current plan into one person's calendar (right after they connect). */
export async function pushAllTo(env, userId) {
  const { results } = await env.DB.prepare('SELECT * FROM events WHERE deleted = 0').all();
  const cache = new Map();
  for (const ev of results) await pushEvent(env, ev, { onlyUser: userId, cache });
}

/**
 * Pull changes people made in their Google "Punjani Planner" calendar.
 * `onChange(kind, ev, user)` is called for each plan that changed, so the caller can
 * update the other person's calendar and send a notification.
 */
export async function pullAll(env, onChange) {
  if (!googleEnabled(env)) return;
  const cache = new Map();
  for (const user of await connectedUsers(env)) {
    try {
      await pullUser(env, user, onChange, cache);
    } catch (err) {
      logError('google pull failed', err, { user: user.id });
    }
  }
}

async function pullUser(env, user, onChange, cache) {
  const token = await accessTokenFor(env, user, cache);
  const calUrl = `${API}/calendars/${encodeURIComponent(user.google_calendar_id)}/events`;
  let pageToken = null;
  let syncToken = user.google_sync_token;
  let nextSync = null;
  const items = [];
  do {
    const p = new URLSearchParams({ maxResults: '250', showDeleted: 'true', singleEvents: 'false' });
    if (pageToken) p.set('pageToken', pageToken);
    if (syncToken) p.set('syncToken', syncToken);
    else p.set('timeMin', new Date(Date.now() - 30 * 86400000).toISOString());
    let data;
    try {
      data = await gfetch(token, `${calUrl}?${p}`);
    } catch (e) {
      if (e.status === 410 && syncToken) { // sync token expired: start again
        syncToken = null; pageToken = null; items.length = 0;
        continue;
      }
      throw e;
    }
    items.push(...(data.items || []));
    pageToken = data.nextPageToken || null;
    nextSync = data.nextSyncToken || nextSync;
  } while (pageToken);

  const now = new Date().toISOString();
  for (const item of items) {
    const ppId = item.extendedProperties?.private?.ppId;
    if (ppId) {
      const ev = await env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(ppId).first();
      if (!ev) continue;
      if (item.status === 'cancelled') {
        if (!ev.deleted) {
          await env.DB.prepare('UPDATE events SET deleted = 1, updated_at = ? WHERE id = ?').bind(now, ev.id).run();
          await env.DB.prepare('DELETE FROM google_map WHERE event_id = ? AND user_id = ?').bind(ev.id, user.id).run();
          await onChange('delete', { ...ev, deleted: 1 }, user);
        }
        continue;
      }
      const g = fromGoogle(item);
      if (!g || ev.deleted) continue;
      const lang = langOf(user);
      const titleKey = lang === 'gu' ? 'title_gu' : 'title_en';
      const currentTitle = summaryFor(ev, user).replace(/ \((Dad|Hersh|Both|પપ્પા|હર્ષ|બંને)\)$/, '');
      const changed = g.title !== currentTitle || g.start !== ev.start || g.end !== ev.end || g.all_day !== ev.all_day
        || g.location !== (ev.location || '') || g.notes !== (ev.notes || '') || g.repeat !== ev.repeat;
      if (!changed) continue;
      const next = { ...ev, all_day: g.all_day, start: g.start, end: g.end, location: g.location, notes: g.notes, repeat: g.repeat, updated_at: now };
      if (g.title !== currentTitle && !g.title.includes(' / ')) next[titleKey] = g.title;
      await env.DB.prepare('UPDATE events SET title_en = ?, title_gu = ?, all_day = ?, start = ?, "end" = ?, location = ?, notes = ?, repeat = ?, updated_at = ? WHERE id = ?')
        .bind(next.title_en, next.title_gu, next.all_day, next.start, next.end, next.location, next.notes, next.repeat, now, ev.id).run();
      await onChange('update', next, user);
    } else if (item.status !== 'cancelled') {
      // A plan typed straight into Google Calendar: bring it into the app as that person's plan.
      const g = fromGoogle(item);
      if (!g) continue;
      const id = crypto.randomUUID();
      const ev = {
        id, owner: user.id, title_en: g.title, title_gu: g.title, all_day: g.all_day, start: g.start, end: g.end,
        repeat: g.repeat, reminder_min: g.reminder_min, location: g.location, notes: g.notes,
        created_by: user.id, created_at: now, updated_at: now, deleted: 0
      };
      await env.DB.prepare(`INSERT INTO events (id, owner, title_en, title_gu, all_day, start, "end", repeat, reminder_min, location, notes, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, ev.owner, ev.title_en, ev.title_gu, ev.all_day, ev.start, ev.end, ev.repeat, ev.reminder_min, ev.location, ev.notes, ev.created_by, now, now).run();
      await env.DB.prepare('INSERT OR REPLACE INTO google_map (event_id, user_id, google_id) VALUES (?, ?, ?)').bind(id, user.id, item.id).run();
      // Tag it so we recognise it next time, and give it the right colour.
      await gfetch(token, `${calUrl}/${item.id}`, { method: 'PATCH', body: JSON.stringify(toGoogle(ev, user)) }).catch(() => {});
      await onChange('create', ev, user);
    }
  }
  if (nextSync) await env.DB.prepare('UPDATE users SET google_sync_token = ? WHERE id = ?').bind(nextSync, user.id).run();
}
