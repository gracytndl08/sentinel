import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.SENTINEL_DB_PATH || path.join(DATA, 'sentinel.db');
if (DB_PATH !== ':memory:') fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

// Tests can use SQLite's in-memory database without opening the operator's local store.
// Production keeps the existing project-local location unless explicitly configured.
export const db = new Database(DB_PATH);
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS screenings (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  checkpoint TEXT,
  officer TEXT,
  doc_type TEXT,
  doc_file TEXT,
  live_file TEXT,
  ela_file TEXT,
  face_file TEXT,
  full_name TEXT,
  document_number TEXT,
  nationality TEXT,
  dob TEXT,
  expiry TEXT,
  risk_score INTEGER,
  risk_band TEXT,
  decision TEXT,
  face_similarity REAL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS watchlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_type TEXT NOT NULL,
  full_name TEXT,
  document_number TEXT,
  dob TEXT,
  nationality TEXT,
  reason TEXT,
  reference TEXT,
  authority TEXT,
  added_at TEXT
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  actor TEXT,
  action TEXT,
  subject TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_scr_created ON screenings(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scr_doc ON screenings(document_number);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'officer'
    CHECK (role IN ('admin', 'officer')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  disabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  csrf_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_expiry
  ON sessions(expires_at);

CREATE INDEX IF NOT EXISTS idx_sessions_user
  ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  attempt_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
`);

const seed = [
  ['STOLEN', 'MARCO DELACROIX', 'X4471902', '1986-03-14', 'FRA', 'Blank passport booklet reported stolen from issuing office, Lyon.', 'SLTD/FR/2023-88141', 'Interpol SLTD'],
  ['INTERPOL', 'RAHUL S MENON', 'Z8842019', '1979-11-02', 'IND', 'Red notice — trafficking in forged travel documents.', 'RN/2024/00913', 'Interpol'],
  ['WATCH', 'ANNA KOVALENKO', 'P1123456', '1994-06-21', 'UKR', 'Subject of ongoing immigration fraud investigation.', 'NWL/IM/5521', 'National Watchlist'],
  ['OVERSTAY', 'JOHN MICHAEL SMITH', 'B7749210', '1990-01-30', 'USA', 'Previous overstay of 214 days on visitor visa.', 'OS/2022/40118', 'Immigration Bureau'],
  ['STOLEN', 'LI WEI CHEN', 'E44120987', '1988-09-09', 'CHN', 'Document reported lost by holder; presented twice at two checkpoints.', 'SLTD/CN/2021-33027', 'Interpol SLTD'],
  ['STOLEN', 'VIKTOR ANDREEV', 'RU7741023', '1981-02-17', 'RUS', 'Booklet reported stolen in transit from the personalisation centre.', 'SLTD/RU/2024-11902', 'Interpol SLTD'],
  ['DENIED', 'AHMED BEN YOUSSEF', 'TN9930147', '1983-04-25', 'TUN', 'Entry refused twice in the last 12 months — insufficient means of support.', 'DEN/2025/2210', 'Border Force'],
];
if (db.prepare('SELECT COUNT(*) c FROM watchlist').get().c === 0) {
  const ins = db.prepare(`INSERT INTO watchlist
    (list_type, full_name, document_number, dob, nationality, reason, reference, authority, added_at)
    VALUES (?,?,?,?,?,?,?,?,datetime('now'))`);
  const tx = db.transaction((rows) => rows.forEach((r) => ins.run(...r)));
  tx(seed);
}

export function getWatchlist() {
  return db.prepare('SELECT * FROM watchlist').all();
}
export function logAudit(actor, action, subject, detail) {
  db.prepare('INSERT INTO audit (ts, actor, action, subject, detail) VALUES (?,?,?,?,?)')
    .run(new Date().toISOString(), actor || 'system', action, subject || '', detail || '');
}
