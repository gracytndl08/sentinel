import { getSession } from './auth.js';

export const SESSION_COOKIE = 'sentinel_session';

export function readCookie(req, name) {
  for (const item of (req.headers.cookie || '').split(';')) {
    const index = item.indexOf('=');
    if (index < 0) continue;
    const key = item.slice(0, index).trim();
    if (key !== name) continue;
    try { return decodeURIComponent(item.slice(index + 1).trim()); }
    catch { return null; }
  }
  return null;
}

export function requireAuth(req, res, next) {
  const token = readCookie(req, SESSION_COOKIE);
  const session = getSession(token);
  if (!session) {
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    return res.status(401).json({ error: 'Authentication required.' });
  }

  req.user = session.user;
  req.csrfToken = session.csrfToken;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const supplied = req.get('X-CSRF-Token');
    if (!supplied || supplied !== session.csrfToken) {
      return res.status(403).json({ error: 'Invalid CSRF token.' });
    }
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator access required.' });
  }
  next();
}
