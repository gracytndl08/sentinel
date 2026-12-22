import test from 'node:test';
import assert from 'node:assert/strict';

// Each test process gets an isolated in-memory SQLite database. Never open data/sentinel.db.
process.env.SENTINEL_DB_PATH = ':memory:';
const auth = await import('../server/auth.js');
const { db } = await import('../server/db.js');
const { SESSION_COOKIE, requireAuth, requireAdmin } = await import('../server/middleware.js');

function mockResponse() {
  return {
    statusCode: 200, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('creates and verifies an admin account without exposing password material', async () => {
  const user = await auth.createUser('Test.Admin', 'long test password 123', 'admin');
  assert.equal(user.role, 'admin');
  assert.deepEqual(await auth.verifyCredentials('test.admin', 'long test password 123'), {
    id: user.id, username: 'Test.Admin', role: 'admin',
  });
  assert.equal(await auth.verifyCredentials('Test.Admin', 'incorrect password'), null);
  assert.equal(Object.hasOwn(user, 'password'), false);
});

test('rejects invalid passwords and roles', async () => {
  await assert.rejects(auth.createUser('Officer1', 'short', 'officer'));
  await assert.rejects(auth.createUser('Officer2', 'long test password 123', 'superuser'));
});

test('session token is revocable and expired sessions are rejected', async () => {
  const user = await auth.createUser('Session.User', 'long test password 123', 'officer');
  const session = auth.createSession(user.id);
  assert.equal(auth.getSession(session.token).user.username, user.username);

  db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
    .run(Date.now() - 1, (await import('node:crypto')).default.createHash('sha256').update(session.token).digest('hex'));
  assert.equal(auth.getSession(session.token), null);

  const nextSession = auth.createSession(user.id);
  auth.revokeSession(nextSession.token);
  assert.equal(auth.getSession(nextSession.token), null);
});

test('login throttling survives process memory and isolates users sharing an IP', () => {
  for (let attempt = 1; attempt <= 5; attempt++) {
    assert.equal(auth.recordLoginAttempt('Officer.One', '192.0.2.10').allowed, true);
  }
  assert.equal(auth.recordLoginAttempt('Officer.One', '192.0.2.10').allowed, false);
  assert.equal(auth.recordLoginAttempt('Officer.Two', '192.0.2.10').allowed, true);
  auth.clearLoginThrottle('Officer.One', '192.0.2.10');
  assert.equal(auth.recordLoginAttempt('Officer.One', '192.0.2.10').allowed, true);
});

test('authentication middleware blocks anonymous requests and enforces CSRF on writes', async () => {
  let nextCalls = 0;
  const anonymous = mockResponse();
  requireAuth({ headers: {}, method: 'GET', get: () => null }, anonymous, () => { nextCalls++; });
  assert.equal(anonymous.statusCode, 401);
  assert.equal(nextCalls, 0);

  const user = await auth.createUser('Middleware.User', 'long test password 123', 'officer');
  const session = auth.createSession(user.id);
  const cookie = `${SESSION_COOKIE}=${encodeURIComponent(session.token)}`;
  const denied = mockResponse();
  requireAuth({ headers: { cookie }, method: 'POST', get: () => null }, denied, () => { nextCalls++; });
  assert.equal(denied.statusCode, 403);

  const passed = mockResponse();
  const req = { headers: { cookie }, method: 'POST', get: () => session.csrfToken };
  requireAuth(req, passed, () => { nextCalls++; });
  assert.equal(req.user.role, 'officer');
  assert.equal(nextCalls, 1);
});

test('admin middleware distinguishes officer and administrator permissions', async () => {
  let nextCalls = 0;
  const denied = mockResponse();
  requireAdmin({ user: { role: 'officer' } }, denied, () => { nextCalls++; });
  assert.equal(denied.statusCode, 403);
  requireAdmin({ user: { role: 'admin' } }, mockResponse(), () => { nextCalls++; });
  assert.equal(nextCalls, 1);
});

test('bootstrap does not create an account without explicit environment credentials', async () => {
  const priorUser = process.env.SENTINEL_ADMIN_USER;
  const priorPassword = process.env.SENTINEL_ADMIN_PASSWORD;
  delete process.env.SENTINEL_ADMIN_USER;
  delete process.env.SENTINEL_ADMIN_PASSWORD;
  try {
    // This is the isolated :memory: database created for this test process.
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM users').run();
    const before = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
    const result = await auth.bootstrapAdminFromEnv();
    assert.equal(result.created, false);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, before);
  } finally {
    if (priorUser === undefined) delete process.env.SENTINEL_ADMIN_USER;
    else process.env.SENTINEL_ADMIN_USER = priorUser;
    if (priorPassword === undefined) delete process.env.SENTINEL_ADMIN_PASSWORD;
    else process.env.SENTINEL_ADMIN_PASSWORD = priorPassword;
  }
});
