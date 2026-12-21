import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';

import { db, getWatchlist, logAudit } from './db.js';
import {
  bootstrapAdminFromEnv,
  verifyCredentials,
  createSession,
  getSession,
  revokeSession,
  cleanupExpiredSessions
} from './auth.js';
import { extractFields } from './extract.js';
import { runValidation } from './validate.js';
import { computeRisk, tamperingFindings } from './risk.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const UP = path.join(ROOT, 'uploads');
fs.mkdirSync(UP, { recursive: true });

const app = express();

app.use(express.json({ limit: '2mb' }));


const upload = multer({
  storage: multer.diskStorage({
    destination: UP,
    filename: (_r, file, cb) =>
      cb(null, Date.now() + '-' + crypto.randomBytes(4).toString('hex') + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
});

// ---------------------------------------------------------------- OCR
let workerPromise = null;
async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const w = await createWorker('eng', 1, { cachePath: path.join(ROOT, 'data', 'tessdata') });
      await w.setParameters({ preserve_interword_spaces: '1' });
      return w;
    })();
  }
  return workerPromise;
}

async function preprocess(file) {
  const out = file.replace(/(\.\w+)$/, '_pp.png');
  await sharp(file)
    .rotate()
    .resize({ width: 1800, withoutEnlargement: false, fit: 'inside' })
    .grayscale()
    .normalise()
    .sharpen()
    .png()
    .toFile(out);
  return out;
}

async function ocr(file) {
  const w = await getWorker();
  const pp = await preprocess(file).catch(() => file);
  const t0 = Date.now();
  const { data } = await w.recognize(pp);
  const words = (data.words || []).filter((x) => (x.text || '').trim());
  const boxes = words.slice(0, 400).map((x) => ({
    text: x.text, conf: Math.round(x.confidence),
    x: x.bbox.x0, y: x.bbox.y0, w: x.bbox.x1 - x.bbox.x0, h: x.bbox.y1 - x.bbox.y0,
  }));
  let dims = { width: 0, height: 0 };
  try { const m = await sharp(pp).metadata(); dims = { width: m.width, height: m.height }; } catch {}
  if (pp !== file) fs.promises.unlink(pp).catch(() => {});
  return { text: data.text || '', confidence: Math.round(data.confidence || 0), words: boxes, dims, ms: Date.now() - t0 };
}

// ------------------------------------------------------------ forensics
function forensics(docPath, livePath) {
  return new Promise((resolve) => {
    execFile('python', [path.join(__dirname, 'engine', 'analyze.py'), docPath, livePath || '-', UP],
      { maxBuffer: 32 * 1024 * 1024, timeout: 120000 }, (err, stdout, stderr) => {
        if (err) return resolve({ error: String(stderr || err).slice(0, 500) });
        try { resolve(JSON.parse(stdout)); } catch (e) { resolve({ error: 'parse: ' + stdout.slice(0, 300) }); }
      });
  });
}

// ------------------------------------------------------------- routes
app.get('/api/health', (_q, r) => r.json({ ok: true, ts: new Date().toISOString() }));
// --------------------------------------------------------- AUTHENTICATION

const SESSION_COOKIE = 'sentinel_session';
const loginAttempts = new Map();

