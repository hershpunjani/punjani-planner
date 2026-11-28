// Punjani Planner phone app. Plain JavaScript, no build step, so it stays light on older phones.
import { addDays, londonNow, minutesOf, pad, parseYmd, weekday } from './shared/dates.js';
import { expandAll } from './shared/recur.js';
import {
  EN_DAYS, EN_DAYS_SHORT, EN_MONTHS, GU_DAYS, GU_DAYS_SHORT, GU_DAYS_LETTER, GU_MONTHS,
  enDate, guDate, whenText, enTime, guTime
} from './shared/format.js';
import { icons } from './icons.js';
import { canRecord, startRecording, stopRecording, cancelRecording, speak, hasGujaratiVoice, micLevel } from './voice.js';

const $app = document.getElementById('app');
const $overlay = document.getElementById('overlay');
const $toast = document.getElementById('toast');

const DEFAULTS = { paper: '#F4F5F2', ink: '#20242A', dad: '#0F7A73', hersh: '#6B2D5C', size: 1 };
const S = {
  token: null, me: null, people: {}, settings: {}, config: {},
  events: new Map(), loaded: new Set(), holidays: new Map(),
  draft: null, form: null, picked: {}, installEvent: null, search: ''
};

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mode = () => S.settings.lang || (S.me && S.me.id === 'dad' ? 'both' : 'en');
const today = () => londonNow().date;
const otherId = () => (S.me.id === 'dad' ? 'hersh' : 'dad');

/** Words in the person's language. In "both" mode: Gujarati on top, English underneath. */
function L(gu, en) {
  const m = mode();
  if (m === 'gu' || (m === 'both' && (!en || en === gu))) return esc(gu || en);
  if (m === 'en') return esc(en || gu);
  return `<span class="pair"><span lang="gu">${esc(gu)}</span><span class="sub" lang="en">${esc(en)}</span></span>`;
}
/** Plain text (for buttons' labels, alerts and toasts). */
function T(gu, en) {
  const m = mode();
  if (m === 'gu') return gu;
  if (m === 'en') return en;
  return gu === en ? gu : `${gu} / ${en}`;
}

const personName = (id) => {
  if (id === 'both') return T('બંને', 'Both');
  const p = S.people[id] || {};
  return T(p.name_gu || id, p.name_en || id);
};
const letterFor = (owner) => {
  if (owner === 'both') return '';
  const m = mode();
  const p = S.people[owner] || {};
  return (m === 'en' ? (p.name_en || owner) : (p.name_gu || p.name_en || owner)).slice(0, 1);
};
const marker = (owner, cls = '') =>
  `<span class="marker ${cls} bg-${owner}" role="img" aria-label="${esc(personName(owner))}">${esc(letterFor(owner))}</span>`;

const titleHtml = (ev) => L(ev.title_gu || ev.title_en, ev.title_en || ev.title_gu);
const titleText = (ev) => T(ev.title_gu || ev.title_en, ev.title_en || ev.title_gu);
const whenHtml = (occ, opts = {}) => L(whenText(occ, 'gu', opts), whenText(occ, 'en', opts));

function dateWords(ymd, { long = true, year = false } = {}) {
  return { gu: guDate(ymd, { long, year }), en: enDate(ymd, { long, year }) };
}

function toast(message, action) {
  const id = Math.random().toString(36).slice(2);
  $toast.innerHTML = `<div class="t" data-id="${id}"><span>${esc(message)}</span>${action ? `<button type="button" id="toast-act">${esc(action.label)}</button>` : ''}</div>`;
  if (action) document.getElementById('toast-act').onclick = () => { $toast.innerHTML = ''; action.run(); };
  setTimeout(() => { const el = $toast.querySelector(`[data-id="${id}"]`); if (el) $toast.innerHTML = ''; }, action ? 7000 : 3500);
}

async function api(path, { method = 'GET', body, raw } = {}) {
  const headers = { authorization: `Bearer ${S.token}` };
  let payload;
  if (raw) { payload = raw; headers['content-type'] = raw.type || 'application/octet-stream'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload });
  } catch {
    S.offline = true;
    throw new Error(T('ઇન્ટરનેટ નથી. થોડી વાર પછી ફરી પ્રયત્ન કરો.', 'No internet connection. Try again in a moment.'));
  }
  S.offline = false;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Error ${res.status}`);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------- theme
function applyTheme() {
  const s = { ...DEFAULTS, ...S.settings };
  const root = document.documentElement;
  const dark = isDark(s.paper);
  root.style.setProperty('--paper', s.paper);
  root.style.setProperty('--ink', s.ink);
  root.style.setProperty('--dad', personColour('dad'));
  root.style.setProperty('--hersh', personColour('hersh'));
  root.style.setProperty('--card', dark ? '#2A2F34' : '#FFFFFF');
  root.style.setProperty('--line', dark ? '#3A4046' : '#DFE2DC');
  root.style.setProperty('--soft', dark ? '#33393F' : '#ECEEE9');
  root.style.setProperty('--scale', [0.9, 1, 1.2][s.size] || 1);
  root.style.setProperty('--me', S.me ? `var(--${S.me.id})` : 'var(--dad)');
  root.dataset.dark = dark ? '1' : '0';
  root.lang = mode() === 'en' ? 'en' : 'gu';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = s.paper;
}
/** The colour a person chose for themselves (the same on both phones). */
function personColour(id) {
  return (S.people[id] && S.people[id].colour) || DEFAULTS[id];
}

function isDark(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255; const g = (n >> 8) & 255; const b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) < 110;
}

// ---------------------------------------------------------------- data
function monthKey(ymd) { return ymd.slice(0, 7); }

async function ensureRange(from, to) {
  const months = [];
  let d = `${from.slice(0, 7)}-01`;
  while (d <= to) {
    if (!S.loaded.has(monthKey(d))) months.push(monthKey(d));
    const p = parseYmd(d);
    p.setUTCMonth(p.getUTCMonth() + 1);
    d = `${p.getUTCFullYear()}-${pad(p.getUTCMonth() + 1)}-01`;
  }
  if (!months.length) return false;
  const first = `${months[0]}-01`;
  const lastMonth = parseYmd(`${months[months.length - 1]}-01`);
  lastMonth.setUTCMonth(lastMonth.getUTCMonth() + 1);
  lastMonth.setUTCDate(0);
  const last = `${lastMonth.getUTCFullYear()}-${pad(lastMonth.getUTCMonth() + 1)}-${pad(lastMonth.getUTCDate())}`;
  const { events } = await api(`/api/events?from=${first}&to=${last}`);
  for (const ev of events) S.events.set(ev.id, ev);
  months.forEach((m) => S.loaded.add(m));
  saveCache();
  return true;
}

async function refreshAll() {
  S.loaded.clear();
  const t = today();
  const fresh = new Map();
  const { events } = await api(`/api/events?from=${addDays(t, -45)}&to=${addDays(t, 120)}`);
  for (const ev of events) fresh.set(ev.id, ev);
  S.events = fresh;
  let d = `${addDays(t, -45).slice(0, 7)}-01`;
  while (d <= addDays(t, 120)) {
    S.loaded.add(monthKey(d));
    const p = parseYmd(d); p.setUTCMonth(p.getUTCMonth() + 1);
    d = `${p.getUTCFullYear()}-${pad(p.getUTCMonth() + 1)}-01`;
  }
  // The first and last months may only be partly covered: fetch them fully when needed.
  S.loaded.delete(monthKey(addDays(t, -45)));
  S.loaded.delete(monthKey(addDays(t, 120)));
  saveCache();
}

function saveCache() {
  try { localStorage.setItem('pp_events', JSON.stringify([...S.events.values()])); } catch { /* storage full or blocked */ }
}
function loadCache() {
  try {
    const list = JSON.parse(localStorage.getItem('pp_events') || '[]');
    for (const ev of list) S.events.set(ev.id, ev);
  } catch { /* ignore */ }
}

const occurrences = (from, to) => expandAll([...S.events.values()], from, to);

async function loadHolidays() {
  try {
    const { holidays } = await api('/api/holidays');
    S.holidays = new Map(holidays.map((h) => [h.date, h.title_en]));
  } catch { /* not important */ }
}

// ---------------------------------------------------------------- pieces
function talkButton(small = false) {
  return `<button type="button" class="talk ${small ? 'small' : ''}" data-talk aria-label="${esc(T('બોલવા માટે દબાવી રાખો', 'Hold to talk'))}">
    <span class="mic">${icons.mic(small ? 22 : 32)}</span>
    <span class="label">${L('બોલવા માટે દબાવી રાખો', 'Hold to talk')}</span>
  </button>`;
}

function navbar(current, dateForLinks) {
  const t = dateForLinks || today();
  const item = (key, href, gu, en) => key === current
    ? `<span aria-current="page">${L(gu, en)}</span>`
    : `<a href="${href}">${L(gu, en)}</a>`;
  return `<div class="navbar">
    <a class="icon-btn sm" href="#/" aria-label="${esc(T('ઘર', 'Home'))}">${icons.back(20)}</a>
    <nav class="seg" aria-label="${esc(T('જુઓ', 'View'))}">
      ${item('day', `#/day/${t}`, 'દિવસ', 'Day')}
      ${item('week', `#/week/${mondayOf(t)}`, 'અઠવાડિયું', 'Week')}
      ${item('month', `#/month/${t.slice(0, 7)}`, 'મહિનો', 'Month')}
      ${item('list', '#/list', 'યાદી', 'List')}
    </nav>
    <a class="icon-btn sm" href="#/search" aria-label="${esc(T('શોધો', 'Search'))}">${icons.search(20)}</a>
  </div>`;
}

const mondayOf = (ymd) => addDays(ymd, -((weekday(ymd) + 6) % 7));

/** Left column of a plan row: "સવારે / 11 / થી 12" in Gujarati, "11am / to 12pm" in English. */
function timeColumn(occ, day) {
  if (occ.all_day) return `<span class="when">${L('આખો દિવસ', 'All day')}</span>`;
  const startsEarlier = occ.occStart.slice(0, 10) < day;
  const s = startsEarlier ? '00:00' : occ.occStart.slice(11, 16);
  const e = occ.occEnd.slice(0, 10) > day ? '23:59' : occ.occEnd.slice(11, 16);
  if (mode() === 'en') {
    return `<span class="when"><span class="num time">${esc(startsEarlier ? '…' : enTime(s))}</span><span class="dayname">to ${esc(enTime(e))}</span></span>`;
  }
  const [period, clock] = guTime(s).split(' ');
  const [endPeriod, endClock] = guTime(e).split(' ');
  return `<span class="when"><span class="dayname">${esc(period)}</span><span class="num time">${esc(startsEarlier ? '…' : clock)}</span><span class="dayname">થી ${esc(endPeriod === period ? endClock : `${endPeriod} ${endClock}`)}</span></span>`;
}

function dateColumn(ymd) {
  const wd = weekday(ymd);
  const m = mode();
  return `<span class="when center"><span class="dayname">${esc(m === 'en' ? EN_DAYS_SHORT[wd] : GU_DAYS_SHORT[wd])}</span><span class="num">${parseYmd(ymd).getUTCDate()}</span></span>`;
}

function planRow(occ, { day, showDate = false } = {}) {
  const detail = showDate ? whenText(occ, mode() === 'en' ? 'en' : 'gu') : '';
  const sub = mode() === 'both' && showDate ? `${occ.title_en && occ.title_en !== occ.title_gu ? `${occ.title_en}, ` : ''}${whenText(occ, 'en')}` : '';
  let what;
  if (showDate && mode() === 'both') {
    what = `<span class="pair"><span>${esc(occ.title_gu || occ.title_en)}</span><span class="sub">${esc(sub)}</span></span>`;
  } else if (showDate) {
    what = `<span>${esc(titleText(occ))}</span><span class="detail" style="display:block">${esc(detail)}</span>`;
  } else if (mode() === 'both' && !occ.all_day) {
    const en = occ.title_en && occ.title_en !== occ.title_gu ? `${occ.title_en}, ` : '';
    what = `<span class="pair"><span lang="gu">${esc(occ.title_gu || occ.title_en)}</span><span class="sub" lang="en">${esc(en + whenText(occ, 'en'))}</span></span>`;
  } else {
    what = titleHtml(occ);
  }
  return `<a class="row" href="#/edit/${occ.id}">
    ${showDate ? dateColumn(occ.occStart.slice(0, 10) < (day || '') ? day : occ.occStart.slice(0, 10)) : timeColumn(occ, day)}
    <span class="what">${what}</span>
    ${marker(occ.owner)}
  </a>`;
}

function dots(list) {
  const owners = [...new Set(list.map((o) => o.owner))].slice(0, 3);
  return owners.map((o) => `<i class="bg-${o}"></i>`).join('');
}

// ---------------------------------------------------------------- screens
function screenWelcome() {
  return `<div class="welcome">
    <div class="num">23</div>
    <h1 class="display" style="font-size:2rem;margin:1rem 0 0.5rem">પંજાણી પ્લાનર<br><span class="muted" style="font-size:1.2rem">Punjani Planner</span></h1>
    <p style="font-size:1.15rem">તમારી ખાસ લિંક અહીં પેસ્ટ કરો.<br>Paste your personal setup link here. You only need to do this once on each phone.</p>
    <form id="join-form" class="stack" style="margin-top:1.25rem">
      <label for="join-link" class="muted">Setup link / લિંક</label>
      <input id="join-link" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://punjani-planner…/#join=…"
        style="min-height:3.5rem;border:2px solid var(--line);border-radius:14px;background:var(--card);padding:0 0.9rem;font-size:1rem">
      <button class="btn btn-big btn-primary btn-block" type="submit">Start / શરૂ કરો</button>
      <p class="error" id="join-error" role="alert"></p>
    </form>
  </div>`;
}

/** Accepts a whole setup link, or just the secret part of it. */
function tokenFromText(text) {
  const t = String(text || '').trim();
  const m = t.match(/(?:#join=|[?&]k=)([A-Za-z0-9_-]{16,80})/) || t.match(/^([A-Za-z0-9_-]{16,80})$/);
  return m ? m[1] : null;
}

document.addEventListener('submit', (e) => {
  if (e.target.id !== 'join-form') return;
  e.preventDefault();
  const token = tokenFromText(document.getElementById('join-link').value);
  if (!token) { document.getElementById('join-error').textContent = 'That doesn’t look like a setup link. / આ લિંક બરાબર નથી.'; return; }
  try { localStorage.setItem('pp_token', token); } catch { /* ignore */ }
  location.replace(`/?k=${token}#/`);
});

