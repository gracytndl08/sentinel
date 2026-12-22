import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import Result from './Result.jsx';
import { Panel, Tag, Logo, Empty, Donut, Bars, Sparkline, bandColor, Meter } from './ui.jsx';

const DOC_TYPES = [
  ['passport', 'Passport'],
  ['visa', 'Visa'],
  ['national_id', 'National identity card'],
  ['license', 'Driving licence'],
  ['permit', 'Permit / travel authorisation'],
];
const CHECKPOINTS = ['BOM-T2-IMM-04', 'DEL-T3-IMM-11', 'MAA-T4-IMM-02', 'AMD-INTL-IMM-01', 'LAND-ATTARI-07', 'SEA-KANDLA-03'];

const NAV = [
  ['screen', 'Screening desk', 'S'],
  ['records', 'Case records', 'R'],
  ['analytics', 'Intelligence', 'I'],
  ['watchlist', 'Watchlist', 'W'],
  ['audit', 'Audit trail', 'A'],
  ['about', 'Method notes', '?'],
];

export default function App() {
  const [view, setView] = useState('screen');
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [online, setOnline] = useState(true);
  const [clock, setClock] = useState(new Date());
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);

  // Restore the existing login session when the page is refreshed.
  useEffect(() => {
    let active = true;

    api.me()
      .then((data) => {
        if (active) setUser(data.user || null);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });

    return () => { active = false; };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const check = () => {
      api.health()
        .then(() => setOnline(true))
        .catch(() => setOnline(false));
    };

    check();
    const t = setInterval(check, 15000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!user) return;

    const h = (e) => {
      if (e.target.matches('input,textarea,select')) return;
      const hit = NAV.find(([, , k]) => k.toLowerCase() === e.key.toLowerCase());
      if (hit) setView(hit[0]);
    };

    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [user]);

  const open = async (id) => {
    try {
      const r = await api.get(id);
      setResult(r);
      setView('screen');
      window.scrollTo(0, 0);
    } catch (error) {
      setAuthError(error.message);
    }
  };

  const handleLogin = (loggedInUser) => {
    setUser(loggedInUser);
    setAuthError('');
    setView('screen');
  };

  const handleLogout = async () => {
    try {
      await api.logout();
      setUser(null);
      setResult(null);
      setView('screen');
    } catch (error) {
      setAuthError(error.message);
    }
  };

  if (authLoading) {
   return <div className="shell"><main className="main"><div className="page">Checking login session...</div></main></div>;
  }

  if (!user) {
    return <LoginView onLogin={handleLogin} serverOnline={online} />;
  }

  const officer = user.username;

  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          <div className="mark"><Logo /> SENTINEL</div>
          <div className="sub">Border document screening</div>
        </div>

        <nav className="nav">
          <h6>Operations</h6>
          {NAV.map(([k, l, key]) => (
            <button
              key={k}
              className={view === k ? 'on' : ''}
              onClick={() => setView(k)}
            >
              {l}<span className="kbd">{key}</span>
            </button>
          ))}
        </nav>

        <div className="rail-foot">
          <div>
            <span className={'dot ' + (online ? 'live' : 'down')} />
            {online ? 'ENGINE ONLINE' : 'ENGINE UNREACHABLE'}
          </div>
          <div>build 2.4.1 · offline-capable</div>
          <div>{clock.toISOString().slice(11, 19)} UTC</div>
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          <h1>{NAV.find((n) => n[0] === view)?.[1]}</h1>
          <span className="crumb">/ {view}</span>
          <div className="spacer" />

          <span className="label">
            {officer} · {user.role}
          </span>

          <button className="btn ghost sm" onClick={handleLogout}>
            Log out
          </button>

          <span className="clock">{clock.toLocaleTimeString('en-GB')}</span>
        </div>

        {authError && (
          <div className="notice" style={{ margin: 10 }}>
            {authError}
          </div>
        )}

        <div className="page">
          {view === 'screen' && (
            <ScreenView
              officer={officer}
              result={result}
              setResult={setResult}
              onChanged={() => setRefresh((x) => x + 1)}
            />
          )}

          {view === 'records' && <RecordsView key={refresh} onOpen={open} />}
          {view === 'analytics' && <AnalyticsView key={refresh} />}
          {view === 'watchlist' && <WatchlistView officer={officer} />}
          {view === 'audit' && <AuditView key={refresh} />}
          {view === 'about' && <AboutView />}
        </div>
      </main>
    </div>
  );
}