function readCookie(req, name) {
  const cookies = (req.headers.cookie || '').split(';');

  for (const item of cookies) {
    const index = item.indexOf('=');
    if (index < 0) continue;

    const key = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();

    if (key === name) {
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }

  return null;
}

function setSessionCookie(res, token, expiresAt) {
  const maxAge = Math.max(
    0,
    Math.floor((expiresAt - Date.now()) / 1000)
  );

  res.setHeader('Set-Cookie', [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    ...(process.env.NODE_ENV === 'production' ? ['Secure'] : [])
  ].join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', [
    `${SESSION_COOKIE}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Strict',
    'Max-Age=0',
    ...(process.env.NODE_ENV === 'production' ? ['Secure'] : [])
  ].join('; '));
}

function requireAuth(req, res, next) {
  const token = readCookie(req, SESSION_COOKIE);
  const session = getSession(token);

  if (!session) {
    clearSessionCookie(res);
    return res.status(401).json({
      error: 'Authentication required.'
    });
  }

  req.user = session.user;
  req.csrfToken = session.csrfToken;

  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const supplied = req.get('X-CSRF-Token');

    if (!supplied || supplied !== session.csrfToken) {
      return res.status(403).json({
        error: 'Invalid CSRF token.'
      });
    }
  }

  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({
      error: 'Administrator access required.'
    });
  }

  next();
}

// Login
app.post('/api/auth/login', async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();

    const previous = loginAttempts.get(ip) || {
      count: 0,
      resetAt: now + 15 * 60 * 1000
    };

    if (now > previous.resetAt) {
      previous.count = 0;
      previous.resetAt = now + 15 * 60 * 1000;
    }

    if (previous.count >= 5) {
      return res.status(429).json({
        error: 'Too many login attempts. Try again in 15 minutes.'
      });
    }

    const { username, password } = req.body || {};
    const user = await verifyCredentials(username, password);

    if (!user) {
      previous.count += 1;
      loginAttempts.set(ip, previous);

      return res.status(401).json({
        error: 'Invalid username or password.'
      });
    }

    loginAttempts.delete(ip);

    const session = createSession(user.id);

    setSessionCookie(res, session.token, session.expiresAt);

    logAudit(
      user.username,
      'LOGIN',
      user.username,
      'Successful login'
    );

    res.setHeader('Cache-Control', 'no-store');

    res.json({
      ok: true,
      user,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt
    });

  } catch (error) {
    console.error('Login error:', error);

    res.status(500).json({
      error: 'Login failed.'
    });
  }
});

// Check current login
app.get('/api/auth/me', (req, res) => {
  const session = getSession(
    readCookie(req, SESSION_COOKIE)
  );

  res.setHeader('Cache-Control', 'no-store');

  if (!session) {
    return res.json({ user: null });
  }

  res.json({
    user: session.user,
    csrfToken: session.csrfToken,
    expiresAt: session.expiresAt
  });
});

// Logout
app.post('/api/auth/logout', requireAuth, (req, res) => {
  revokeSession(
    readCookie(req, SESSION_COOKIE)
  );

  clearSessionCookie(res);

  logAudit(
    req.user.username,
    'LOGOUT',
    req.user.username,
    'User logged out'
  );

  res.json({ ok: true });
});

// All API routes below this line require authentication.
app.use('/api', requireAuth);

// Restrict watchlist management and record deletion to administrators.
// The route handlers below will be updated to use this middleware.

// Uploaded documents and analysis images require an authenticated session.
app.get('/uploads/:filename', requireAuth, (req, res) => {
  const filename = req.params.filename;

  if (!filename || path.basename(filename) !== filename) {
    return res.status(400).json({ error: 'Invalid filename.' });
  }

  const filePath = path.resolve(UP, filename);

  if (!filePath.startsWith(path.resolve(UP) + path.sep)) {
    return res.status(400).json({ error: 'Invalid file path.' });
  }

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'File not found.' });
  }

  res.sendFile(filePath);
});


app.post('/api/screen', upload.fields([{ name: 'document', maxCount: 1 }, { name: 'live', maxCount: 1 }]),
  async (req, res) => {
    const t0 = Date.now();
    try {
      const doc = req.files?.document?.[0];
      if (!doc) return res.status(400).json({ error: 'No document image supplied.' });
      const live = req.files?.live?.[0];
      const docType = (req.body.docType || 'passport').toLowerCase();
      const checkpoint = req.body.checkpoint || 'BOM-T2-IMM-04';
      const officer = req.user.username;

      const [ocrRes, fx] = await Promise.all([ocr(doc.path), forensics(doc.path, live?.path)]);

      const { fields, sources, mrz, lineCount, allDates } = extractFields(ocrRes.text, docType);
      const wl = getWatchlist();
      const { findings: vFindings, watchlistHits, age } = runValidation(fields, mrz, docType, wl, allDates);
      const tFindings = tamperingFindings(fx);
      const findings = [...vFindings, ...tFindings];

      const risk = computeRisk({
        findings, forensics: fx, ocrConfidence: ocrRes.confidence,
        faceResult: fx.face, docType,
      });

      const id = 'SCR-' + new Date().toISOString().slice(2, 10).replace(/-/g, '') + '-' +
        crypto.randomBytes(3).toString('hex').toUpperCase();

      const payload = {
        id, createdAt: new Date().toISOString(), checkpoint, officer, docType,
        processingMs: Date.now() - t0,
        files: {
          document: '/uploads/' + doc.filename,
          live: live ? '/uploads/' + live.filename : null,
          ela: fx.artifacts?.ela_overlay ? '/uploads/' + fx.artifacts.ela_overlay : null,
          faceCrop: fx.artifacts?.face_crop ? '/uploads/' + fx.artifacts.face_crop : null,
        },
        ocr: { text: ocrRes.text, confidence: ocrRes.confidence, words: ocrRes.words, dims: ocrRes.dims, ms: ocrRes.ms, lines: lineCount },
        fields, sources, age, mrz,
        forensics: fx, findings, watchlistHits, risk,
      };

      db.prepare(`INSERT INTO screenings
        (id, created_at, checkpoint, officer, doc_type, doc_file, live_file, ela_file, face_file,
         full_name, document_number, nationality, dob, expiry, risk_score, risk_band, decision,
         face_similarity, payload)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, payload.createdAt, checkpoint, officer, docType,
          payload.files.document, payload.files.live, payload.files.ela, payload.files.faceCrop,
          fields.fullName || null, fields.documentNumber || null, fields.nationality || null,
          fields.dateOfBirth || null, fields.dateOfExpiry || fields.validUntil || null,
          risk.score, risk.band, risk.decision, fx.face?.similarity ?? null,
          JSON.stringify(payload));

      logAudit(officer, 'SCREEN', id,
        `${docType} · risk ${risk.score} (${risk.band}) · ${findings.filter(f => f.severity !== 'info').length} findings`);

      // repeat-presentation intelligence
      if (fields.documentNumber) {
        const prior = db.prepare(
          'SELECT id, created_at, full_name, checkpoint FROM screenings WHERE document_number = ? AND id != ? ORDER BY created_at DESC LIMIT 5')
          .all(fields.documentNumber, id);
        payload.priorPresentations = prior;
        const names = new Set(prior.map((p) => (p.full_name || '').toUpperCase()).filter(Boolean));
        if (fields.fullName) names.add(fields.fullName.toUpperCase());
        payload.multipleIdentityAlert = names.size > 1 ? [...names] : null;
      }

      res.json(payload);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: e.message });
    }
  });