function screenHome() {
  const t = today();
  const wd = weekday(t);
  const d = parseYmd(t);
  const m = mode();
  const occToday = occurrences(t, t);
  const occNext = occurrences(addDays(t, 1), addDays(t, 21)).slice(0, 8);
  const sub = m === 'both' ? `${EN_DAYS[wd]} ${d.getUTCDate()} ${EN_MONTHS[d.getUTCMonth()]}`
    : m === 'gu' ? `${GU_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : `${EN_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const holiday = S.holidays.get(t);

  const recent = [...S.events.values()]
    .filter((e) => e.created_by === otherId() && Date.now() - Date.parse(e.updated_at) < 48 * 3600 * 1000)
    .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))[0];

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const showInstall = S.installEvent && !standalone;
  const showNotify = 'Notification' in window && 'serviceWorker' in navigator && Notification.permission === 'default' && S.config.vapidPublicKey;

  const week = S.me.id === 'hersh' ? `<div class="month-grid" style="margin-top:1.25rem">${Array.from({ length: 7 }, (_, i) => {
    const day = addDays(t, i);
    const list = occurrences(day, day);
    return `<a class="cell ${i === 0 ? 'today' : ''}" href="#/day/${day}" style="text-decoration:none">
      <span class="muted" style="font-size:0.8rem">${esc(m === 'en' ? EN_DAYS_SHORT[weekday(day)] : GU_DAYS_SHORT[weekday(day)])}</span>
      <span class="n">${parseYmd(day).getUTCDate()}</span><span class="dots">${dots(list)}</span></a>`;
  }).join('')}</div>` : '';

  return `<div class="screen">
  <main class="content">
    <header class="home-head">
      <div>
        <div class="weekday">${esc(m === 'en' ? EN_DAYS[wd] : GU_DAYS[wd])}</div>
        <div class="num bigdate">${d.getUTCDate()}</div>
        <div class="subdate muted">${esc(sub)}</div>
      </div>
      <div class="head-actions">
        <a class="tile" href="#/month/${t.slice(0, 7)}">${icons.calendar(28)}${L('કેલેન્ડર', 'Calendar')}</a>
        <a class="icon-btn" href="#/settings" aria-label="${esc(T('સેટિંગ્સ', 'Settings'))}">${icons.gear(24)}</a>
      </div>
    </header>
    ${S.offline ? `<p class="card banner" role="status" style="margin-top:1rem">${L('ઇન્ટરનેટ નથી: છેલ્લે સાચવેલા પ્લાન બતાવું છું.', 'No internet: showing the plans saved on this phone.')}</p>` : ''}
    ${week}
    ${holiday ? `<p class="muted" style="margin:1rem 0 0;display:flex;gap:0.4rem;align-items:center">${icons.star(14)} ${esc(holiday)}</p>` : ''}
    ${recent ? `<a class="card news" href="#/edit/${recent.id}" style="margin-top:1.2rem">${marker(recent.owner)}<span>
        <strong style="display:block">${esc(T(`${S.people[otherId()]?.name_gu || ''}નો નવો પ્લાન`, `New from ${S.people[otherId()]?.name_en || ''}`))}</strong>
        <span>${esc(titleText(recent))}</span>, <span class="muted">${esc(whenText(recent, m === 'en' ? 'en' : 'gu', { withDate: true, today: t }))}</span></span></a>` : ''}
    ${showInstall ? `<div class="card banner"><span>${L('આ ફોનમાં ઍપ ઉમેરો', 'Add the app to this phone')}</span><button class="btn btn-sm btn-me" data-act="install">${esc(T('ઉમેરો', 'Add'))}</button></div>` : ''}
    ${showNotify ? `<div class="card banner"><span>${L('નવા પ્લાનની સૂચના મેળવો', 'Get told about new plans')}</span><button class="btn btn-sm btn-me" data-act="notify-on">${esc(T('ચાલુ કરો', 'Turn on'))}</button></div>` : ''}

    <section class="section" aria-labelledby="h-today">
      <h2 class="section-title display" id="h-today">${L('આજે', 'Today')}</h2>
      ${occToday.length ? `<div class="rows">${occToday.map((o) => planRow(o, { day: t })).join('')}</div>`
        : `<p class="empty muted">${L('આજે કંઈ નથી. નવો પ્લાન ઉમેરવા નીચેનું બટન દબાવી રાખો.', 'Nothing planned today. Hold the button below to add a plan.')}</p>`}
    </section>
    <hr class="rule">
    <section class="section" aria-labelledby="h-next">
      <h2 class="section-title display" id="h-next">${L('આવનારા દિવસો', 'Coming days')}</h2>
      ${occNext.length ? `<div class="rows">${occNext.map((o) => planRow(o, { day: addDays(t, 1), showDate: true })).join('')}</div>
        <a class="link" href="#/list" style="margin-top:0.6rem">${esc(T('બધા પ્લાન જુઓ', 'See all plans'))}</a>`
        : `<p class="empty muted">${L('આગામી ત્રણ અઠવાડિયામાં કંઈ નથી', 'Nothing in the next three weeks')}</p>`}
    </section>
  </main>
  <div class="dock">${talkButton()}</div>
  </div>`;
}

