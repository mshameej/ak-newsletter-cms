'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const config = require('./config');

for (const d of [config.dataDir, config.uploadDir, config.outboxDir]) fs.mkdirSync(d, { recursive: true });

const db = new DatabaseSync(path.join(config.dataDir, 'cms.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','publisher','editor')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  year INTEGER NOT NULL,
  quarter INTEGER NOT NULL CHECK (quarter BETWEEN 1 AND 4),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  hero_image TEXT NOT NULL DEFAULT '',
  intro_html TEXT NOT NULL DEFAULT '',
  sections_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','published')),
  created_by INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  published_at TEXT,
  published_by INTEGER REFERENCES users(id),
  UNIQUE (year, quarter)
);
CREATE TABLE IF NOT EXISTS recipients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('test','publish')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','done','failed')),
  total INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  sent_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Columns added after the first release: add them to existing databases.
const issueCols = db.prepare('PRAGMA table_info(issues)').all().map((c) => c.name);
for (const [col, def] of [['pdf_url', "TEXT NOT NULL DEFAULT ''"], ['pdf_name', "TEXT NOT NULL DEFAULT ''"],
  ['pdf_size', 'INTEGER NOT NULL DEFAULT 0'], ['pdf_label', "TEXT NOT NULL DEFAULT ''"],
  ['pdf_pages_json', "TEXT NOT NULL DEFAULT '[]'"]]) {
  if (!issueCols.includes(col)) db.exec(`ALTER TABLE issues ADD COLUMN ${col} ${def}`);
}

const DEFAULT_SETTINGS = {
  newsletter_name: 'AK',
  tagline: 'Our people. Our stories.',
  brand_color: '#A0201F',
  accent_color: '#C9A46B',
  logo_url: '/static/img/ak-logo-white.png',
  from_name: 'AK Communications',
  reply_to: '',
  footer_text: '',
  website_label: 'Visit our website and discover our brands',
  website_url: 'https://www.ak.com.sa',
  facebook_url: '',
  linkedin_url: '',
  instagram_url: '',
  x_url: '',
  contact_email: '',
  company_name: 'Al Abdul Karim',
  company_address: '',
  distribution_mode: 'list', // 'list' = one email to an all-staff distribution list; 'recipients' = individual emails to the recipient table
  distribution_list: 'all-employees@example.com',
};
const insSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

// Databases created by earlier versions still hold the earlier defaults. Move any setting that
// was never customised (still equals an old default) to the current default. Runs once.
const OLD_DEFAULTS = {
  newsletter_name: ['The Quarterly'],
  tagline: ['News and stories from across the company'],
  brand_color: ['#0B5CAD', '#003057', '#1B2A4A'],
  accent_color: ['#F2A900', '#007C89', '#F25C3B'],
  from_name: ['Internal Communications'],
  logo_url: ['', '/static/img/ak-logo.png'],
  footer_text: [
    'This newsletter is sent to all employees. For questions or story ideas, contact Internal Communications.',
    'This newsletter is sent to all employees. For questions or story ideas, contact AK Communications.',
  ],
};
const DEFAULTS_VERSION = '3';
const ver = db.prepare("SELECT value FROM settings WHERE key = 'defaults_version'").get();
if (!ver || ver.value !== DEFAULTS_VERSION) {
  const get = db.prepare('SELECT value FROM settings WHERE key = ?');
  const set = db.prepare('UPDATE settings SET value = ? WHERE key = ?');
  for (const [k, olds] of Object.entries(OLD_DEFAULTS)) {
    const cur = get.get(k);
    if (cur && olds.some((o) => o.toLowerCase() === cur.value.toLowerCase())) set.run(DEFAULT_SETTINGS[k], k);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('defaults_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(DEFAULTS_VERSION);
}

// Seed the first admin.
if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) {
  db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)')
    .run('Administrator', config.admin.email, bcrypt.hashSync(config.admin.password, 10), 'admin');
  console.log(`[setup] Created admin user ${config.admin.email}. Change its password after first login.`);
}

function getSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}
function saveSettings(obj) {
  const st = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (obj[k] !== undefined) st.run(k, String(obj[k]));
}

function parseIssue(row) {
  if (!row) return null;
  let sections = [];
  try { sections = JSON.parse(row.sections_json || '[]'); } catch { sections = []; }
  let pdf_pages = [];
  try { pdf_pages = JSON.parse(row.pdf_pages_json || '[]'); } catch { pdf_pages = []; }
  return { ...row, sections, pdf_pages };
}

module.exports = { db, getSettings, saveSettings, parseIssue, DEFAULT_SETTINGS };