app.get('/api/screenings', (req, res) => {
  const { q, band, docType, limit = 100 } = req.query;
  let sql = 'SELECT id, created_at, checkpoint, officer, doc_type, full_name, document_number, nationality, risk_score, risk_band, decision, doc_file FROM screenings WHERE 1=1';
  const p = [];
  if (q) { sql += ' AND (full_name LIKE ? OR document_number LIKE ? OR id LIKE ?)'; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (band) { sql += ' AND risk_band = ?'; p.push(band); }
  if (docType) { sql += ' AND doc_type = ?'; p.push(docType); }
  sql += ' ORDER BY created_at DESC LIMIT ?'; p.push(Math.min(+limit || 100, 500));
  res.json(db.prepare(sql).all(...p));
});

app.get('/api/screenings/:id', (req, res) => {
  const row = db.prepare('SELECT payload FROM screenings WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not found' });
  res.json(JSON.parse(row.payload));
});

app.delete('/api/screenings/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM screenings WHERE id = ?').run(req.params.id);
  logAudit(req.user.username, 'DELETE', req.params.id, 'record purged');
  res.json({ ok: true });
});

app.get('/api/stats', (_q, res) => {
  const total = db.prepare('SELECT COUNT(*) c FROM screenings').get().c;
  const bands = db.prepare('SELECT risk_band b, COUNT(*) c FROM screenings GROUP BY risk_band').all();
  const byType = db.prepare('SELECT doc_type t, COUNT(*) c FROM screenings GROUP BY doc_type').all();
  const byNat = db.prepare("SELECT COALESCE(nationality,'—') n, COUNT(*) c FROM screenings GROUP BY n ORDER BY c DESC LIMIT 8").all();
  const recent = db.prepare('SELECT created_at, risk_score FROM screenings ORDER BY created_at DESC LIMIT 40').all();
  const avg = db.prepare('SELECT AVG(risk_score) a FROM screenings').get().a || 0;
  const hits = db.prepare("SELECT COUNT(*) c FROM screenings WHERE risk_band IN ('HIGH')").get().c;
  return res.json({ total, bands, byType, byNat, recent: recent.reverse(), avg: Math.round(avg), highRisk: hits });
});