function screenConfirm() {
  const d = S.draft;
  if (!d) { location.hash = '#/'; return ''; }
  const heard = d.text ? `<p class="heard muted">${esc(T('તમે કહ્યું', 'You said'))}: “${esc(d.text)}”</p>` : '';

  if (d.action === 'unclear' || (!d.event && d.action !== 'delete')) {
    return `<div class="screen"><main class="content">
      <h1 class="ask display">${L('ફરી કહેશો?', 'Could you say that again?')}</h1>
      <p style="font-size:1.25rem;margin-top:1rem">${L(d.question_gu || 'મને પ્લાન સમજાયો નહીં.', d.question_en || 'I couldn’t work out the plan.')}</p>
      ${heard}
      </main><div class="dock stack">
        ${talkButton(true)}
        <button class="btn btn-quiet btn-block" data-act="type">${icons.keyboard(22)} ${esc(T('લખીને ઉમેરો', 'Type it instead'))}</button>
        <a class="btn btn-block" href="#/">${esc(T('રદ કરો', 'Cancel'))}</a>
      </div></div>`;
  }

  if (d.action === 'delete') {
    const b = d.before;
    return `<div class="screen"><main class="content">
      <h1 class="ask display">${L('આ પ્લાન રદ કરું?', 'Cancel this plan?')}</h1>
      <div class="card slip">${slipBody(b)}</div>${heard}
      </main><div class="dock stack">
        <button class="btn btn-big btn-primary btn-block" data-act="confirm-delete">${icons.check(28)} ${L('હા, રદ કરો', 'Yes, cancel it')}</button>
        <a class="btn btn-block" href="#/">${esc(T('ના, રાખો', 'No, keep it'))}</a>
      </div></div>`;
  }

  const ev = d.event;
  const isUpdate = d.action === 'update';
  const other = S.people[otherId()] || {};
  return `<div class="screen"><main class="content">
    <h1 class="ask display">${isUpdate ? L('આ ફેરફાર બરાબર છે?', 'Is this change right?') : L('આ બરાબર છે?', 'Is this right?')}</h1>
    <div class="card slip">
      ${slipBody(ev, isUpdate ? d.before : null)}
      <button class="link" data-act="edit-draft">${icons.pencil(20)} ${esc(T('બદલો', 'Change details'))}</button>
    </div>
    <p class="muted" style="display:flex;gap:0.6rem;align-items:flex-start;margin-top:1rem">${icons.bell(18)}
      <span>${L(`${other.name_gu || ''}ને જાણ થશે અને ફોનના કેલેન્ડરમાં પણ દેખાશે`, `${other.name_en || ''} gets told, and it shows in your phone calendars`)}</span></p>
    ${heard}
  </main>
  <div class="dock stack">
    <button class="btn btn-big btn-primary btn-block" data-act="save-draft">${icons.check(30)} ${L('સાચવો', 'Save')}</button>
    <button class="btn btn-block" data-act="talk-again">${icons.mic(22)} ${esc(T('ફરી બોલો', 'Say it again'))}</button>
  </div></div>`;
}

function slipBody(ev, before = null) {
  const sd = ev.start.slice(0, 10);
  const d = parseYmd(sd);
  const m = mode();
  const monthLine = L(`${GU_DAYS[d.getUTCDay()]}, ${GU_MONTHS[d.getUTCMonth()]}`, `${EN_DAYS[d.getUTCDay()]}, ${EN_MONTHS[d.getUTCMonth()]}`);
  const was = before && (before.start !== ev.start || before.end !== ev.end)
    ? `<div class="was">${esc(whenText(before, m === 'en' ? 'en' : 'gu', { withDate: true }))}</div>` : '';
  const repeatWords = { daily: ['દરરોજ', 'Every day'], weekly: ['દર અઠવાડિયે', 'Every week'], monthly: ['દર મહિને', 'Every month'], yearly: ['દર વર્ષે', 'Every year'] }[ev.repeat];
  return `
    <div class="slip-date"><span class="num c-${ev.owner === 'both' ? S.me.id : ev.owner}">${d.getUTCDate()}</span><span style="font-size:1.25rem;font-weight:600">${monthLine}</span></div>
    <div class="slip-title">${titleHtml(ev)}</div>
    <div class="slip-when">${was}${ev.all_day && ev.start.slice(0, 10) !== ev.end.slice(0, 10) ? whenHtml(ev) : whenHtml(ev)}</div>
    <div class="facts">
      <div class="fact">${marker(ev.owner, 'sm')}<span>${esc(ev.owner === 'both' ? T('બંનેનો પ્લાન', 'Plan for both of you') : T(`${S.people[ev.owner]?.name_gu}નો પ્લાન`, `${S.people[ev.owner]?.name_en}’s plan`))}</span></div>
      ${repeatWords ? `<div class="fact">${icons.repeat(20)}<span>${esc(T(repeatWords[0], repeatWords[1]))}</span></div>` : ''}
      ${Number.isInteger(ev.reminder_min) ? `<div class="fact">${icons.bell(20)}<span>${esc(reminderWords(ev.reminder_min))}</span></div>` : ''}
      ${ev.location ? `<div class="fact">${icons.pin(20)}<span>${esc(ev.location)}</span></div>` : ''}
    </div>
    <button class="icon-btn" data-act="speak" aria-label="${esc(T('ફરી સાંભળો', 'Hear it again'))}" style="position:absolute;right:1.25rem;top:1.25rem">${icons.speaker(24)}</button>`;
}

const REMINDERS = [[null, 'યાદ ન અપાવો', 'No reminder'], [0, 'શરૂ થાય ત્યારે', 'When it starts'], [10, '10 મિનિટ પહેલાં', '10 minutes before'],
  [30, '30 મિનિટ પહેલાં', '30 minutes before'], [60, '1 કલાક પહેલાં', '1 hour before'], [120, '2 કલાક પહેલાં', '2 hours before'], [1440, '1 દિવસ પહેલાં', '1 day before']];
function reminderWords(min) {
  const r = REMINDERS.find((x) => x[0] === min);
  if (r) return T(`${r[1]} યાદ અપાવીશ`, `Reminder ${r[2].toLowerCase()}`);
  return T(`${min} મિનિટ પહેલાં યાદ અપાવીશ`, `Reminder ${min} minutes before`);
}
const REPEATS = [['none', 'ક્યારેય નહીં', 'Never'], ['daily', 'દરરોજ', 'Every day'], ['weekly', 'દર અઠવાડિયે', 'Every week'], ['monthly', 'દર મહિને', 'Every month'], ['yearly', 'દર વર્ષે', 'Every year']];

function spokenText(ev) {
  const sd = ev.start.slice(0, 10);
  const useGu = mode() !== 'en' && hasGujaratiVoice();
  if (useGu) return { text: `${ev.title_gu || ev.title_en}. ${guDate(sd, { long: true })}. ${whenText(ev, 'gu')}.`, lang: 'gu' };
  return { text: `${ev.title_en || ev.title_gu}. ${enDate(sd, { long: true })}. ${whenText(ev, 'en').replace('–', ' to ')}.`, lang: 'en' };
}

// ---------- edit / new ----------
function blankForm(dateYmd, time) {
  const start = time ? `${dateYmd}T${time}` : `${dateYmd}T09:00`;
  const [h, mi] = start.slice(11).split(':').map(Number);
  const end = `${dateYmd}T${pad(Math.min(23, h + 1))}:${pad(mi)}`;
  return { id: null, owner: S.me.id, title_en: '', title_gu: '', all_day: false, start, end, repeat: 'none', reminder_min: null, location: '', notes: '' };
}

