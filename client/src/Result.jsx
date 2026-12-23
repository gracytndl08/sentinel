import React, { useState } from 'react';
import Viewer from './Viewer.jsx';
import { Panel, Meter, Tag, KV, sevClass, SEV_ORDER } from './ui.jsx';
import { api } from './api.js';

const TYPE_LABEL = {
  passport: 'Passport', visa: 'Visa', national_id: 'National identity card',
  license: 'Driving licence', permit: 'Permit / travel authorisation',
};

export default function Result({ result, officer, onChanged }) {
  const [tab, setTab] = useState('findings');
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(result?.officerDecision || null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const rawRisk = result?.risk || {};

const r = {
  ...rawRisk,
  score: rawRisk.score ?? null,
  band: rawRisk.band ?? 'UNKNOWN',
  decision: rawRisk.decision ?? 'Manual review required',

  components: {
    validation: null,
    tampering: null,
    face: null,
    metadata: null,
    quality: null,
    ...(rawRisk.components || {}),
  },

  weights: {
    validation: null,
    tampering: null,
    face: null,
    metadata: null,
    quality: null,
    ...(rawRisk.weights || {}),
  },

  tamperingBreakdown: Array.isArray(rawRisk.tamperingBreakdown)
    ? rawRisk.tamperingBreakdown.filter((item) => item && typeof item === 'object')
    : [],
};
  const f = result?.forensics || {};
  const fields = result?.fields || {};

  const components = r.components || {};
  const weights = r.weights || {};
  const ocr = result?.ocr || {};
  const safeOcr = {
  confidence: ocr.confidence ?? null,
  text: ocr.text ?? '',
  words: Array.isArray(ocr.words) ? ocr.words : [],
  lines: ocr.lines ?? null,
  ms: ocr.ms ?? 0,
};
  const mrz = result?.mrz || {};
  const safeMrz = {
  present: mrz.present ?? false,
  allChecksPass: mrz.allChecksPass ?? false,
  type: mrz.type ?? 'Unknown',
  lines: Array.isArray(mrz.lines) ? mrz.lines : [],
  checks: Array.isArray(mrz.checks) ? mrz.checks : [],
};
  const files = result?.files || {};
  const sources = result?.sources || {};
  const findings = (Array.isArray(result?.findings) ? result.findings : []).filter((x) => x && typeof x === 'object').slice().sort(
  (a, b) => (SEV_ORDER[a.severity] ?? 99) - (SEV_ORDER[b.severity] ?? 99)
);
  const real = findings.filter((x) => x.severity !== 'info');

  const decide = async (action) => {
    if (!result?.id || decisionBusy) return;
    setDecisionBusy(true);
    setDecisionError('');
    try {
      await api.decide({ id: result.id, action, officer, note });
      setSaved({ action, officer, note, ts: new Date().toISOString() });
      onChanged && onChanged();
    } catch (error) {
      setDecisionError(error?.message || 'Could not save the officer disposition. Please retry.');
    } finally {
      setDecisionBusy(false);
    }
  };

  const face = f.face || {};
  const faceTag = { MATCH: 'info', REVIEW: 'med', MISMATCH: 'crit' }[face.verdict] || 'low';

  if (!result || typeof result !== 'object') {
    return <Panel title="Screening result"><div className="empty">Screening result is unavailable. Please retry or open the case again.</div></Panel>;
  }

  return (
    <div>
      {/* ---------------------------------------------------- verdict */}
      <div className="verdict">
        <div className={'score band' + r.band}>
          <b>{r.score == null ? '—' : r.score}</b>
          <span>RISK {r.band}</span>
        </div>
        <div className="detail">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <div className="label">Screening indicator · officer decision required</div>
              <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 5 }}>Officer review required</div>
              <div className="mono tiny dim">
                {result.id || 'case reference unavailable'} Â· {TYPE_LABEL[result.docType] || result.docType || 'document type unavailable'} Â· {result.checkpoint || 'checkpoint unavailable'} Â·
                {' '}processed in {Number.isFinite(Number(result.processingMs)) ? (Number(result.processingMs) / 1000).toFixed(1) : 'n/a'}s
              </div>
            </div>
            <div style={{ color: r.band === 'CLEAR' ? '#14532d' : r.band === 'HIGH' ? '#7f1d1d' : '#9a6b00' }}>
              <span className="stamp">OFFICER REVIEW</span>
            </div>
          </div>
          <div className="rule" />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <Tag kind={real.some((x) => x.severity === 'critical') ? 'crit' : real.length ? 'high' : 'info'}>
              {real.length} finding{real.length === 1 ? '' : 's'}
            </Tag>
            <Tag kind={safeMrz.present ? (safeMrz.allChecksPass ? 'info' : 'crit') : 'med'}>
              MRZ {safeMrz.present ? (safeMrz.allChecksPass ? 'verified' : 'checksum fail') : 'absent'}
            </Tag>
            <Tag kind={safeOcr.confidence != null && safeOcr.confidence >= 70 ? 'info' : 'med'}>OCR {safeOcr.confidence == null ? 'not available' : `${safeOcr.confidence}%`}</Tag>
            <Tag kind={faceTag}>
             Face {face.similarity != null ? face.similarity + '%' : (face.verdict ?? 'not available').replace(/_/g, ' ').toLowerCase()}
            </Tag>
            {Array.isArray(result.watchlistHits) && result.watchlistHits.length > 0 && <Tag kind="crit">{result.watchlistHits.length} database hit</Tag>}
          </div>
        </div>
      </div>

      {Array.isArray(result.multipleIdentityAlert) && result.multipleIdentityAlert.length > 0 && (
        <div className="notice" style={{ marginTop: 12 }}>
          <b>Multiple-identity indicator.</b> Document number {fields.documentNumber} has been presented
          under {result.multipleIdentityAlert.length} different names at this network of checkpoints:{' '}
          <span className="mono">{result.multipleIdentityAlert.join(' / ')}</span>.
        </div>
      )}

      <div className="split" style={{ marginTop: 14 }}>
        {/* ------------------------------------------------ left */}
        <div>
          <Panel title="Module 3 Â· Forensic image inspection" tight
            right={<Tag kind={r.components.tampering >= 60 ? 'crit' : r.components.tampering >= 35 ? 'med' : 'info'}>
              tamper index {r.components.tampering}</Tag>}>
            <Viewer result={result} />
          </Panel>

          <Panel title="Evidence log" tight
            right={<span className="tag">{findings.length} entries</span>}>
            <div style={{ display: 'flex', borderBottom: '1px solid var(--line)' }}>
              {[['findings', 'Findings'], ['ocr', 'Raw OCR'], ['mrz', 'MRZ'], ['signals', 'Signal detail']].map(([k, l]) => (
                <button key={k} onClick={() => setTab(k)} className="btn ghost sm"
                  style={{
                    border: 0, borderBottom: tab === k ? '2px solid var(--accent)' : '2px solid transparent',
                    textTransform: 'none', letterSpacing: 0, fontSize: 12,
                  }}>{l}</button>
              ))}
            </div>
            {tab === 'findings' && (
              <div className="maxh">
                {!findings.length && <div className="empty">No findings were returned. This does not establish that the document is authentic.</div>}
                {findings.map((x, i) => (
                  <div className="finding" key={i}>
                    <div className={'bar sev-' + x.severity} />
                    <div style={{ minWidth: 0 }}>
                      <h4>{x.title} <Tag kind={sevClass(x.severity)}>{x.severity}</Tag>{' '}
                        <span className="tag mrz">{x.module}</span></h4>
                      <p>{x.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {tab === 'ocr' && (
              <div>
                <pre className="ocr">{safeOcr.text.trim() || '(no text recovered)'}</pre>
                <div className="layerbar">
                  <span className="mono tiny">
                    engine tesseract-lstm Â· {safeOcr.words.length} tokens Â·
                    mean confidence {safeOcr.confidence}% Â· {safeOcr.ms} ms
                  </span>
                </div>
              </div>
            )}
            {tab === 'mrz' && (
              <div style={{ padding: 12 }}>
                {safeMrz.present ? (
                  <>
                    <div className="label" style={{ marginBottom: 5 }}>{safeMrz.type} machine readable zone</div>
                    {safeMrz.lines.map((l, i) => <div className="mrzline" key={i}>{l}</div>)}
                    <div className="rule" />
                    <table>
                      <thead><tr><th>Check digit</th><th>Printed</th><th>Recomputed</th><th>Result</th></tr></thead>
                      <tbody>
                        {safeMrz.checks.map((c, i) => (
                          <tr key={i}>
                            <td>{c.field}</td>
                            <td className="mono">{c.found}</td>
                            <td className="mono">{c.expected}</td>
                            <td><Tag kind={c.pass ? 'info' : 'crit'}>{c.pass ? 'pass' : 'fail'}</Tag></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="hint" style={{ marginTop: 9 }}>
                      Check digits are recomputed locally using the ICAO 9303 7-3-1 weighting.
                      A single failure normally means an OCR misread; two or more, or a composite
                      failure, indicates the zone itself was altered.
                    </p>
                  </>
                ) : <div className="empty">No machine readable zone found in this capture.</div>}
              </div>
            )}
            {tab === 'signals' && (
              <div style={{ padding: 12 }}>
                {r.tamperingBreakdown.map((s) => (
                  <Meter key={s.signal} label={s.signal} value={s.score} />
                ))}
                <div className="rule" />
                <div className="grid g2">
                  <KV items={[
                    ['ELA dispersion', f.ela?.dispersion],
                    ['ELA hotspots', f.ela?.hotspots?.length],
                    ['Clone pairs', f.copy_move?.pairs?.length ?? null],
                    ['Noise Ïƒ mean', f.noise?.sigma_mean],
                    ['Noise Ïƒ spread', f.noise?.sigma_std],
                  ]} />
                  <KV items={[
                    ['Text rows', f.text_geometry?.lines],
                    ['Row anomalies', f.text_geometry?.anomalies?.length ?? null],
                    ['Seals found', f.stamps?.count ?? null],
                    ['Sharpness Î”', f.portrait_splice?.sharpness_delta],
                    ['Noise Î”', f.portrait_splice?.noise_delta],
                  ]} />
                </div>
              </div>
            )}
          </Panel>
        </div>

        {/* ------------------------------------------------ right */}
        <div>
          <Panel title="Module 1 Â· Extracted data"
            right={<Tag kind="mrz">{safeOcr.lines} lines</Tag>}>
            <KV items={[
              ['Holder name', fields.fullName, srcTag(sources.fullName)],
              ['Document no.', fields.documentNumber, srcTag(sources.documentNumber)],
              ['Nationality', fields.nationality, srcTag(sources.nationality)],
              ['Date of birth', fields.dateOfBirth, srcTag(sources.dateOfBirth)],
              ['Date of expiry', fields.dateOfExpiry || fields.validUntil, srcTag(sources.dateOfExpiry)],
              ['Sex', fields.gender, srcTag(sources.gender)],
              ['Age', result.age != null ? result.age + ' yrs' : null],
              ['Issuing state', fields.issuingState || fields.issuingAuthority],
              ['Place of birth', fields.placeOfBirth],
            ]} />
            {(result.docType === 'visa' || fields.visaNumber) && (
              <>
                <div className="rule" />
                <div className="label" style={{ marginBottom: 6 }}>Visa endorsement</div>
                <KV items={[
                  ['Visa number', fields.visaNumber],
                  ['Visa type', fields.visaType],
                  ['Entries', fields.entries],
                  ['Valid from', fields.validFrom],
                  ['Valid until', fields.validUntil],
                  ['Stay duration', fields.stayDurationDays ? fields.stayDurationDays + ' days' : null],
                ]} />
              </>
            )}
          </Panel>

          <Panel title="Module 4 - Face verification"
            right={<Tag kind={faceTag}>{(face.verdict ?? 'NOT RUN').replace(/_/g, ' ')}</Tag>}>
            {face.verdict === 'MISMATCH' && <div className="notice" role="status" style={{ marginBottom: 10, borderLeft: '5px solid #7f1d1d', background: '#fff1ef' }}>
              <b>Manual portrait comparison required.</b> The comparison tool flagged a possible difference. Compare both images yourself; this is an informational cue and does not determine identity or disposition.
            </div>}
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div>
                <div className="label" style={{ marginBottom: 4 }}>Document portrait</div>
                {files.faceCrop
                  ? <img src={files.faceCrop} alt="portrait extracted from document" style={{ width: 108, border: face.verdict === 'MISMATCH' ? '3px solid #9b1c1c' : '1px solid var(--line-hard)', display: 'block' }} />
                  : <div style={{ width: 108, height: 108, border: '1px dashed var(--line-hard)', display: 'grid', placeItems: 'center' }} className="faint tiny">none</div>}
              </div>
              <div>
                <div className="label" style={{ marginBottom: 4 }}>Live capture</div>
                {files.live
                  ? <img src={files.live} alt="live capture of traveller" style={{ width: 108, height: 108, objectFit: 'cover', border: face.verdict === 'MISMATCH' ? '3px solid #9b1c1c' : '1px solid var(--line-hard)', display: 'block' }} />
                  : <div style={{ width: 108, height: 108, border: '1px dashed var(--line-hard)', display: 'grid', placeItems: 'center' }} className="faint tiny">not supplied</div>}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                {face.similarity != null ? (
                  <>
                    <Meter label="Biometric similarity" value={face.similarity}
                      color={face.similarity >= 62 ? '#2f6b46' : face.similarity >= 48 ? '#926b00' : '#7f1d1d'} />
                    <KV items={[
                      ['HOG cosine', face.hog_cosine],
                      ['ORB inliers', face.orb_inlier_ratio],
                      ['Faces on doc', face.faces_in_document],
                    ]} />
                  </>
                ) : f.error || !result.forensics ? (
                  <p className="notice" role="status">Face comparison is unavailable because forensic analysis did not return a usable result. Please compare the images manually.</p>
                ) : (
                  <p className="hint">
                    {face.document_face_found
                      ? 'Portrait located on the document. Attach a live capture to run 1:1 comparison; otherwise the officer must perform the visual check.'
                      : files.live
                        ? 'No document portrait was detected. Check framing, glare and laminate reflection, then review manually.'
                        : 'No live capture was supplied. Face comparison is unavailable; review the document portrait manually.'}
                  </p>
                )}
              </div>
            </div>
          </Panel>

          <Panel title="Risk composition">
            <Meter label="Document validation" value={r.components.validation} />
            <Meter label="Tampering forensics" value={r.components.tampering} />
            <Meter label="Face verification" value={r.components.face} />
            <Meter label="Metadata provenance" value={r.components.metadata} />
            <Meter label="Capture quality" value={r.components.quality} />
            <div className="rule" />
            <p className="hint">
              Weighted composite: validation {pc(r.weights.validation)}, tampering {pc(r.weights.tampering)},
              face {pc(r.weights.face)}, metadata {pc(r.weights.metadata)}, quality {pc(r.weights.quality)}.
              Critical findings and confirmed database hits override the weighted result with a floor value,
              so a single decisive indicator can never be averaged away.
            </p>
          </Panel>

          <Panel title="Provenance / metadata">
            {f.error ? (
              <p className="notice" role="status">Metadata could not be read because forensic analysis did not complete. Rerun screening after the analysis engine is available.</p>
            ) : (
              <KV items={[
                ['Format', f.metadata?.format],
                ['Pixel size', f.metadata?.size ? f.metadata.size.join(' Ã— ') : null],
                ['EXIF present', f.metadata?.has_exif == null ? null : (f.metadata.has_exif ? 'yes' : 'no')],
                ['Camera', f.metadata?.camera],
                ['Software', f.metadata?.software],
                ['Captured', f.metadata?.datetime],
              ]} />
            )}
          </Panel>

          <Panel title="Officer disposition">
            {saved ? (
              <div className="notice good">
                <b>{saved.action}</b> recorded by {saved.officer || 'unassigned'} at{' '}
                {new Date(saved.ts).toLocaleString()}.{saved.note && <> Note: â€œ{saved.note}â€</>}
              </div>
            ) : (
              <>
                {decisionError && <div className="notice" role="alert" style={{ marginBottom: 10 }}>{decisionError}</div>}
                <div className="field">
                  <label className="label">Officer note (entered into the case file)</label>
                  <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g. laminate lifted at lower right corner, UV check performed" />
                </div>
                <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                  <button className="btn ok" disabled={decisionBusy} onClick={() => decide('ADMITTED')}>{decisionBusy ? 'Saving…' : 'Admit'}</button>
                  <button className="btn" disabled={decisionBusy} onClick={() => decide('SECONDARY INSPECTION')}>Refer to secondary</button>
                  <button className="btn danger" disabled={decisionBusy} onClick={() => decide('REFUSED')}>Refuse entry</button>
                  <button className="btn ghost" disabled={decisionBusy} onClick={() => decide('DOCUMENT SEIZED')}>Seize document</button>
                </div>
              </>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

const pc = (w) => w == null || Number.isNaN(Number(w)) ? 'n/a' : Math.round(w * 100) + '%';
function srcTag(s) {
  if (!s) return null;
  return <span className="tag mrz" style={{ marginLeft: 7, fontSize: 9 }}>{s}</span>;
}