app.get('/api/watchlist', (_q, res) => res.json(getWatchlist()));
app.post('/api/watchlist', requireAdmin, (req, res) => {
  const b = req.body || {};
  const info = db.prepare(`INSERT INTO watchlist (list_type, full_name, document_number, dob, nationality, reason, reference, authority, added_at)
    VALUES (?,?,?,?,?,?,?,?,datetime('now'))`).run(
    b.list_type || 'WATCH', (b.full_name || '').toUpperCase(), (b.document_number || '').toUpperCase(),
    b.dob || null, (b.nationality || '').toUpperCase(), b.reason || '', b.reference || 'MANUAL', b.authority || 'Local');
    logAudit(req.user.username, 'WATCHLIST_ADD', b.document_number || b.full_name, b.reason);
  res.json({ id: info.lastInsertRowid });
});
app.delete('/api/watchlist/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM watchlist WHERE id = ?').run(req.params.id);
  logAudit(req.user.username, 'WATCHLIST_REMOVE', req.params.id, '');
  res.json({ ok: true });
});

app.get('/api/audit', requireAdmin, (req, res) =>
  res.json(db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 200').all()));


const ALLOWED_DECISIONS = new Set([
  'ADMITTED',
  'SECONDARY INSPECTION',
  'REFUSED',
  'DOCUMENT SEIZED'
]);

app.post('/api/decision', (req, res) => {
  const { id, action, note } = req.body || {};
  const officer = req.user.username;

  if (typeof id !== 'string' || !id.trim()) {
    return res.status(400).json({ error: 'A valid screening ID is required.' });
  }

  if (typeof action !== 'string' || !ALLOWED_DECISIONS.has(action)) {
    return res.status(400).json({ error: 'Invalid decision action.' });
  }

  if (note !== undefined && (typeof note !== 'string' || note.length > 1000)) {
    return res.status(400).json({ error: 'Note must be text up to 1000 characters.' });
  }

  const row = db.prepare(
    'SELECT payload FROM screenings WHERE id = ?'
  ).get(id);

  if (!row) {
    return res.status(404).json({ error: 'Screening record not found.' });
  }

  const p = JSON.parse(row.payload);

  const decision = {
    action,
    officer,
    note: (note || '').trim(),
    ts: new Date().toISOString()
  };

  p.officerDecision = decision;

  db.prepare(
    'UPDATE screenings SET payload = ?, decision = ? WHERE id = ?'
  ).run(JSON.stringify(p), action, id);

  logAudit(
    officer,
    'DECISION',
    id,
    `${action}${decision.note ? ' — ' + decision.note : ''}`
  );

  res.json({ ok: true, decision });
});
//server built client

// serve built client
const dist = path.join(ROOT, 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api|\/uploads).*/, (_q, r) => r.sendFile(path.join(dist, 'index.html')));
}


const PORT = process.env.PORT || 4000;

async function startServer() {
  try {
    const result = await bootstrapAdminFromEnv();

    if (result.created) {
      console.log(`[sentinel] Initial admin account created: ${result.username}`);
    } else {
      console.log(`[sentinel] Admin bootstrap: ${result.reason}`);
    }

    cleanupExpiredSessions();

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[sentinel] API listening on ${PORT}`);
    });
  } catch (error) {
    console.error('[sentinel] Startup failed:', error);
    process.exit(1);
  }
}

startServer();