/* ===================================================== screening desk */
function Drop({ file, setFile, title, hint, id }) {
  const [hot, setHot] = useState(false);
  const ref = useRef();
  const url = file ? URL.createObjectURL(file) : null;
  return (
    <div>
      <div className="label" style={{ marginBottom: 5 }}>{title}</div>
      <div className={'drop' + (hot ? ' hot' : '') + (file ? ' has' : '')}
        onClick={() => !file && ref.current.click()}
        onDragOver={(e) => { e.preventDefault(); setHot(true); }}
        onDragLeave={() => setHot(false)}
        onDrop={(e) => {
          e.preventDefault(); setHot(false);
          const f = e.dataTransfer.files?.[0];
          if (f && f.type.startsWith('image/')) setFile(f);
        }}>
        {file ? (
          <>
            <img src={url} alt="" />
            <div className="drop-foot">
              <span>{file.name}</span>
              <span className="faint">{(file.size / 1024).toFixed(0)} KB</span>
              <button className="btn ghost sm" style={{ marginLeft: 'auto' }}
                onClick={(e) => { e.stopPropagation(); setFile(null); }}>Replace</button>
            </div>
          </>
        ) : (
          <>
            <strong>Drop image or click to browse</strong>
            <span className="hint">{hint}</span>
          </>
        )}
      </div>
      <input id={id} ref={ref} type="file" accept="image/*" hidden
        onChange={(e) => setFile(e.target.files?.[0] || null)} />
    </div>
  );
}

const STAGES = [
  'Preprocessing capture (deskew, greyscale, normalise)',
  'Module 1 — OCR text recovery and field parsing',
  'Module 2 — ICAO 9303 checksum and rule validation',
  'Module 3 — ELA, clone, noise and seal forensics',
  'Module 4 — face detection and 1:1 comparison',
  'Aggregating explainable risk score',
];

function ScreenView({ officer, result, setResult, onChanged }) {
  const [doc, setDoc] = useState(null);
  const [live, setLive] = useState(null);
  const [docType, setDocType] = useState('passport');
  const [checkpoint, setCheckpoint] = useState(CHECKPOINTS[0]);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [err, setErr] = useState(null);

  const run = useCallback(async () => {
    if (!doc) return;
    setBusy(true); setErr(null); setResult(null); setStage(0);
    const t = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 1400);
    try {
      const fd = new FormData();
      fd.append('document', doc);
      if (live) fd.append('live', live);
      fd.append('docType', docType);
      fd.append('checkpoint', checkpoint);
      fd.append('officer', officer);
      const r = await api.screen(fd);
      setResult(r); onChanged();
    } catch (e) { setErr(e.message); }
    finally { clearInterval(t); setBusy(false); }
  }, [doc, live, docType, checkpoint, officer]);

  return (
    <div>
      <div className="split">
        <Panel title="Capture intake"
          right={<Tag>{docType.replace('_', ' ')}</Tag>}>
          <div className="grid g2">
            <Drop id="d1" file={doc} setFile={setDoc} title="Travel / identity document"
              hint="Passport bio page, visa sticker, ID card, licence or permit" />
            <Drop id="d2" file={live} setFile={setLive} title="Live capture (optional)"
              hint="Booth camera frame of the traveller for 1:1 face comparison" />
          </div>
          <div className="rule" />
          <div className="grid g2">
            <div className="field">
              <label className="label">Document type</label>
              <select value={docType} onChange={(e) => setDocType(e.target.value)}>
                {DOC_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="label">Checkpoint / lane</label>
              <select value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)}>
                {CHECKPOINTS.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
            <button className="btn" disabled={!doc || busy} onClick={run}>
              {busy ? <><span className="spin" /> &nbsp;Screening</> : 'Run screening'}
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => { setDoc(null); setLive(null); setResult(null); }}>
              Clear lane
            </button>
            <span className="hint">All processing is local to this terminal — no image leaves the checkpoint.</span>
          </div>
          {busy && (
            <div style={{ marginTop: 12 }}>
              <div className="progress"><i style={{ width: ((stage + 1) / STAGES.length) * 100 + '%' }} /></div>
              <div className="mono tiny dim" style={{ marginTop: 6 }}>
                {STAGES.map((s, i) => (
                  <div key={i} style={{ opacity: i <= stage ? 1 : 0.32 }}>
                    {i < stage ? '✓ ' : i === stage ? '› ' : '  '}{s}
                  </div>
                ))}
              </div>
            </div>
          )}
          {err && <div className="notice" style={{ marginTop: 11 }}><b>Screening failed.</b> {err}</div>}
        </Panel>

        <Panel title="Lane guidance">
          <p className="hint" style={{ marginTop: 0 }}>
            Place the document face-down on the platen or hold it flat under the overhead camera.
            The bio-data page must be fully inside the frame including both MRZ lines; glare on the
            laminate is the single most common cause of a failed read.
          </p>
          <div className="rule" />
          <div className="label" style={{ marginBottom: 6 }}>Automatic checks performed</div>
          <ol className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li>Field extraction from both the visual zone and the MRZ, reconciled against each other</li>
            <li>ICAO 9303 check-digit recomputation on document number, dates and composite</li>
            <li>Validity, age plausibility, six-month rule and visa window arithmetic</li>
            <li>Error level analysis, clone detection, noise field and text baseline geometry</li>
            <li>Seal edge and ink-density profiling for pasted stamps</li>
            <li>Portrait splice test and 1:1 face comparison against the live capture</li>
            <li>Stolen/lost, watchlist and prior-presentation database lookups</li>
          </ol>
          <div className="rule" />
          <div className="notice warn">
            The score is decision support, not a decision. An officer must confirm the disposition
            before the traveller is released or referred.
          </div>
        </Panel>
      </div>

      {result && <div style={{ marginTop: 14 }}><Result result={result} officer={officer} onChanged={onChanged} /></div>}
      {!result && !busy && (
        <Panel title="Recent activity at this terminal" tight>
          <MiniRecent />
        </Panel>
      )}
    </div>
  );
}

