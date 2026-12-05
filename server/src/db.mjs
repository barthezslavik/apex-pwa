// SQLite storage (node:sqlite, built into Node >= 22.13).
// GHL stays the source of truth for contacts, deals, tasks and bookings (spec section 7);
// here we keep the event journal, sessions, call summaries, consents and ID mapping.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, role TEXT DEFAULT 'sales',
  active INTEGER NOT NULL DEFAULT 1, ghl_user_id TEXT, google_refresh TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, verifier TEXT NOT NULL, return_to TEXT, created_at INTEGER NOT NULL);
-- every touch, consent and system action (spec: "журнал касаний и согласий")
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, kind TEXT NOT NULL, contact_id TEXT, user_id INTEGER, data TEXT
);
-- GHL can deliver the same webhook twice (spec section 8)
CREATE TABLE IF NOT EXISTS webhook_seen (key TEXT PRIMARY KEY, ts INTEGER NOT NULL);
-- our IDs <-> GHL IDs (spec section 7)
CREATE TABLE IF NOT EXISTS id_map (apex_id TEXT PRIMARY KEY, kind TEXT NOT NULL, ghl_id TEXT NOT NULL, UNIQUE(kind, ghl_id));
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY, ghl_message_id TEXT UNIQUE, contact_id TEXT, phone TEXT, direction TEXT NOT NULL,
  ts INTEGER NOT NULL, duration INTEGER DEFAULT 0, status TEXT, has_recording INTEGER DEFAULT 0,
  source TEXT DEFAULT 'ghl', summary TEXT, outcome TEXT, next_step TEXT, next_due TEXT,
  ai_json TEXT, processed_at INTEGER, confirmed_at INTEGER, note TEXT
);
CREATE TABLE IF NOT EXISTS sms_drafts (contact_id TEXT PRIMARY KEY, drafts TEXT NOT NULL, for_message_id TEXT, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS opt_outs (contact_id TEXT PRIMARY KEY, ts INTEGER NOT NULL, source TEXT);
CREATE TABLE IF NOT EXISTS scheduled_sms (
  id INTEGER PRIMARY KEY, contact_id TEXT NOT NULL, body TEXT NOT NULL, due INTEGER NOT NULL,
  created_by INTEGER, status TEXT NOT NULL DEFAULT 'pending', reason TEXT
);
CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL, sub TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, key TEXT NOT NULL, due INTEGER NOT NULL,
  title TEXT, body TEXT, url TEXT, status TEXT NOT NULL DEFAULT 'pending', UNIQUE(user_id, key)
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, run_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', error TEXT
);
CREATE TABLE IF NOT EXISTS local_tasks (
  id TEXT PRIMARY KEY, contact_id TEXT, title TEXT NOT NULL, due TEXT, owner TEXT, done INTEGER DEFAULT 0, ghl_task_id TEXT, ts INTEGER
);
`;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

export function journal(db, kind, { contactId = null, userId = null, ...data } = {}) {
  db.prepare('INSERT INTO journal (ts, kind, contact_id, user_id, data) VALUES (?, ?, ?, ?, ?)')
    .run(Date.now(), kind, contactId, userId, JSON.stringify(data));
}

// Returns true the first time a key is seen, false for duplicates.
export function firstSeen(db, key) {
  const r = db.prepare('INSERT OR IGNORE INTO webhook_seen (key, ts) VALUES (?, ?)').run(key, Date.now());
  return r.changes === 1;
}

export function mapId(db, kind, ghlId) {
  const row = db.prepare('SELECT apex_id FROM id_map WHERE kind = ? AND ghl_id = ?').get(kind, ghlId);
  if (row) return row.apex_id;
  const apexId = kind[0] + '_' + Math.random().toString(36).slice(2, 10);
  db.prepare('INSERT INTO id_map (apex_id, kind, ghl_id) VALUES (?, ?, ?)').run(apexId, kind, ghlId);
  return apexId;
}

export function enqueue(db, kind, payload, delayMs = 0) {
  db.prepare('INSERT INTO jobs (kind, payload, run_at) VALUES (?, ?, ?)').run(kind, JSON.stringify(payload), Date.now() + delayMs);
}