function screenEdit() {
  const f = S.form;
  if (!f) { location.hash = '#/'; return ''; }
  const m = mode();
  const sd = f.start.slice(0, 10); const ed = f.end.slice(0, 10);
  const st = f.all_day ? '09:00' : f.start.slice(11, 16); const et = f.all_day ? '10:00' : f.end.slice(11, 16);
  const nameInputs = m === 'both'
    ? `<div class="field"><label for="f-gu">નામ (ગુજરાતી)</label><input id="f-gu" class="big" value="${esc(f.title_gu)}" autocomplete="off" lang="gu"></div>
       <div class="field"><label for="f-en">Name (English)</label><input id="f-en" value="${esc(f.title_en)}" autocomplete="off" lang="en"></div>`
    : m === 'gu'
      ? `<div class="field"><label for="f-gu">શું છે?</label><input id="f-gu" class="big" value="${esc(f.title_gu || f.title_en)}" autocomplete="off" lang="gu"></div>`
      : `<div class="field"><label for="f-en">What</label><input id="f-en" class="big" value="${esc(f.title_en || f.title_gu)}" autocomplete="off" lang="en"></div>`;
  const whoBtn = (id, gu, en) => `<button type="button" data-act="who" data-who="${id}" aria-pressed="${f.owner === id}" class="${f.owner === id ? `bg-${id}` : ''}">${L(gu, en)}</button>`;
  const opt = (value, gu, en, current) => `<option value="${value ?? ''}" ${String(current ?? '') === String(value ?? '') ? 'selected' : ''}>${esc(T(gu, en))}</option>`;
  return `<div class="screen"><main class="content tight">
    <div class="topbar">
      <button class="link" data-act="cancel-edit" style="text-decoration:none">${esc(T('રદ કરો', 'Cancel'))}</button>
      <button class="btn btn-sm btn-primary" data-act="save-form">${esc(T('સાચવો', 'Save'))}</button>
    </div>
    <form class="form" id="edit-form" novalidate>
      <div class="group">${nameInputs}</div>
      <div class="whose" role="group" aria-label="${esc(T('કોનો પ્લાન', 'Whose plan'))}">
        ${whoBtn('dad', S.people.dad?.name_gu || 'પપ્પા', S.people.dad?.name_en || 'Dad')}
        ${whoBtn('hersh', S.people.hersh?.name_gu || 'હર્ષ', S.people.hersh?.name_en || 'Hersh')}
        ${whoBtn('both', 'બંને', 'Both')}
      </div>
      <div class="group">
        <div class="line-row" style="grid-template-columns:minmax(0,1fr) auto">
          <span class="name" id="lab-allday">${L('આખો દિવસ', 'All day')}</span>
          <button type="button" class="switch" role="switch" aria-checked="${f.all_day}" aria-labelledby="lab-allday" data-act="toggle-allday"></button>
        </div>
        <div class="when-row">
          <span class="name">${L('શરૂ', 'Starts')}</span>
          <div class="pickers ${f.all_day ? 'one' : ''}">
            <input type="date" id="f-sd" value="${sd}" aria-label="${esc(T('શરૂ તારીખ', 'Start date'))}">
            <input type="time" id="f-st" value="${st}" ${f.all_day ? 'hidden' : ''} aria-label="${esc(T('શરૂ સમય', 'Start time'))}">
          </div>
        </div>
        <div class="when-row">
          <span class="name">${L('પૂરું', 'Ends')}</span>
          <div class="pickers ${f.all_day ? 'one' : ''}">
            <input type="date" id="f-ed" value="${ed}" aria-label="${esc(T('પૂરી તારીખ', 'End date'))}">
            <input type="time" id="f-et" value="${et}" ${f.all_day ? 'hidden' : ''} aria-label="${esc(T('પૂરો સમય', 'End time'))}">
          </div>
        </div>
      </div>
      <div class="group">
        <div class="line-row" style="grid-template-columns:auto minmax(0,1fr) auto">${icons.repeat(20)}<label class="name" for="f-rep">${L('પુનરાવર્તન', 'Repeat')}</label>
          <select id="f-rep">${REPEATS.map((r) => opt(r[0], r[1], r[2], f.repeat)).join('')}</select></div>
        <div class="line-row" style="grid-template-columns:auto minmax(0,1fr) auto">${icons.bell(20)}<label class="name" for="f-rem">${L('યાદ અપાવો', 'Reminder')}</label>
          <select id="f-rem">${REMINDERS.map((r) => opt(r[0], r[1], r[2], f.reminder_min)).join('')}</select></div>
        <div class="field"><label for="f-loc">${esc(T('સ્થળ', 'Place'))}</label><input id="f-loc" value="${esc(f.location)}" autocomplete="off">
          ${f.location ? `<a class="link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(f.location)}">${icons.pin(18)} ${esc(T('નકશામાં ખોલો', 'Open in Maps'))}</a>` : ''}</div>
        <div class="field"><label for="f-notes">${esc(T('નોંધ', 'Notes'))}</label><textarea id="f-notes">${esc(f.notes)}</textarea></div>
      </div>
      <p class="error" id="form-error" role="alert"></p>
      ${f.id ? `<div id="delete-area"><button type="button" class="btn btn-danger btn-block" data-act="ask-delete">${icons.trash(20)} ${esc(T('પ્લાન કાઢી નાખો', 'Delete plan'))}</button></div>` : ''}
      ${f.id && f.repeat !== 'none' ? `<p class="muted" style="font-size:0.9rem">${esc(T('ફેરફાર બધા પુનરાવર્તનો પર લાગુ થશે.', 'Changes apply to every repeat of this plan.'))}</p>` : ''}
    </form>
  </main>
  <div class="dock"><button class="btn btn-big btn-primary btn-block" data-act="save-form">${icons.check(28)} ${L('સાચવો', 'Save')}</button></div>
  </div>`;
}

function readForm() {
  const f = { ...S.form };
  const gu = document.getElementById('f-gu');
  const en = document.getElementById('f-en');
  const m = mode();
  if (m === 'both') { f.title_gu = gu.value.trim(); f.title_en = en.value.trim(); }
  else if (m === 'gu') { const v = gu.value.trim(); if (v !== (f.title_gu || f.title_en)) { f.title_gu = v; if (!f.title_en || f.title_en === S.form.title_gu) f.title_en = v; } }
  else { const v = en.value.trim(); if (v !== (f.title_en || f.title_gu)) { f.title_en = v; if (!f.title_gu || f.title_gu === S.form.title_en) f.title_gu = v; } }
  const sd = document.getElementById('f-sd').value;
  const ed = document.getElementById('f-ed').value || sd;
  const st = document.getElementById('f-st').value || '09:00';
  const et = document.getElementById('f-et').value || st;
  f.start = f.all_day ? sd : `${sd}T${st}`;
  f.end = f.all_day ? (ed < sd ? sd : ed) : `${ed < sd ? sd : ed}T${et}`;
  f.repeat = document.getElementById('f-rep').value;
  const rem = document.getElementById('f-rem').value;
  f.reminder_min = rem === '' ? null : Number(rem);
  f.location = document.getElementById('f-loc').value.trim();
  f.notes = document.getElementById('f-notes').value.trim();
  return f;
}

// ---------- day ----------
const DAY_START = 6; const DAY_END = 24; const HOUR_REM = 3.5;

function layoutColumns(items) {
  // Side-by-side columns for plans that overlap in time.
  items.sort((a, b) => a.s - b.s || b.e - a.e);
  const groups = [];
  let current = []; let groupEnd = -1;
  for (const it of items) {
    if (it.s >= groupEnd && current.length) { groups.push(current); current = []; }
    current.push(it);
    groupEnd = Math.max(groupEnd, it.e);
  }
  if (current.length) groups.push(current);
  for (const g of groups) {
    const colsEnd = [];
    for (const it of g) {
      let c = colsEnd.findIndex((end) => end <= it.s);
      if (c === -1) { c = colsEnd.length; colsEnd.push(0); }
      colsEnd[c] = it.e;
      it.col = c;
    }
    g.forEach((it) => { it.cols = colsEnd.length; });
  }
  return items;
}

function screenDay(day) {
  const t = today();
  const m = mode();
  const d = parseYmd(day);
  const list = occurrences(day, day);
  const allDay = list.filter((o) => o.all_day);
  const timed = layoutColumns(list.filter((o) => !o.all_day).map((o) => {
    const s = o.occStart.slice(0, 10) < day ? 0 : minutesOf(o.occStart);
    const e = o.occEnd.slice(0, 10) > day ? 1440 : minutesOf(o.occEnd);
    return { o, s: Math.max(s, DAY_START * 60), e: Math.max(Math.min(e, DAY_END * 60), Math.max(s, DAY_START * 60) + 30) };
  }));
  const hours = [];
  for (let h = DAY_START; h < DAY_END; h++) {
    const label = m === 'en' ? enTime(`${pad(h)}:00`) : guTime(`${pad(h)}:00`);
    hours.push(`<div class="hour" style="top:${(h - DAY_START) * HOUR_REM}rem;height:${HOUR_REM}rem"><span class="h">${esc(label)}</span>
      <button class="slot" data-act="new-at" data-day="${day}" data-time="${pad(h)}:00" aria-label="${esc(T(`${label} પર નવો પ્લાન`, `New plan at ${label}`))}"></button></div>`);
  }
  const blocks = timed.map(({ o, s, e, col, cols }) => {
    const top = ((s - DAY_START * 60) / 60) * HOUR_REM;
    const height = Math.max(((e - s) / 60) * HOUR_REM, 1.8);
    const width = `(100% - 3.9rem) / ${cols}`;
    const range = whenText(o, m === 'en' ? 'en' : 'gu');
    const sub = m === 'both' && o.title_en && o.title_en !== o.title_gu ? `<span class="sub">${esc(o.title_en)}</span>` : '';
    return `<a class="block tint-${o.owner}" href="#/edit/${o.id}" style="top:${top}rem;height:${height}rem;left:calc(3.9rem + ${width} * ${col});width:calc(${width})">
      <span class="t">${marker(o.owner, 'sm')}${esc(range)}</span><span class="w">${esc(m === 'en' ? (o.title_en || o.title_gu) : (o.title_gu || o.title_en))}${sub}</span></a>`;
  }).join('');
  let nowLine = '';
  if (day === t) {
    const nowMin = minutesOf(londonNow().local);
    if (nowMin >= DAY_START * 60) nowLine = `<div class="nowline" style="top:${((nowMin - DAY_START * 60) / 60) * HOUR_REM}rem" aria-hidden="true"></div>`;
  }
  const holiday = S.holidays.get(day);
  return `<div class="screen"><main class="content tight">
    ${navbar('day', day)}
    <div class="period-head">
      <div style="display:flex;align-items:flex-end;gap:0.75rem">
        <span class="num" style="font-size:4rem;line-height:0.82">${d.getUTCDate()}</span>
        <h1 class="display" style="font-size:1.25rem">${L(`${GU_DAYS[d.getUTCDay()]}, ${GU_MONTHS[d.getUTCMonth()]}`, `${EN_DAYS[d.getUTCDay()]}, ${EN_MONTHS[d.getUTCMonth()]}`)}</h1>
      </div>
      <div class="arrows">
        <a class="icon-btn sm" href="#/day/${addDays(day, -1)}" aria-label="${esc(T('પાછલો દિવસ', 'Previous day'))}">${icons.back(20)}</a>
        <a class="icon-btn sm" href="#/day/${addDays(day, 1)}" aria-label="${esc(T('આગલો દિવસ', 'Next day'))}">${icons.next(20)}</a>
      </div>
    </div>
    ${holiday ? `<p class="muted" style="margin:0.6rem 0 0;display:flex;gap:0.4rem;align-items:center">${icons.star(14)} ${esc(holiday)}</p>` : ''}
    ${allDay.length ? `<div class="allday"><span class="lab muted">${L('આખો દિવસ', 'All day')}</span><div class="items">
      ${allDay.map((o) => `<a class="chip tint-${o.owner}" href="#/edit/${o.id}">${titleHtml(o)}${o.occStart.slice(0, 10) !== o.occEnd.slice(0, 10) ? `<span class="detail">${esc(whenText(o, m === 'en' ? 'en' : 'gu'))}</span>` : ''}</a>`).join('')}
    </div></div>` : ''}
    <div class="timeline" style="height:${(DAY_END - DAY_START) * HOUR_REM}rem">${hours.join('')}${blocks}${nowLine}</div>
  </main><div class="dock">${talkButton(true)}</div></div>`;
}

