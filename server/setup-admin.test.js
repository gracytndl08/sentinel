import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';

const directory = await mkdtemp(path.join(os.tmpdir(), 'sentinel-admin-test-'));
process.env.SENTINEL_DB_PATH = path.join(directory, 'isolated.db');
let testDb;

try {
  const oldDb = new Database(process.env.SENTINEL_DB_PATH);
  oldDb.pragma('foreign_keys = ON');
  oldDb.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at TEXT NOT NULL,
      disabled INTEGER NOT NULL
    );
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      csrf_token TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX idx_sessions_token ON sessions(token_hash);
    CREATE INDEX idx_sessions_expiry ON sessions(expires_at);
  `);
  oldDb.prepare(`INSERT INTO users VALUES (17, 'legacy-test', 'fixture-hash', 'fixture-salt', 'admin', ?, 0)`)
    .run(new Date().toISOString());
  const legacyTokenHash = crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex');
  oldDb.prepare('INSERT INTO sessions VALUES (?, 17, ?, ?, ?)')
    .run(legacyTokenHash, 'fixture-csrf-value', Date.now() + 60_000, new Date().toISOString());
  oldDb.close();

  const { db } = await import('./db.js');
  testDb = db;
  const { createFirstAdmin } = await import('./setup-admin.js');
  const { verifyPassword, createSession, getSession, deleteSession } = await import('./auth.js');
  const { migrateSessions } = await import('./db.js');

  const archived = db.prepare('SELECT COUNT(*) AS count FROM sessions_legacy_auth_v1').get().count;
  assert.equal(archived, 1);
  assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM sessions_legacy_auth_v1
    WHERE user_id = 17 AND token_hash = ? AND csrf_token = ?`).get(legacyTokenHash, 'fixture-csrf-value').count, 1);
  assert.equal(db.prepare('PRAGMA foreign_key_check(sessions_legacy_auth_v1)').all().length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count, 0);
  assert.ok(db.prepare('PRAGMA foreign_key_list(sessions_legacy_auth_v1)').all()
    .some((fk) => fk.table === 'users' && fk.from === 'user_id'));
  assert.ok(db.prepare('PRAGMA foreign_key_list(sessions)').all()
    .some((fk) => fk.table === 'officers' && fk.from === 'officer_id'));

  migrateSessions(db);
  migrateSessions(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions_legacy_auth_v1').get().count, 1);

  const email = 'setup-test@example.invalid';
  const password = crypto.randomBytes(32).toString('base64url');

  await createFirstAdmin(email, password);
  const admin = db.prepare("SELECT id, email, password_hash, role, active FROM officers WHERE role = 'admin'").get();
  assert.equal(admin.email, email);
  assert.equal(admin.role, 'admin');
  assert.equal(admin.active, 1);
  assert.equal(await verifyPassword(password, admin.password_hash), true);
  assert.equal(await verifyPassword(crypto.randomBytes(32).toString('base64url'), admin.password_hash), false);
  const session = createSession(admin.id);
  assert.equal(getSession(session.token).email, email);
  deleteSession(session.token);
  assert.equal(getSession(session.token), null);
  await assert.rejects(createFirstAdmin('another@example.invalid', password), /already complete/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM officers WHERE role = 'admin'").get().count, 1);
  console.log('Isolated session migration (twice), admin login session, and logout checks passed.');
} finally {
  if (testDb?.open) testDb.close();
  await rm(directory, { recursive: true, force: true });
}
