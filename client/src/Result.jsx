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
  const [saved, setSaved] = useState(result.officerDecision || null);
  const r = result.risk;
  const f = result.forensics || {};
  const fields = result.fields || {};
  const findings = [...(result.findings || [])].sort(
    (a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  const real = findings.filter((x) => x.severity !== 'info');
  const forensicsUnavailable = findings.some((x) => x.code === 'FORENSICS_UNAVAILABLE');
  const signalValue = (value) => forensicsUnavailable ? null : value;

  const decide = async (action) => {
    await api.decide({ id: result.id, action, officer, note });
    setSaved({ action, officer, note, ts: new Date().toISOString() });
    onChanged && onChanged();
  };

  const face = f.face || {};
  const faceTag = { MATCH: 'info', REVIEW: 'med', MISMATCH: 'crit' }[face.verdict] || 'low';
  const manualPortraitReview = ['MISMATCH', 'REVIEW'].includes(face.verdict);

  return (
    <div>
      {/* ---------------------------------------------------- verdict */}
      <div className="verdict">
        <div className={'score band' + r.band}>
          <b>{r.score}</b>
          <span>RISK {r.band}</span>
        </div>
        <div className="detail">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <div className="label">Screening indicator · officer decision required</div>
              <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 5 }}>{r.decision}</div>
              <div className="mono tiny dim">
                {result.id} · {TYPE_LABEL[result.docType] || result.docType} · {result.checkpoint} ·
                {' '}processed in {(result.processingMs / 1000).toFixed(1)}s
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
            <Tag kind={result.mrz?.present ? (result.mrz.allChecksPass ? 'info' : 'crit') : 'med'}>
              MRZ {result.mrz?.present ? (result.mrz.allChecksPass ? 'verified' : 'checksum fail') : 'absent'}
            </Tag>
            <Tag kind={result.ocr.confidence >= 70 ? 'info' : 'med'}>OCR {result.ocr.confidence}%</Tag>
            {manualPortraitReview ? (
              <Tag kind="crit">PORTRAIT COMPARISON FLAG · OFFICER CHECK</Tag>
            ) : (
              <Tag kind={faceTag}>Face comparison (not scored)</Tag>
            )}
            {result.watchlistHits?.length > 0 && <Tag kind="crit">{result.watchlistHits.length} database hit</Tag>}
          </div>
        </div>
      </div>

      {manualPortraitReview && (
        <div className="notice portrait-review-notice" role="alert" style={{ marginTop: 12 }}>
          <span className="portrait-review-title">COMPARISON FLAG — MANUAL CHECK REQUIRED</span>
          <div>The comparison tool flagged a possible difference between the document portrait and live
            capture. This is not an identity finding. Compare both images independently; the flag does not
            change the risk score or disposition.</div>
        </div>
      )}

      {result.multipleIdentityAlert && (
        <div className="notice" style={{ marginTop: 12 }}>
          <b>Multiple-identity indicator.</b> Document number {fields.documentNumber} has been presented
          under {result.multipleIdentityAlert.length} different names at this network of checkpoints:{' '}
          <span className="mono">{result.multipleIdentityAlert.join(' / ')}</span>.
        </div>
      )}

      <div className="split" style={{ marginTop: 14 }}>
        {/* ------------------------------------------------ left */}
        <div>
          <Panel title="Module 3 · Forensic image inspection" tight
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
                <pre className="ocr">{result.ocr.text?.trim() || '(no text recovered)'}</pre>
                <div className="layerbar">
                  <span className="mono tiny">
                    engine tesseract-lstm · {result.ocr.words.length} tokens ·
                    mean confidence {result.ocr.confidence}% · {result.ocr.ms} ms
                  </span>
                </div>
              </div>
            )}
            {tab === 'mrz' && (
              <div style={{ padding: 12 }}>
                {result.mrz?.present ? (
                  <>
                    <div className="label" style={{ marginBottom: 5 }}>{result.mrz.type} machine readable zone</div>
                    {result.mrz.lines.map((l, i) => <div className="mrzline" key={i}>{l}</div>)}
                    <div className="rule" />
                    <table>
                      <thead><tr><th>Check digit</th><th>Printed</th><th>Recomputed</th><th>Result</th></tr></thead>
                      <tbody>
                        {result.mrz.checks.map((c, i) => (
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
                {forensicsUnavailable && (
                  <div className="notice warn" style={{ marginBottom: 10 }}>
                    Forensic signals and provenance metadata are unavailable for this screening. They are
                    incomplete checks, not zero findings; refer the document for manual review.
                  </div>
                )}
                {!forensicsUnavailable && r.tamperingBreakdown.map((s) => (
                  <Meter key={s.signal} label={s.signal} value={s.score} />
                ))}
                <div className="rule" />
                <div className="grid g2">
                  <KV items={[
                    ['ELA dispersion', signalValue(f.ela?.dispersion)],
                    ['ELA hotspots', signalValue(f.ela?.hotspots?.length)],
                    ['Clone pairs', signalValue(f.copy_move?.pairs?.length)],
                    ['Noise σ mean', f.noise?.sigma_mean],
                    ['Noise σ spread', f.noise?.sigma_std],
                  ]} />
                  <KV items={[
                    ['Text rows', signalValue(f.text_geometry?.lines)],
                    ['Row anomalies', signalValue(f.text_geometry?.anomalies?.length)],
                    ['Seals found', signalValue(f.stamps?.count)],
                    ['Sharpness Δ', f.portrait_splice?.sharpness_delta],
                    ['Noise Δ', f.portrait_splice?.noise_delta],
                  ]} />
                </div>
              </div>
            )}
          </Panel>
        </div>

        {/* ------------------------------------------------ right */}
        <div>
          <Panel title="Module 1 · Extracted data"
            right={<Tag kind="mrz">{result.ocr.lines} lines</Tag>}>
            <KV items={[
              ['Holder name', fields.fullName, srcTag(result.sources.fullName)],
              ['Document no.', fields.documentNumber, srcTag(result.sources.documentNumber)],
              ['Nationality', fields.nationality, srcTag(result.sources.nationality)],
              ['Date of birth', fields.dateOfBirth, srcTag(result.sources.dateOfBirth)],
              ['Date of expiry', fields.dateOfExpiry || fields.validUntil, srcTag(result.sources.dateOfExpiry)],
              ['Sex', fields.gender, srcTag(result.sources.gender)],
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

          <Panel title="Module 4 · Face comparison (informational)"
            right={<Tag kind={manualPortraitReview ? 'crit' : faceTag}>{manualPortraitReview ? 'MANUAL CHECK' : (face.verdict ?? 'not available').replace(/_/g, ' ')}</Tag>}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <div>
                <div className="label" style={{ marginBottom: 4 }}>Document portrait</div>
                {result.files.faceCrop
                  ? <img className={manualPortraitReview ? 'portrait-review-image' : ''} src={result.files.faceCrop} alt="portrait extracted from document" style={{ width: 108, border: '1px solid var(--line-hard)', display: 'block' }} />
                  : <div style={{ width: 108, height: 108, border: '1px dashed var(--line-hard)', display: 'grid', placeItems: 'center' }} className="faint tiny">none</div>}
              </div>
              <div>
                <div className="label" style={{ marginBottom: 4 }}>Live capture</div>
                {result.files.live
                  ? <img className={manualPortraitReview ? 'portrait-review-image' : ''} src={result.files.live} alt="live capture of traveller" style={{ width: 108, height: 108, objectFit: 'cover', border: '1px solid var(--line-hard)', display: 'block' }} />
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
                ) : (
                  <p className="hint">
                    {face.document_face_found
                      ? 'Portrait located on the document. Attach a live capture to run 1:1 comparison; otherwise the officer must perform the visual check.'
                      : 'No portrait could be located in this capture — check framing, glare and laminate reflection.'}
                  </p>
                )}
              </div>
            </div>
          </Panel>

          <Panel title="Risk composition">
            <Meter label="Document validation" value={r.components.validation} />
            <Meter label={forensicsUnavailable ? 'Tampering forensics (unavailable)' : 'Tampering forensics'} value={forensicsUnavailable ? null : r.components.tampering} />
            <Meter label="Face comparison (not scored)" value={r.components.face} />
            <Meter label={forensicsUnavailable ? 'Metadata provenance (unavailable)' : 'Metadata provenance'} value={forensicsUnavailable ? null : r.components.metadata} />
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
            {forensicsUnavailable && <div className="notice warn" style={{ marginBottom: 10 }}>Metadata checks were unavailable, not clear.</div>}
            <KV items={[
              ['Format', signalValue(f.metadata?.format)],
              ['Pixel size', signalValue(f.metadata?.size ? f.metadata.size.join(' × ') : null)],
              ['EXIF present', signalValue(f.metadata ? (f.metadata.has_exif ? 'yes' : 'no') : null)],
              ['Camera', signalValue(f.metadata?.camera)],
              ['Software', signalValue(f.metadata?.software)],
              ['Captured', signalValue(f.metadata?.datetime)],
            ]} />
          </Panel>

          <Panel title="Officer disposition">
            {saved ? (
              <div className="notice good">
                <b>{saved.action}</b> recorded by {saved.officer || 'unassigned'} at{' '}
                {new Date(saved.ts).toLocaleString()}.{saved.note && <> Note: “{saved.note}”</>}
              </div>
            ) : (
              <>
                <div className="field">
                  <label className="label">Officer note (entered into the case file)</label>
                  <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g. laminate lifted at lower right corner, UV check performed" />
                </div>
                <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                  <button className="btn ok" onClick={() => decide('ADMITTED')}>Admit</button>
                  <button className="btn" onClick={() => decide('SECONDARY INSPECTION')}>Refer to secondary</button>
                  <button className="btn danger" onClick={() => decide('REFUSED')}>Refuse entry</button>
                  <button className="btn ghost" onClick={() => decide('DOCUMENT SEIZED')}>Seize document</button>
                </div>
              </>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

const pc = (w) => Math.round(w * 100) + '%';
function srcTag(s) {
  if (!s) return null;
  return <span className="tag mrz" style={{ marginLeft: 7, fontSize: 9 }}>{s}</span>;
}