// ---------- week (idea borrowed from Schedule-X's agenda views, sized for phones) ----------
function screenWeek(start) {
  const t = today();
  const m = mode();
  const end = addDays(start, 6);
  const s = parseYmd(start); const e = parseYmd(end);
  const heading = s.getUTCMonth() === e.getUTCMonth()
    ? [`${s.getUTCDate()}–${e.getUTCDate()} ${GU_MONTHS[e.getUTCMonth()]}`, `${s.getUTCDate()}–${e.getUTCDate()} ${EN_MONTHS[e.getUTCMonth()]}`]
    : [`${s.getUTCDate()} ${GU_MONTHS[s.getUTCMonth()]} – ${e.getUTCDate()} ${GU_MONTHS[e.getUTCMonth()]}`, `${s.getUTCDate()} ${EN_MONTHS_SHORT_(s)} – ${e.getUTCDate()} ${EN_MONTHS_SHORT_(e)}`];
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(start, i);
    const list = occurrences(day, day);
    const d = parseYmd(day);
    const isToday = day === t;
    const holiday = S.holidays.get(day);
    return `<section class="weekday-block ${isToday ? 'is-today' : ''} ${list.length ? '' : 'is-free'}" aria-label="${esc(m === 'en' ? enDate(day, { long: true }) : guDate(day, { long: true }))}">
      <a class="weekday-head" href="#/day/${day}">
        <span class="num">${d.getUTCDate()}</span>
        <span>${L(GU_DAYS[d.getUTCDay()], EN_DAYS[d.getUTCDay()])}</span>
        ${isToday ? `<span class="today-pill">${esc(T('આજે', 'Today'))}</span>` : ''}
        ${!list.length ? `<span class="muted free">${esc(T('ખાલી', 'Free'))}</span>` : ''}
      </a>
      ${holiday ? `<p class="muted" style="margin:0.2rem 0 0;font-size:0.9rem;display:flex;gap:0.35rem;align-items:center">${icons.star(12)} ${esc(holiday)}</p>` : ''}
      ${list.length ? `<div class="rows" style="margin-top:0.6rem">${list.map((o) => planRow(o, { day })).join('')}</div>` : ''}
    </section>`;
  }).join('');
  return `<div class="screen"><main class="content tight">
    ${navbar('week', start)}
    <div class="period-head">
      <h1 class="display">${L(heading[0], heading[1])}</h1>
      <div class="arrows">
        <a class="icon-btn sm" href="#/week/${addDays(start, -7)}" aria-label="${esc(T('પાછલું અઠવાડિયું', 'Previous week'))}">${icons.back(20)}</a>
        <a class="icon-btn sm" href="#/week/${addDays(start, 7)}" aria-label="${esc(T('આગલું અઠવાડિયું', 'Next week'))}">${icons.next(20)}</a>
      </div>
    </div>
    <div class="week-list">${days}</div>
  </main><div class="dock">${talkButton(true)}</div></div>`;
}
const EN_MONTHS_SHORT_ = (d) => EN_MONTHS[d.getUTCMonth()].slice(0, 3);

// ---------- month ----------
function screenMonth(ym) {
  const t = today();
  const m = mode();
  const first = `${ym}-01`;
  const fd = parseYmd(first);
  const daysIn = new Date(Date.UTC(fd.getUTCFullYear(), fd.getUTCMonth() + 1, 0)).getUTCDate();
  const offset = (weekday(first) + 6) % 7; // weeks start on Monday
  const picked = S.picked[ym] || (t.startsWith(ym) ? t : first);
  const last = `${ym}-${pad(daysIn)}`;
  const occ = occurrences(first, last);
  const byDay = new Map();
  for (const o of occ) {
    let d = o.occStart.slice(0, 10) < first ? first : o.occStart.slice(0, 10);
    const end = o.occEnd.slice(0, 10) > last ? last : o.occEnd.slice(0, 10);
    while (d <= end) { if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(o); d = addDays(d, 1); }
  }
  const wdHead = [1, 2, 3, 4, 5, 6, 0].map((w) => `<div class="wd">${m === 'en' ? esc(EN_DAYS_SHORT[w].slice(0, 1)) : esc(GU_DAYS_LETTER[w])}${m === 'both' ? `<span class="sub">${esc(EN_DAYS_SHORT[w].slice(0, 1))}</span>` : ''}</div>`).join('');
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push('<div></div>');
  for (let n = 1; n <= daysIn; n++) {
    const day = `${ym}-${pad(n)}`;
    const cls = [day === t ? 'today' : '', day === picked ? 'picked' : '', S.holidays.has(day) ? 'holiday' : ''].join(' ');
    const list = byDay.get(day) || [];
    const label = `${m === 'en' ? enDate(day, { long: true }) : guDate(day, { long: true })}${list.length ? `, ${list.length} ${T('પ્લાન', list.length === 1 ? 'plan' : 'plans')}` : ''}`;
    cells.push(`<button class="cell ${cls}" data-act="pick-day" data-day="${day}" aria-label="${esc(label)}" aria-pressed="${day === picked}"><span class="n">${n}</span><span class="dots">${dots(list)}</span></button>`);
  }
  const pickedList = occurrences(picked, picked);
  const prev = new Date(Date.UTC(fd.getUTCFullYear(), fd.getUTCMonth() - 1, 1));
  const next = new Date(Date.UTC(fd.getUTCFullYear(), fd.getUTCMonth() + 1, 1));
  const ymOf = (x) => `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}`;
  const holidaysThisMonth = [...S.holidays.entries()].filter(([d]) => d.startsWith(ym));
  const pd = parseYmd(picked);
  return `<div class="screen"><main class="content tight">
    ${navbar('month', picked)}
    <div class="period-head">
      <h1 class="display">${L(`${GU_MONTHS[fd.getUTCMonth()]} ${fd.getUTCFullYear()}`, `${EN_MONTHS[fd.getUTCMonth()]} ${fd.getUTCFullYear()}`)}</h1>
      <div class="arrows">
        <a class="icon-btn sm" href="#/month/${ymOf(prev)}" aria-label="${esc(T('પાછલો મહિનો', 'Previous month'))}">${icons.back(20)}</a>
        <a class="icon-btn sm" href="#/month/${ymOf(next)}" aria-label="${esc(T('આગલો મહિનો', 'Next month'))}">${icons.next(20)}</a>
      </div>
    </div>
    <div class="month"><div class="month-grid">${wdHead}${cells.join('')}</div></div>
    ${holidaysThisMonth.length ? `<p class="muted" style="font-size:0.9rem;margin:0.6rem 0 0">${holidaysThisMonth.map(([d, n]) => `${parseYmd(d).getUTCDate()} ${esc(n)}`).join(' &nbsp; ')}</p>` : ''}
    <section class="section" style="margin-top:1.2rem">
      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:0.5rem">
        <h2 class="section-title display" style="margin:0">${L(`${GU_DAYS[pd.getUTCDay()]} ${pd.getUTCDate()}`, `${EN_DAYS[pd.getUTCDay()]} ${pd.getUTCDate()}`)}</h2>
        <a class="link" href="#/day/${picked}">${esc(T('દિવસ ખોલો', 'Open day'))}</a>
      </div>
      <div style="margin-top:0.8rem">${pickedList.length ? `<div class="rows">${pickedList.map((o) => planRow(o, { day: picked })).join('')}</div>`
        : `<p class="empty muted">${L('કંઈ નથી', 'Nothing planned')}</p>`}</div>
      <button class="link" data-act="new-on" data-day="${picked}">${icons.plus(20)} ${esc(T('આ દિવસે પ્લાન ઉમેરો', 'Add a plan on this day'))}</button>
    </section>
  </main><div class="dock">${talkButton(true)}</div></div>`;
}

// ---------- list & search ----------
function groupedList(occList, emptyHtml) {
  if (!occList.length) return emptyHtml;
  const m = mode();
  const t = today();
  let html = ''; let lastDay = '';
  for (const o of occList) {
    const day = o.occStart.slice(0, 10);
    if (day !== lastDay) {
      const words = day === t ? ['આજે', 'Today'] : day === addDays(t, 1) ? ['આવતીકાલે', 'Tomorrow'] : [guDate(day, { long: true }), enDate(day, { long: true })];
      html += `${lastDay ? '</div>' : ''}<h2 class="display" style="font-size:1.2rem;margin:1.4rem 0 0.7rem">${L(words[0], words[1])}</h2><div class="rows">`;
      lastDay = day;
    }
    html += planRow(o, { day });
  }
  return `${html}</div>`;
}

function screenList() {
  const t = today();
  return `<div class="screen"><main class="content tight">
    ${navbar('list')}
    ${groupedList(occurrences(t, addDays(t, 90)), `<p class="empty muted" style="margin-top:2rem">${L('આગામી ત્રણ મહિનામાં કંઈ નથી', 'Nothing in the next three months')}</p>`)}
  </main><div class="dock">${talkButton(true)}</div></div>`;
}

function screenSearch() {
  return `<div class="screen"><main class="content tight">
    ${navbar('search')}
    <div class="field" style="margin-top:1rem"><label for="q">${esc(T('પ્લાન શોધો', 'Search plans'))}</label>
      <input id="q" type="search" value="${esc(S.search)}" placeholder="${esc(T('દા.ત. ડેન્ટિસ્ટ', 'e.g. dentist'))}" autocomplete="off" style="border:2px solid var(--line);border-radius:14px;background:var(--card);padding:0 0.8rem"></div>
    <div id="results"></div>
  </main></div>`;
}

