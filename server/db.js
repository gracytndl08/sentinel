import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA, { recursive: true });

export const db = new Database(process.env.SENTINEL_DB_PATH || path.join(DATA, 'sentinel.db'));
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');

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

// ------------------------------------------------ AUTHENTICATION

db.exec(`
CREATE TABLE IF NOT EXISTS officers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'officer',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  officer_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (officer_id) REFERENCES officers(id) ON DELETE CASCADE
);
`);

function sessionSchemaIsCurrent(database) {
  const columns = database.prepare('PRAGMA table_info(sessions)').all();
  if (!columns.length) return false;
  const byName = new Map(columns.map((column) => [column.name, column]));
  const required = ['id', 'officer_id', 'token_hash', 'expires_at', 'created_at'];
  if (required.some((name) => !byName.has(name))) return false;
  if (!byName.get('officer_id').notnull || !byName.get('token_hash').notnull ||
      !byName.get('expires_at').notnull || !byName.get('created_at').notnull) return false;
  if (columns.some((column) => column.notnull && !required.includes(column.name))) return false;
  return database.prepare('PRAGMA foreign_key_list(sessions)').all()
    .some((fk) => fk.from === 'officer_id' && fk.table === 'officers' && fk.to === 'id' && fk.on_delete === 'CASCADE');
}

function createCurrentSessionsTable(database) {
  database.exec(`CREATE TABLE sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    officer_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (officer_id) REFERENCES officers(id) ON DELETE CASCADE
  )`);
}

export function migrateSessions(database = db) {
  const migrate = database.transaction(() => {
    const columns = database.prepare('PRAGMA table_info(sessions)').all();
    if (!columns.length) {
      createCurrentSessionsTable(database);
    } else if (!sessionSchemaIsCurrent(database)) {
      const archive = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions_legacy_auth_v1'").get();
      if (archive) throw new Error('Legacy sessions archive already exists; refusing to replace session data.');
      database.exec('ALTER TABLE sessions RENAME TO sessions_legacy_auth_v1');
      createCurrentSessionsTable(database);
    }
  });
  migrate();
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_sessions_token_v2 ON sessions(token_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_expiry_v2 ON sessions(expires_at);
  `);
}

migrateSessions(db);
