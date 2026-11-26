-- Punjani Planner database

CREATE TABLE users (
  id TEXT PRIMARY KEY,               -- 'dad' or 'hersh'
  name_en TEXT NOT NULL,
  name_gu TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,        -- secret in each person's setup link
  feed_token TEXT NOT NULL UNIQUE,   -- secret in the calendar subscribe link
  settings TEXT NOT NULL DEFAULT '{}',
  google_refresh TEXT,
  google_calendar_id TEXT,
  google_sync_token TEXT
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL CHECK (owner IN ('dad', 'hersh', 'both')),
  title_en TEXT NOT NULL DEFAULT '',
  title_gu TEXT NOT NULL DEFAULT '',
  all_day INTEGER NOT NULL DEFAULT 0,
  start TEXT NOT NULL,               -- 'YYYY-MM-DDTHH:MM' (UK time) or 'YYYY-MM-DD' when all day
  "end" TEXT NOT NULL,               -- same format; for all-day plans this is the last day (inclusive)
  repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  reminder_min INTEGER,              -- minutes before; NULL = no reminder
  location TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX events_start ON events (start);

CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE sent_reminders (
  event_id TEXT NOT NULL,
  occurrence TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (event_id, occurrence, user_id)
);

CREATE TABLE google_map (
  event_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  google_id TEXT NOT NULL,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX google_map_gid ON google_map (user_id, google_id);