async function runSearch(q) {
  const box = document.getElementById('results');
  if (!box) return;
  if (!q.trim()) { box.innerHTML = ''; return; }
  try {
    const { events } = await api(`/api/search?q=${encodeURIComponent(q)}`);
    const occ = events.map((e) => ({ ...e, occStart: e.start, occEnd: e.end, occKey: e.start.slice(0, 10) }))
      .sort((a, b) => (a.occStart < b.occStart ? -1 : 1));
    box.innerHTML = groupedList(occ, `<p class="empty muted" style="margin-top:1.2rem">${L('કંઈ મળ્યું નહીં', 'Nothing found')}</p>`);
  } catch (err) {
    box.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

// ---------- settings ----------
const PALETTES = {
  paper: [['#F4F5F2', 'Soft white'], ['#FFFFFF', 'White'], ['#F3EEE3', 'Warm'], ['#E9EEF2', 'Cool'], ['#1F2327', 'Dark']],
  ink: [['#20242A', 'Charcoal'], ['#000000', 'Black'], ['#2B3A55', 'Navy'], ['#3D3328', 'Brown'], ['#F1F2EF', 'Light, for dark backgrounds']],
  dad: [['#0F7A73', 'Peacock'], ['#2F5D8C', 'Blue'], ['#46682F', 'Leaf'], ['#8A5A12', 'Turmeric'], ['#A13D2D', 'Brick']],
  hersh: [['#6B2D5C', 'Plum'], ['#9C2A3F', 'Kumkum red'], ['#1F3A93', 'Indigo'], ['#4B4F57', 'Slate'], ['#7A5C00', 'Mustard']]
};

function screenSettings(params) {
  const s = { ...DEFAULTS, ...S.settings };
  const m = mode();
  const group = (gu, en, inner) => `<section class="set-group"><h2>${m === 'en' ? esc(en) : esc(gu)}${m === 'both' ? `<span class="sub">${esc(en)}</span>` : ''}</h2>${inner}</section>`;
  const swatches = (key) => `<div class="swatches" role="group">${PALETTES[key].map(([hex, name]) =>
    `<button type="button" class="swatch" data-act="set" data-key="${key}" data-val="${hex}" aria-pressed="${(key === 'dad' || key === 'hersh' ? personColour(key) : s[key]).toLowerCase() === hex.toLowerCase()}" aria-label="${esc(name)}"><span style="background:${hex}"></span></button>`).join('')}</div>`;
  const choice = (key, val, main, small) => `<button type="button" data-act="set" data-key="${key}" data-val="${val}" aria-pressed="${String(s[key] ?? (key === 'lang' ? mode() : '')) === String(val)}">${esc(main)}${small ? `<span class="small">${esc(small)}</span>` : ''}</button>`;
  const notifyState = !('Notification' in window) ? 'unsupported' : Notification.permission;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const googleMsg = params.get('google') === 'ok' ? `<p style="font-weight:600">${esc(T('Google કેલેન્ડર જોડાયું.', 'Google Calendar is connected.'))}</p>`
    : params.get('google') === 'failed' ? `<p class="error">${esc(T('Google સાથે જોડાણ ન થયું. ફરી પ્રયત્ન કરો.', 'Couldn’t connect to Google. Try again.'))}</p>` : '';
  const autoRead = s.autoRead ?? (S.me.id === 'dad');

  return `<div class="screen"><main class="content tight">
    <div style="display:flex;gap:0.75rem;align-items:center">
      <a class="icon-btn sm" href="#/" aria-label="${esc(T('પાછા', 'Back'))}">${icons.back(20)}</a>
      <h1 class="display" style="margin:0;font-size:1.7rem">${L('સેટિંગ્સ', 'Settings')}</h1>
    </div>
    ${group('ભાષા', 'Language', `<div class="choices">${choice('lang', 'gu', 'ગુજરાતી', 'Gujarati')}${choice('lang', 'en', 'English', 'અંગ્રેજી')}${choice('lang', 'both', 'બંને', 'Both')}</div>`)}
    ${group('પૃષ્ઠભૂમિ', 'Background', swatches('paper'))}
    ${group('અક્ષરનો રંગ', 'Text colour', swatches('ink'))}
    ${group('તમારો રંગ', 'Your colour', swatches(S.me.id))}
    ${group('અક્ષરનું કદ', 'Text size', `<div class="choices">${[0, 1, 2].map((i) => `<button type="button" data-act="set" data-key="size" data-val="${i}" aria-pressed="${s.size === i}" style="font-size:${[1, 1.25, 1.6][i]}rem" aria-label="${esc(T(['નાના', 'મધ્યમ', 'મોટા'][i], ['Small', 'Medium', 'Large'][i]))}">A</button>`).join('')}</div>`)}
    ${group('મોટેથી વાંચો', 'Read aloud', `<div class="set-row"><span id="lab-read">${L('નવો પ્લાન મોટેથી વાંચી સંભળાવો', 'Read each new plan out loud')}</span>
      <button type="button" class="switch" role="switch" aria-checked="${autoRead}" aria-labelledby="lab-read" data-act="toggle-read"></button></div>`)}
    ${group('સૂચનાઓ', 'Notifications', notifyState === 'granted'
      ? `<div class="set-row"><span>${L('ચાલુ છે', 'They’re on')}</span><button class="btn btn-sm btn-quiet" data-act="notify-test">${esc(T('ચકાસો', 'Send a test'))}</button></div>`
      : notifyState === 'denied' || S.notifyHelp ? `<p style="margin-top:0">${L('ફોને સૂચનાઓ બંધ રાખી છે.', 'The phone didn’t let the app ask.')}</p><p>${L(notifyHelp()[0], notifyHelp()[1])}</p>
          <button class="btn btn-me btn-block" data-act="notify-on">${icons.bell(20)} ${esc(T('ફરી પ્રયત્ન કરો', 'Try again'))}</button>`
        : notifyState === 'unsupported' ? `<p>${L('પહેલા ઍપને હોમ સ્ક્રીન પર ઉમેરો.', 'Add the app to your Home Screen first, then turn these on.')}</p>`
          : `<button class="btn btn-me btn-block" data-act="notify-on">${icons.bell(20)} ${esc(T('સૂચનાઓ ચાલુ કરો', 'Turn on notifications'))}</button>`)}
    ${standalone ? '' : group('ઍપ ઉમેરો', 'Add to Home Screen', S.installEvent
      ? `<button class="btn btn-me btn-block" data-act="install">${icons.download(20)} ${esc(T('આ ફોનમાં ઉમેરો', 'Add to this phone'))}</button>`
      : isIos ? `<ol class="howto"><li>Tap the Share button (square with an arrow) at the bottom of Safari.</li><li>Tap <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong>.</li></ol>`
        : `<ol class="howto"><li>${esc(T('Chrome માં ઉપર જમણે ⋮ દબાવો.', 'In Chrome, tap ⋮ at the top right.'))}</li><li>${esc(T('“Install app” અથવા “Add to Home screen” દબાવો.', 'Tap “Install app” or “Add to Home screen”.'))}</li></ol>`)}
    ${group('ફોનનું કેલેન્ડર', 'Your phone’s calendar', `${googleMsg}
      ${S.config.googleEnabled ? (S.me.google
        ? `<div class="set-row"><span>${L('Google કેલેન્ડર સાથે જોડાયેલું', 'Connected to Google Calendar')}</span><button class="btn btn-sm btn-quiet" data-act="google-off">${esc(T('દૂર કરો', 'Disconnect'))}</button></div>`
        : `<p style="margin-top:0">${L('બધા પ્લાન તમારા Google કેલેન્ડરમાં દેખાશે, અને ત્યાં ઉમેરેલા પ્લાન અહીં આવશે.', 'All plans appear in your Google Calendar (and the iPhone Calendar if it shows Google), and plans you add there come back here.')}</p>
           <a class="btn btn-me btn-block" href="/google/connect?t=${encodeURIComponent(S.token)}">${icons.calendar(20)} ${esc(T('Google કેલેન્ડર જોડો', 'Connect Google Calendar'))}</a>`) : ''}
      <details style="margin-top:0.8rem"><summary class="link" style="text-decoration:none">${esc(T('અથવા કેલેન્ડર લિંક વાપરો (ફક્ત જોવા માટે)', 'Or use a calendar link (view only)'))}</summary>
        <p class="code" id="feed-url">${esc(S.me.feedUrl)}</p>
        <button class="btn btn-sm btn-quiet" data-act="copy-feed">${esc(T('લિંક કૉપિ કરો', 'Copy link'))}</button>
        <ol class="howto"><li>iPhone: Settings → Apps → Calendar → Calendar Accounts → Add Account → Other → Add Subscribed Calendar, then paste the link.</li>
        <li>Google Calendar (on a computer): Other calendars → + → From URL, then paste the link.</li></ol></details>`)}
    <p class="muted" style="margin-top:2rem;font-size:0.9rem">${esc(T(`તમે ${S.me.name_gu} તરીકે છો.`, `You’re signed in as ${S.me.name_en}.`))}</p>
  </main></div>`;
}

// ---------------------------------------------------------------- router
function route() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), params: new URLSearchParams(query) };
}

async function render() {
  if (!S.token || !S.me) { $app.innerHTML = screenWelcome(); return; }
  applyTheme();
  const { parts, params } = route();
  const [name, arg] = parts;
  let html;
  if (!name) html = screenHome();
  else if (name === 'confirm') html = screenConfirm();
  else if (name === 'edit') {
    if (arg === 'draft') { /* form already set from the draft */ }
    else if (arg && (!S.form || S.form.id !== arg)) {
      const ev = S.events.get(arg);
      if (!ev) { location.hash = '#/'; return; }
      S.form = { ...ev, all_day: !!ev.all_day };
    }
    html = screenEdit();
  } else if (name === 'new') {
    if (!S.form || S.form.id || S.form._fresh !== raw()) S.form = { ...blankForm(params.get('date') || today(), params.get('time')), _fresh: raw() };
    html = screenEdit();
  } else if (name === 'day') {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(arg || '') ? arg : today();
    if (await ensureRange(addDays(day, -1), addDays(day, 1)).catch(() => false)) return render();
    html = screenDay(day);
  } else if (name === 'week') {
    const start = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(arg || '') ? arg : today());
    if (await ensureRange(start, addDays(start, 6)).catch(() => false)) return render();
    html = screenWeek(start);
  } else if (name === 'month') {
    const ym = /^\d{4}-\d{2}$/.test(arg || '') ? arg : today().slice(0, 7);
    if (await ensureRange(`${ym}-01`, `${ym}-28`).catch(() => false)) return render();
    html = screenMonth(ym);
  } else if (name === 'list') html = screenList();
  else if (name === 'search') html = screenSearch();
  else if (name === 'settings') html = screenSettings(params);
  else html = screenHome();
  $app.innerHTML = html;
  if (name === 'search') {
    const q = document.getElementById('q');
    q.focus();
    let timer;
    q.oninput = () => { S.search = q.value; clearTimeout(timer); timer = setTimeout(() => runSearch(q.value), 300); };
    if (S.search) runSearch(S.search);
  }
  window.scrollTo(0, 0);
  if (name === 'day') {
    // Start the day view near the first plan (or now), instead of at 6am.
    const target = document.querySelector('.timeline .nowline') || document.querySelector('.timeline .block');
    if (target) window.scrollTo(0, Math.max(0, target.getBoundingClientRect().top + window.scrollY - 220));
  }
}
const raw = () => location.hash;

