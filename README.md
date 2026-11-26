# Punjani Planner

A shared, voice-first family calendar for Dad (Android) and Hersh (iPhone).
Hold the button, say the plan in Gujarati, English or a mix, check it, save it. The other person gets a notification,
and the plan appears in both phones' normal calendars.

- **Free to run:** Cloudflare Workers + D1 + Workers AI (Whisper for speech, an open model for understanding).
  Optional Claude Haiku via `ANTHROPIC_API_KEY`.
- **Phone app:** a web app you add to the Home Screen. Plain HTML/CSS/JS, no build step, works offline for viewing.
- **Languages:** Gujarati, English, or both, per person. Plans are stored with both names.
- **Calendar features:** day, week, month and list views; all-day and multi-day plans; start and end times; repeats; reminders;
  place (opens Maps); notes; shared "both" plans; search; UK bank holidays; undo delete.
- **Your normal calendars:** two-way Google Calendar sync, or a view-only subscribe link (.ics).
- **Looks:** choose background, text colour, each person's colour, text size and dark mode.

Setup: see [SETUP.md](SETUP.md).

## Tests

- `npm test`: unit tests for dates, repeats, Gujarati/English wording, the calendar feed and Google mapping.
- `npm run test:e2e`: taps through every screen on three phone sizes (Python Playwright, following Anthropic's
  webapp-testing skill), checks voice and typed flows, editing, delete + undo, languages, dark mode and large text,
  and runs the axe-core accessibility scanner. Needs `pip install playwright`.

## Built with

- [PushForge](https://github.com/draphy/pushforge) for notifications from Cloudflare Workers.
- [ical-generator](https://github.com/sebbo2002/ical-generator) for the calendar feed.
- [Hono](https://hono.dev) for the API.
- Workers AI (Whisper large-v3-turbo, Llama 3.3 70B) and, optionally, Claude Haiku through the official Anthropic SDK.
- Reviewed against Cloudflare's official [workers-best-practices](https://github.com/cloudflare/skills) skill:
  logs and traces on, structured logging, no shared request state, constant-time secret checks, an AI rate limit.
- Designed with Anthropic's frontend-design skill. Schedule-X was considered for the calendar views but not used:
  it has no Gujarati and would add about 400 KB for an older phone, so the views are custom (its week view inspired ours).

## Layout

```
public/            the phone app (served as static files)
  js/app.js        screens and behaviour
  js/voice.js      recording (to 16 kHz WAV) and reading aloud
  js/shared/       date maths, repeats and Gujarati/English wording (also used by the server)
src/               the Cloudflare Worker
  index.js         API, calendar feed, Google sign-in, background job
  ai.js            speech-to-text and understanding (Workers AI, or Claude if a key is set)
  google.js        Google Calendar two-way sync
  push.js          notifications (PushForge)
  reminders.js     reminder notifications
migrations/        database tables
tests/             unit tests (npm test)
```