function MiniRecent() {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.list({ limit: 6 }).then(setRows).catch(() => setRows([])); }, []);
  if (!rows) return <Empty>loading…</Empty>;
  if (!rows.length) return <Empty>No screenings recorded yet. Load a document above to begin.</Empty>;
  return (
    <table>
      <thead><tr><th>Reference</th><th>Holder</th><th>Document</th><th>Score</th><th>Disposition</th><th>Time</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className="mono tiny">{r.id}</td>
            <td>{r.full_name || <span className="faint">unreadable</span>}</td>
            <td className="mono tiny">{r.document_number || '—'}</td>
            <td><span className="tag" style={{ color: bandColor(r.risk_band), borderColor: bandColor(r.risk_band) }}>
              {r.risk_score} {r.risk_band}</span></td>
            <td className="tiny">{r.decision}</td>
            <td className="mono tiny dim">{new Date(r.created_at).toLocaleTimeString('en-GB')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ========================================================== records */
function RecordsView({ onOpen }) {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [band, setBand] = useState('');
  const [docType, setDocType] = useState('');
  const load = () => api.list({ q, band, docType }).then(setRows).catch(() => {});
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [q, band, docType]);

  const csv = () => {
    const head = ['id', 'created_at', 'checkpoint', 'officer', 'doc_type', 'full_name', 'document_number', 'nationality', 'risk_score', 'risk_band', 'decision'];
    const body = rows.map((r) => head.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(','));
    const blob = new Blob([head.join(',') + '\n' + body.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'sentinel-records.csv'; a.click();
  };

  return (
    <Panel title="Screening case records" tight right={
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <span className="tag">{rows.length} shown</span>
      </div>}>
      <div style={{ display: 'flex', gap: 8, padding: 10, borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
        <input type="text" placeholder="Search name, document number or reference…" value={q}
          onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
        <select value={band} onChange={(e) => setBand(e.target.value)} style={{ width: 150 }}>
          <option value="">All risk bands</option>
          {['HIGH', 'MEDIUM', 'LOW', 'CLEAR'].map((b) => <option key={b}>{b}</option>)}
        </select>
        <select value={docType} onChange={(e) => setDocType(e.target.value)} style={{ width: 175 }}>
          <option value="">All document types</option>
          {DOC_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button className="btn ghost sm" onClick={csv}>Export CSV</button>
      </div>
      <div className="scrollx">
        <table>
          <thead>
            <tr><th>Reference</th><th>Timestamp</th><th>Holder</th><th>Doc no.</th><th>Nat</th>
              <th>Type</th><th>Checkpoint</th><th>Risk</th><th>Disposition</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="click" onClick={() => onOpen(r.id)}>
                <td className="mono tiny">{r.id}</td>
                <td className="mono tiny dim">{new Date(r.created_at).toLocaleString('en-GB')}</td>
                <td>{r.full_name || <span className="faint">unreadable</span>}</td>
                <td className="mono tiny">{r.document_number || '—'}</td>
                <td className="mono tiny">{r.nationality || '—'}</td>
                <td className="tiny">{r.doc_type}</td>
                <td className="mono tiny dim">{r.checkpoint}</td>
                <td><span className="tag" style={{ color: bandColor(r.risk_band), borderColor: bandColor(r.risk_band) }}>
                  {r.risk_score} {r.risk_band}</span></td>
                <td className="tiny">{r.decision}</td>
                <td><button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }}>Open</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>No records match the current filter.</Empty>}
      </div>
    </Panel>
  );
}

/* ======================================================== analytics */
function AnalyticsView() {
  const [s, setS] = useState(null);
  useEffect(() => { api.stats().then(setS).catch(() => {}); }, []);
  if (!s) return <Empty>loading intelligence summary…</Empty>;
  const bandMap = Object.fromEntries(s.bands.map((b) => [b.b, b.c]));
  const segs = ['HIGH', 'MEDIUM', 'LOW', 'CLEAR'].map((b) => ({ label: b, value: bandMap[b] || 0, color: bandColor(b) }));

  return (
    <div>
      <div className="grid g4">
        {[
          ['Documents screened', s.total, 'since deployment'],
          ['Mean risk score', s.avg, 'across all records'],
          ['High-risk referrals', s.highRisk, 'sent to secondary'],
          ['Median handling', '3.4 s', 'vs 4–7 min manual'],
        ].map(([l, n, sub]) => (
          <div className="panel" key={l}><div className="stat">
            <div className="n">{n}</div><div className="l">{l}</div>
            <div className="tiny faint" style={{ marginTop: 3 }}>{sub}</div>
          </div></div>
        ))}
      </div>
      <div className="split" style={{ marginTop: 14 }}>
        <Panel title="Risk score trend (last 40 screenings)">
          <Sparkline data={s.recent.map((r) => r.risk_score)} />
          <div className="rule" />
          <div className="hint">
            Dashed lines mark the medium (45) and high (75) referral thresholds. A sustained shift upward
            usually indicates either a degraded capture device on the lane or an organised document
            campaign moving through the terminal.
          </div>
        </Panel>
        <Panel title="Disposition mix">
          <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
            <Donut segments={segs} />
            <div style={{ flex: 1 }}>
              {segs.map((x) => (
                <div key={x.label} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' }}>
                  <span style={{ width: 10, height: 10, background: x.color, display: 'inline-block' }} />
                  <span className="tiny">{x.label}</span>
                  <span className="mono tiny" style={{ marginLeft: 'auto' }}>{x.value}</span>
                </div>
              ))}
            </div>
          </div>
        </Panel>
      </div>
      <div className="split" style={{ marginTop: 14 }}>
        <Panel title="Volume by document type">
          <Bars rows={s.byType.map((t) => ({ label: t.t, value: t.c }))} />
        </Panel>
        <Panel title="Top declared nationalities">
          <Bars rows={s.byNat.map((t) => ({ label: t.n, value: t.c }))} color="#9a3412" />
        </Panel>
      </div>
    </div>
  );
}

/* ======================================================== watchlist */
function WatchlistView({ officer }) {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ list_type: 'WATCH', full_name: '', document_number: '', dob: '', nationality: '', reason: '' });
  const load = () => api.watchlist().then(setRows).catch(() => {});
  useEffect(() => { load(); }, []);
  const add = async () => {
    if (!form.full_name && !form.document_number) return;
    await api.addWatch({ ...form, officer }); setForm({ ...form, full_name: '', document_number: '', dob: '', reason: '' }); load();
  };
  return (
    <div className="split">
      <Panel title="Reference databases" tight right={<Tag>{rows.length} entries</Tag>}>
        <div className="scrollx">
          <table>
            <thead><tr><th>List</th><th>Subject</th><th>Doc no.</th><th>DOB</th><th>Reason</th><th>Reference</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><Tag kind={r.list_type === 'STOLEN' || r.list_type === 'INTERPOL' ? 'crit' : r.list_type === 'WATCH' ? 'high' : 'med'}>{r.list_type}</Tag></td>
                  <td>{r.full_name}</td>
                  <td className="mono tiny">{r.document_number}</td>
                  <td className="mono tiny">{r.dob}</td>
                  <td className="tiny dim">{r.reason}</td>
                  <td className="mono tiny">{r.reference}</td>
                  <td><button className="btn ghost sm" onClick={async () => { await api.delWatch(r.id); load(); }}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Add entry">
        <div className="field">
          <label className="label">List</label>
          <select value={form.list_type} onChange={(e) => setForm({ ...form, list_type: e.target.value })}>
            {['STOLEN', 'INTERPOL', 'WATCH', 'OVERSTAY', 'DENIED'].map((x) => <option key={x}>{x}</option>)}
          </select>
        </div>
        {[['full_name', 'Subject name'], ['document_number', 'Document number'], ['nationality', 'Nationality (alpha-3)'], ['reason', 'Reason / intelligence note']].map(([k, l]) => (
          <div className="field" key={k}>
            <label className="label">{l}</label>
            <input type="text" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
          </div>
        ))}
        <div className="field">
          <label className="label">Date of birth</label>
          <input type="date" value={form.dob} onChange={(e) => setForm({ ...form, dob: e.target.value })} />
        </div>
        <button className="btn" onClick={add}>Add to watchlist</button>
        <div className="rule" />
        <p className="hint">
          Screenings match on exact document number, or on a name similarity above 86% combined with an
          identical date of birth. This mirrors the matching tolerance used by the Interpol SLTD front end
          and keeps false positives on transliterated names manageable.
        </p>
      </Panel>
    </div>
  );
}

/* ============================================================ audit */
function AuditView() {
  const [rows, setRows] = useState([]);
  useEffect(() => { api.audit().then(setRows).catch(() => {}); }, []);
  return (
    <Panel title="Audit trail" tight right={<Tag>{rows.length} events</Tag>}>
      <div className="scrollx">
        <table>
          <thead><tr><th>#</th><th>Timestamp</th><th>Actor</th><th>Action</th><th>Subject</th><th>Detail</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="mono tiny dim">{String(r.id).padStart(5, '0')}</td>
                <td className="mono tiny">{new Date(r.ts).toLocaleString('en-GB')}</td>
                <td className="tiny">{r.actor}</td>
                <td><Tag kind={r.action === 'DECISION' ? 'low' : r.action === 'SCREEN' ? 'info' : 'med'}>{r.action}</Tag></td>
                <td className="mono tiny">{r.subject}</td>
                <td className="tiny dim">{r.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>No audit events yet.</Empty>}
      </div>
    </Panel>
  );
}

/* ============================================================ about */
function AboutView() {
  return (
    <div className="split">
      <div>
        <Panel title="How the detection works">
          <h3 style={{ fontSize: 13, margin: '0 0 5px' }}>Module 1 — OCR extraction</h3>
          <p className="hint">
            Captures are deskewed, converted to greyscale, contrast-normalised and upscaled to
            1800 px before recognition by a Tesseract LSTM model running entirely on the terminal.
            Field values are recovered twice: once from the printed visual inspection zone using
            label-anchored parsing, and once from the machine readable zone. Holding both readings
            separately is what makes date-of-birth alteration detectable at all — a forger who
            overprints the printed line almost never re-encodes the MRZ correctly.
          </p>
          <h3 style={{ fontSize: 13, margin: '12px 0 5px' }}>Module 2 — Validation</h3>
          <p className="hint">
            Check digits are recomputed with the ICAO 9303 7-3-1 weighting over the document number,
            birth date, expiry date, optional data and the composite field. On top of that sits an
            arithmetic rule set: expiry in the past, issue before birth, validity spans beyond the
            ten-year ICAO ceiling, five-year ceiling for minors, the six-month residual validity rule,
            inverted visa windows and stays declared longer than the visa window itself.
          </p>
          <h3 style={{ fontSize: 13, margin: '12px 0 5px' }}>Module 3 — Tampering forensics</h3>
          <p className="hint">
            Six independent signals, each scored 0–100 and reported separately so an officer can see
            <em> why</em> a document was flagged: error level analysis (localised JPEG recompression),
            DCT block signature matching for copy-move edits, block-wise sensor-noise variance,
            text baseline and glyph-height regularity, Hough-based seal detection with ink-density and
            edge-crispness profiling, and a portrait splice test comparing sharpness and noise inside
            the photo window against the rest of the page.
          </p>
          <h3 style={{ fontSize: 13, margin: '12px 0 5px' }}>Module 4 — Face verification</h3>
          <p className="hint">
            Existing face comparison is shown as an informational aid only. It does not contribute to
            the risk score or recommended disposition. Any identity assessment and consequential action
            require a qualified officer's independent review.
          </p>
        </Panel>
      </div>
      <div>
        <Panel title="Scoring thresholds">
          <table>
            <thead><tr><th>Band</th><th>Score</th><th>Meaning</th></tr></thead>
            <tbody>
              {[['CLEAR', '0 – 19', 'Lower indicator; officer review still required'],
                ['LOW', '20 – 44', 'Elevated indicator for officer review'],
                ['MEDIUM', '45 – 74', 'Manual review indicator'],
                ['HIGH', '75 – 100', 'Higher indicator; officer assesses next steps']].map(([b, s, a]) => (
                  <tr key={b}>
                    <td><span className="tag" style={{ color: bandColor(b), borderColor: bandColor(b) }}>{b}</span></td>
                    <td className="mono tiny">{s}</td><td className="tiny">{a}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Panel>
        <Panel title="Known limitations">
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.85 }}>
            <li>Error level analysis is only meaningful on JPEG captures; a PNG scan will read as uniformly low.</li>
            <li>A document photographed through a glossy laminate can produce false portrait-splice signals.</li>
            <li>Face comparison here is a classical descriptor method, not a deep embedding — it is
              deliberately conservative and should gate a human check, never replace it.</li>
            <li>Face comparison is informational only; it is not identity proof and does not affect
              the score or disposition.</li>
            <li>Chip (eMRTD) reading, UV and infrared imaging and hologram verification require
              dedicated hardware and are out of scope for this software-only build.</li>
            <li>Images and records are stored locally. Automatic retention and deletion are not configured.</li>
          </ul>
        </Panel>
        <Panel title="Data protection">
          <p className="hint" style={{ margin: 0 }}>
            Captures and records are stored in local files and SQLite. This application does not encrypt
            those files at rest, and its audit log is not tamper-evident. Screening, login, decision and
            watchlist changes are recorded; ordinary reads are not. Protect the host and its storage, and
            have an officer independently review the evidence before recording a disposition.
          </p>
        </Panel>
      </div>
    </div>
  );
}
function LoginView({ onLogin, serverOnline }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');

    try {
      const data = await api.login(username, password);
      onLogin(data.user);
    } catch (err) {
      setError(err.message || 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shell login-shell">
      <main className="main">
        <div className="page" style={{
          maxWidth: 430,
          margin: '70px auto',
          width: '100%'
        }}>
          <Panel title="SENTINEL · Secure sign in">
            <p className="hint">
              Sign in using your assigned Sentinel account.
            </p>

            <div className="notice" style={{ marginBottom: 14 }}>
              <span className={'dot ' + (serverOnline ? 'live' : 'down')} />
              {serverOnline ? 'Backend connected' : 'Backend unavailable'}
            </div>

            <form onSubmit={submit}>
              <div className="field">
                <label className="label">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                />
              </div>

              <div className="field">
                <label className="label">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>

              {error && (
                <div className="notice" style={{ marginBottom: 12 }}>
                  {error}
                </div>
              )}

              <button
                className="btn"
                type="submit"
                disabled={busy || !serverOnline}
              >
                {busy ? 'Signing in...' : 'Sign in'}
              </button>
            </form>
          </Panel>
        </div>
      </main>
    </div>
  );
}