// ---------------------------------------------------------------- talking
let rec = { active: false, startedAt: 0, mode: 'hold', timer: null };

function showListening(state, message = '') {
  const doneBtn = rec.mode === 'tap' ? `<button class="btn btn-white btn-big btn-block" data-act="rec-done">${icons.check(28)} ${L('પૂરું', 'Done')}</button>` : '';
  const hint = rec.mode === 'tap' ? L('બોલી લો પછી “પૂરું” દબાવો', 'Press “Done” when you’ve finished') : L('પૂરું થાય ત્યારે છોડી દો', 'Let go when you’ve finished');
  if (state === 'recording') {
    $overlay.innerHTML = `<div class="listening recording" role="dialog" aria-modal="true" aria-label="${esc(T('સાંભળું છું', 'Listening'))}">
      <h1 class="display">${L('સાંભળું છું', 'Listening')}</h1>
      <p class="status" id="rec-time">0:00</p>
      <div class="foot">
        <div class="meter" aria-hidden="true">${'<i></i>'.repeat(9)}</div>
        <div class="pulse"><div class="core">${icons.mic(56)}</div></div>
        <div style="font-size:1.35rem;font-weight:600">${hint}</div>
        ${doneBtn}
        <button class="btn btn-ghost-white btn-block" data-act="rec-cancel">${icons.x(20)} ${esc(T('રદ કરો', 'Cancel'))}</button>
      </div></div>`;
  } else if (state === 'working') {
    $overlay.innerHTML = `<div class="listening" role="dialog" aria-modal="true">
      <h1 class="display">${L('સમજું છું…', 'Working it out…')}</h1>
      <p class="status">${esc(message)}</p>
      <div class="foot"><div class="pulse"><div class="core">${icons.calendar(52)}</div></div></div></div>`;
  } else if (state === 'error') {
    $overlay.innerHTML = `<div class="listening" role="alertdialog" aria-modal="true">
      <h1 class="display">${L('માફ કરશો', 'Sorry')}</h1>
      <p class="status" style="font-size:1.5rem">${esc(message)}</p>
      <div class="foot">
        <button class="btn btn-white btn-big btn-block" data-act="talk-again">${icons.mic(26)} ${esc(T('ફરી બોલો', 'Try again'))}</button>
        <button class="btn btn-ghost-white btn-block" data-act="type">${icons.keyboard(22)} ${esc(T('લખીને ઉમેરો', 'Type it instead'))}</button>
        <button class="btn btn-ghost-white btn-block" data-act="close-overlay">${esc(T('બંધ કરો', 'Close'))}</button>
      </div></div>`;
  } else {
    $overlay.innerHTML = '';
  }
}

async function beginTalk() {
  if (rec.active) return;
  if (!canRecord()) { openTypeSheet(T('આ ફોન પર રેકોર્ડિંગ ચાલતું નથી. લખીને ઉમેરો.', 'This phone can’t record here. Type the plan instead.')); return; }
  rec = { active: true, startedAt: Date.now(), mode: 'hold', timer: null, stopping: false };
  showListening('recording');
  try {
    await startRecording();
  } catch (err) {
    rec.active = false;
    showListening('error', T('માઇક્રોફોન વાપરવાની મંજૂરી આપો (ફોનના સેટિંગ્સમાં), અથવા લખીને ઉમેરો.', 'Please allow the microphone (in the phone’s settings), or type the plan instead.'));
    return;
  }
  if (navigator.vibrate) navigator.vibrate(30);
  rec.timer = setInterval(tick, 250);
  animateMeter();
}

function tick() {
  const s = Math.floor((Date.now() - rec.startedAt) / 1000);
  const el = document.getElementById('rec-time');
  if (el) el.textContent = `${Math.floor(s / 60)}:${pad(s % 60)}`;
  if (s >= 60) finishTalk();
}

/** Bars that move with Dad's voice, so he can see the phone is hearing him. */
function animateMeter() {
  const bars = document.querySelectorAll('.meter i');
  if (!rec.active) return;
  const level = micLevel();
  bars.forEach((b, i) => {
    const shape = 1 - Math.abs(i - 4) / 5;
    b.style.transform = `scaleY(${0.15 + Math.min(1, level * 3.2) * shape * (0.75 + Math.random() * 0.25)})`;
  });
  requestAnimationFrame(animateMeter);
}

async function finishTalk() {
  if (!rec.active || rec.stopping) return;
  rec.stopping = true;
  clearInterval(rec.timer);
  if (Date.now() - rec.startedAt < 700) {
    // Too short to be speech: treat it as a tap, and keep listening until "Done".
    rec.mode = 'tap';
    rec.stopping = false;
    rec.timer = setInterval(tick, 250);
    showListening('recording');
    animateMeter();
    return;
  }
  rec.active = false;
  if (navigator.vibrate) navigator.vibrate([20, 40, 20]);
  showListening('working', '');
  try {
    const wav = await stopRecording();
    const result = await api('/api/voice', { method: 'POST', raw: wav });
    gotDraft(result);
  } catch (err) {
    showListening('error', err.message || T('કંઈક ખોટું થયું.', 'Something went wrong.'));
  }
}

function cancelTalk() {
  clearInterval(rec.timer);
  rec.active = false;
  cancelRecording();
  showListening(null);
}

function gotDraft({ text, draft }) {
  S.draft = { ...draft, text };
  showListening(null);
  location.hash = '#/confirm';
  if (location.hash === '#/confirm') render();
  const autoRead = S.settings.autoRead ?? (S.me.id === 'dad');
  if (autoRead && draft.event) setTimeout(() => { const s = spokenText(draft.event); speak(s.text, s.lang); }, 300);
}

function openTypeSheet(message = '') {
  showListening(null);
  $overlay.innerHTML = `<div class="sheet-back" data-act="close-overlay-bg"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="type-title">
    <h2 class="display" id="type-title" style="margin:0;font-size:1.5rem">${L('પ્લાન લખો', 'Type the plan')}</h2>
    ${message ? `<p class="muted" style="margin:0">${esc(message)}</p>` : ''}
    <textarea id="type-text" placeholder="${esc(T('દા.ત. મંગળવારે 3 વાગ્યે ડેન્ટિસ્ટ', 'e.g. Dentist on Tuesday at 3'))}"></textarea>
    <p class="muted" style="margin:0;font-size:0.9rem">${esc(T('કીબોર્ડ પરના માઇકથી પણ બોલી શકો.', 'You can also tap the mic on your keyboard and speak.'))}</p>
    <button class="btn btn-big btn-primary btn-block" data-act="type-go">${esc(T('આગળ', 'Next'))}</button>
    <button class="btn btn-block" data-act="close-overlay">${esc(T('રદ કરો', 'Cancel'))}</button>
  </div></div>`;
  setTimeout(() => document.getElementById('type-text')?.focus(), 50);
}

async function submitTyped() {
  const text = document.getElementById('type-text').value.trim();
  if (!text) return;
  showListening('working', text);
  try {
    gotDraft(await api('/api/understand', { method: 'POST', body: { text } }));
  } catch (err) {
    showListening('error', err.message);
  }
}

// ---------------------------------------------------------------- saving
async function saveEvent(ev, id) {
  const body = {
    owner: ev.owner, title_en: ev.title_en, title_gu: ev.title_gu, all_day: !!ev.all_day, start: ev.start, end: ev.end,
    repeat: ev.repeat, reminder_min: ev.reminder_min, location: ev.location || '', notes: ev.notes || ''
  };
  const { event } = id ? await api(`/api/events/${id}`, { method: 'PUT', body }) : await api('/api/events', { method: 'POST', body });
  S.events.set(event.id, event);
  saveCache();
  return event;
}

async function deleteEvent(id) {
  await api(`/api/events/${id}`, { method: 'DELETE' });
  const ev = S.events.get(id);
  S.events.delete(id);
  saveCache();
  toast(T('પ્લાન કાઢી નાખ્યો', 'Plan deleted'), {
    label: T('પાછું લાવો', 'Undo'),
    run: async () => {
      const { event } = await api(`/api/events/${id}/restore`, { method: 'POST' });
      S.events.set(event.id, event || ev);
      saveCache();
      render();
    }
  });
}

// ---------------------------------------------------------------- notifications & install
function urlB64ToUint8Array(b64) {
  const padding = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** Register this phone for notifications (only once permission has been given). */
async function ensurePushSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !S.config.vapidPublicKey) return false;
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(S.config.vapidPublicKey) });
  await api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() });
  return true;
}

const NOTIFY_HELP_ANDROID = ['ફોનના Settings → Apps → Planner → Notifications માં જઈને ચાલુ કરો, પછી ઍપ ફરી ખોલો.',
  'Open the phone’s Settings → Apps → Planner → Notifications and switch them on, then reopen the app.'];
const NOTIFY_HELP_IOS = ['iPhone ના Settings → Notifications → Planner માં ચાલુ કરો, પછી ઍપ ફરી ખોલો.',
  'Open iPhone Settings → Notifications → Planner and switch them on, then reopen the app.'];
