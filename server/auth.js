
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './db.js';

const scrypt = promisify(crypto.scrypt);

const SESSION_DURATION = 8 * 60 * 60 * 1000; // 8 hours
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function createUser(username, password, role = 'officer') {
  if (typeof username !== 'string' ||
      !/^[a-zA-Z0-9._-]{3,32}$/.test(username.trim())) {
    throw new Error('Username must be 3-32 characters using letters, numbers, dots, underscores or hyphens.');
  }

  if (typeof password !== 'string' ||
      password.length < PASSWORD_MIN_LENGTH ||
      password.length > PASSWORD_MAX_LENGTH) {
    throw new Error('Password must be between 12 and 128 characters.');
  }

  if (!['admin', 'officer'].includes(role)) {
    throw new Error('Invalid user role.');
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = await scrypt(password, salt, 64);

  const result = db.prepare(`
    INSERT INTO users (username, password_hash, password_salt, role)
    VALUES (?, ?, ?, ?)
  `).run(
    username.trim(),
    passwordHash.toString('hex'),
    salt,
    role
  );

  return {
    id: Number(result.lastInsertRowid),
    username: username.trim(),
    role
  };
}

export async function verifyCredentials(username, password) {
  if (typeof username !== 'string' ||
      typeof password !== 'string' ||
      password.length > PASSWORD_MAX_LENGTH) {
    return null;
  }

  const user = db.prepare(`
    SELECT id, username, password_hash, password_salt, role, disabled
    FROM users
    WHERE username = ? COLLATE NOCASE
  `).get(username.trim());

  if (!user || user.disabled) return null;

  const suppliedHash = await scrypt(password, user.password_salt, 64);
  const storedHash = Buffer.from(user.password_hash, 'hex');

  if (storedHash.length !== suppliedHash.length ||
      !crypto.timingSafeEqual(storedHash, suppliedHash)) {
    return null;
  }

  return {
    id: user.id,
    username: user.username,
    role: user.role
  };
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_DURATION;

  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(hashToken(token), userId, csrfToken, expiresAt);

  return { token, csrfToken, expiresAt };
}

export function getSession(token) {
  if (typeof token !== 'string' || token.length > 200) {
    return null;
  }

  const session = db.prepare(`
    SELECT
      sessions.token_hash,
      sessions.csrf_token,
      sessions.expires_at,
      users.id,
      users.username,
      users.role,
      users.disabled
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
  `).get(hashToken(token));

  if (!session) return null;

  if (session.expires_at <= Date.now() || session.disabled) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?')
      .run(hashToken(token));
    return null;
  }

  return {
    user: {
      id: session.id,
      username: session.username,
      role: session.role
    },
    csrfToken: session.csrf_token,
    expiresAt: session.expires_at
  };
}

export function revokeSession(token) {
  if (typeof token !== 'string' || token.length > 200) return;

  db.prepare('DELETE FROM sessions WHERE token_hash = ?')
    .run(hashToken(token));
}

export function cleanupExpiredSessions() {
  const now = Date.now();
  const sessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes;
  db.prepare('DELETE FROM login_attempts WHERE reset_at <= ?').run(now);
  return sessions;
}

const LOGIN_WINDOW = 15 * 60 * 1000;
const LOGIN_LIMIT = 5;
function loginKey(username, ip) {
  return crypto.createHash('sha256')
    .update(`${String(username || '').trim().toLowerCase()}\0${String(ip || 'unknown')}`)
    .digest('hex');
}

export function recordLoginAttempt(username, ip) {
  const key = loginKey(username, ip);
  const now = Date.now();
  db.prepare(`INSERT INTO login_attempts (attempt_key, count, reset_at) VALUES (?, 1, ?)
    ON CONFLICT(attempt_key) DO UPDATE SET
      count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
      reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END`)
    .run(key, now + LOGIN_WINDOW, now, now);
  const row = db.prepare('SELECT count, reset_at FROM login_attempts WHERE attempt_key = ?').get(key);
  return { allowed: row.count <= LOGIN_LIMIT, remaining: Math.max(0, LOGIN_LIMIT - row.count), resetAt: row.reset_at };
}

export function clearLoginThrottle(username, ip) {
  db.prepare('DELETE FROM login_attempts WHERE attempt_key = ?').run(loginKey(username, ip));
}

export async function bootstrapAdminFromEnv() {
  const existingUsers = db.prepare(
    'SELECT COUNT(*) AS count FROM users'
  ).get().count;

  if (existingUsers > 0) {
    return { created: false, reason: 'Users already exist.' };
  }

  const username = process.env.SENTINEL_ADMIN_USER;
  const password = process.env.SENTINEL_ADMIN_PASSWORD;

  if (!username || !password) {
    return {
      created: false,
      reason: 'Admin setup credentials were not provided.'
    };
  }

  const admin = await createUser(username, password, 'admin');

  return {
    created: true,
    username: admin.username
  };
}
