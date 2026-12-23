
import crypto from 'crypto';
import { promisify } from 'util';
import { db } from './db.js';

const scrypt = promisify(crypto.scrypt);

const SESSION_DURATION = 8 * 60 * 60 * 1000; // 8 hours

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);

  return `${salt}:${key.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  const [salt, keyHex] = storedHash.split(':');

  if (!salt || !keyHex) return false;

  const storedKey = Buffer.from(keyHex, 'hex');
  const suppliedKey = await scrypt(password, salt, 64);

  return storedKey.length === suppliedKey.length &&
    crypto.timingSafeEqual(storedKey, suppliedKey);
}

export function createSession(officerId) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  const now = Date.now();
  const expiresAt = new Date(now + SESSION_DURATION).toISOString();

  db.prepare(`
    INSERT INTO sessions (officer_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(officerId, tokenHash, expiresAt, new Date(now).toISOString());

  return { token, expiresAt };
}

export function getSession(token) {
  if (!token || typeof token !== 'string') return null;

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  const session = db.prepare(`
    SELECT officers.id, officers.name, officers.email, officers.role
    FROM sessions
    JOIN officers ON officers.id = sessions.officer_id
    WHERE sessions.token_hash = ?
      AND sessions.expires_at > ?
      AND officers.active = 1
  `).get(tokenHash, new Date().toISOString());

  return session || null;
}

export function deleteSession(token) {
  if (!token || typeof token !== 'string') return;

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  db.prepare('DELETE FROM sessions WHERE token_hash = ?')
    .run(tokenHash);
}


export function requireAuth(req, res, next) {
  const cookies = req.headers.cookie || '';

  const sessionCookie = cookies
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('sentinel_session='));

  const token = sessionCookie
    ? decodeURIComponent(sessionCookie.slice('sentinel_session='.length))
    : null;

  const officer = getSession(token);

  if (!officer) {
    return res.status(401).json({
      error: 'Authentication required. Please sign in.'
    });
  }

  req.officer = officer;
  next();
}