const notifyHelp = () => (/iphone|ipad|ipod/i.test(navigator.userAgent) ? NOTIFY_HELP_IOS : NOTIFY_HELP_ANDROID);

async function turnOnNotifications() {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) { toast(T('પહેલા ઍપ હોમ સ્ક્રીન પર ઉમેરો.', 'Add the app to your Home Screen first.')); return; }
  let perm = Notification.permission;
  if (perm === 'default') {
    // Some phones never show the question (and never answer): stop waiting after 5 seconds.
    perm = await Promise.race([Notification.requestPermission(), new Promise((r) => setTimeout(() => r('no-answer'), 5000))]);
  }
  if (perm !== 'granted') {
    // The phone blocked or skipped the question: say how to allow it instead of doing nothing.
    S.notifyHelp = true;
    location.hash = '#/settings';
    render();
    return;
  }
  try {
    await ensurePushSubscription();
    S.notifyHelp = false;
    toast(T('સૂચનાઓ ચાલુ થઈ', 'Notifications are on'));
  } catch (err) {
    toast(T('સૂચનાઓ ચાલુ ન થઈ: ', 'Couldn’t turn notifications on: ') + err.message);
  }
  render();
}

async function saveSetting(key, value) {
  S.settings = { ...S.settings, [key]: value };
  if (key === S.me.id && S.people[key]) S.people[key] = { ...S.people[key], colour: value };
  // Keep text readable when the background changes between light and dark.
  if (key === 'paper') {
    if (isDark(value)) S.settings.ink = '#F1F2EF';
    else if (S.settings.ink === '#F1F2EF') S.settings.ink = DEFAULTS.ink;
  }
  try { localStorage.setItem('pp_settings', JSON.stringify(S.settings)); } catch { /* ignore */ }
  render();
  try { await api('/api/settings', { method: 'PUT', body: S.settings }); } catch (err) { toast(err.message); }
}

// ---------------------------------------------------------------- events (delegated)
document.addEventListener('pointerdown', (e) => {
  const talk = e.target.closest('[data-talk]');
  if (!talk) return;
  e.preventDefault();
  beginTalk();
});
document.addEventListener('pointerup', () => { if (rec.active && rec.mode === 'hold') finishTalk(); });
document.addEventListener('pointercancel', () => { if (rec.active && rec.mode === 'hold') finishTalk(); });
document.addEventListener('keydown', (e) => {
  const talk = e.target.closest && e.target.closest('[data-talk]');
  if (talk && (e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); rec.mode = 'tap'; beginTalk().then(() => { rec.mode = 'tap'; showListening('recording'); }); }
});
document.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-talk]')) e.preventDefault(); });

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'close-overlay-bg' && e.target !== el) return;
  try {
    switch (act) {
      case 'rec-done': rec.startedAt = Math.min(rec.startedAt, Date.now() - 1000); finishTalk(); break;
      case 'rec-cancel': cancelTalk(); break;
      case 'talk-again': showListening(null); beginTalk().then(() => { rec.mode = 'tap'; showListening('recording'); }); break;
      case 'type': openTypeSheet(); break;
      case 'type-go': submitTyped(); break;
      case 'close-overlay': case 'close-overlay-bg': showListening(null); break;
      case 'speak': { const ev = S.draft?.event || S.draft?.before; if (ev) { const s = spokenText(ev); if (!speak(s.text, s.lang)) toast(T('આ ફોન મોટેથી વાંચી શકતો નથી.', 'This phone can’t read aloud.')); } break; }
      case 'save-draft': {
        el.disabled = true;
        const d = S.draft;
        const saved = await saveEvent(d.event, d.action === 'update' ? d.target_id : null);
        S.draft = null;
        toast(T('સાચવ્યું', 'Saved'));
        location.hash = `#/day/${saved.start.slice(0, 10)}`;
        break;
      }
      case 'confirm-delete': {
        const id = S.draft.target_id;
        S.draft = null;
        location.hash = '#/';
        await deleteEvent(id);
        render();
        break;
      }
      case 'edit-draft': S.form = { ...S.draft.event, id: S.draft.action === 'update' ? S.draft.target_id : null, all_day: !!S.draft.event.all_day }; location.hash = '#/edit/draft'; break;
      case 'who': S.form = { ...readForm(), owner: el.dataset.who }; render(); break;
      case 'toggle-allday': {
        const f = readForm();
        f.all_day = !f.all_day;
        if (f.all_day) { f.start = f.start.slice(0, 10); f.end = f.end.slice(0, 10); }
        else { f.start = `${f.start.slice(0, 10)}T09:00`; f.end = `${f.end.slice(0, 10)}T10:00`; }
        S.form = f; render(); break;
      }
      case 'save-form': {
        const f = readForm();
        const errBox = document.getElementById('form-error');
        if (!f.title_en && !f.title_gu) { errBox.textContent = T('પ્લાનનું નામ લખો.', 'Give the plan a name.'); return; }
        try {
          const saved = await saveEvent(f, f.id);
          S.form = null;
          toast(T('સાચવ્યું', 'Saved'));
          location.hash = `#/day/${saved.start.slice(0, 10)}`;
        } catch (err) { errBox.textContent = err.message; }
        break;
      }
      case 'cancel-edit': S.form = null; history.length > 1 ? history.back() : (location.hash = '#/'); break;
      case 'ask-delete': {
        document.getElementById('delete-area').innerHTML = `<p style="font-weight:600;text-align:center">${esc(T('ખાતરી છે?', 'Are you sure?'))}</p>
          <div class="stack"><button type="button" class="btn btn-block" style="border-color:var(--danger);color:var(--danger)" data-act="do-delete">${esc(T('હા, કાઢી નાખો', 'Yes, delete it'))}</button>
          <button type="button" class="btn btn-quiet btn-block" data-act="keep">${esc(T('ના, રાખો', 'No, keep it'))}</button></div>`;
        break;
      }
      case 'keep': render(); break;
      case 'do-delete': { const id = S.form.id; S.form = null; location.hash = '#/'; await deleteEvent(id); render(); break; }
      case 'new-at': location.hash = `#/new?date=${el.dataset.day}&time=${el.dataset.time}`; break;
      case 'new-on': location.hash = `#/new?date=${el.dataset.day}`; break;
      case 'pick-day': { const day = el.dataset.day; S.picked[day.slice(0, 7)] = day; render(); break; }
      case 'set': {
        const key = el.dataset.key;
        const val = key === 'size' ? Number(el.dataset.val) : el.dataset.val;
        await saveSetting(key, val);
        break;
      }
      case 'toggle-read': await saveSetting('autoRead', !(S.settings.autoRead ?? (S.me.id === 'dad'))); break;
      case 'notify-on': await turnOnNotifications(); break;
      case 'notify-test': { const { sent } = await api('/api/push/test', { method: 'POST' }); toast(sent ? T('મોકલ્યું', 'Sent') : T('મોકલી શકાયું નહીં. ફરી ચાલુ કરો.', 'Couldn’t send. Try turning notifications on again.')); break; }
      case 'install': if (S.installEvent) { S.installEvent.prompt(); await S.installEvent.userChoice; S.installEvent = null; render(); } break;
      case 'copy-feed': await navigator.clipboard.writeText(S.me.feedUrl); toast(T('કૉપિ થયું', 'Copied')); break;
      case 'google-off': await api('/api/google/disconnect', { method: 'POST' }); S.me.google = false; render(); break;
      default: break;
    }
  } catch (err) {
    toast(err.message || String(err));
    if (el) el.disabled = false;
  }
});

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvent = e; if (!route().parts.length || route().parts[0] === 'settings') render(); });
window.addEventListener('hashchange', render);

// ---------------------------------------------------------------- start
function readToken() {
  // Setup links look like https://…/#join=SECRET. iPhones keep the secret in ?k= so the Home Screen app keeps it too.
  const hash = location.hash;
  const url = new URL(location.href);
  let token = null;
  if (hash.startsWith('#join=')) token = hash.slice(6);
  else if (url.searchParams.get('k')) token = url.searchParams.get('k');
  if (token && /^[A-Za-z0-9_-]{16,80}$/.test(token)) {
    try { localStorage.setItem('pp_token', token); } catch { /* ignore */ }
    history.replaceState(null, '', `/?k=${token}#/`);
    return token;
  }
  try { return localStorage.getItem('pp_token'); } catch { return null; }
}

async function start() {
  S.token = readToken();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (!S.token) { render(); return; }
  document.getElementById('manifest-link').href = `/manifest.webmanifest?k=${encodeURIComponent(S.token)}`;
  try { S.settings = JSON.parse(localStorage.getItem('pp_settings') || '{}'); } catch { S.settings = {}; }
  loadCache();
  try {
    const [config, me] = await Promise.all([api('/api/config'), api('/api/me')]);
    S.config = config;
    S.me = me.me;
    S.people = me.people;
    S.settings = { ...S.me.settings };
    try { localStorage.setItem('pp_settings', JSON.stringify(S.settings)); } catch { /* ignore */ }
    render();
    await refreshAll();
    render();
    loadHolidays().then(render);
    if ('Notification' in window && Notification.permission === 'granted') ensurePushSubscription().catch(() => {});
  } catch (err) {
    if (err.status === 401) {
      try { localStorage.removeItem('pp_token'); } catch { /* ignore */ }
      S.token = null;
      render();
      return;
    }
    // Offline: show what we saved last time.
    const cached = localStorage.getItem('pp_me');
    if (cached) { const me = JSON.parse(cached); S.me = me.me; S.people = me.people; render(); }
    toast(err.message);
    return;
  }
  try { localStorage.setItem('pp_me', JSON.stringify({ me: S.me, people: S.people })); } catch { /* ignore */ }
  // Keep the screen fresh when the app comes back to the front.
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && !rec.active && !route().parts.includes('edit') && !route().parts.includes('new')) {
      try { await refreshAll(); render(); } catch { /* offline */ }
    }
  });
}

start();
