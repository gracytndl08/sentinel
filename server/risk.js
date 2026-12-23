// Module 5 — transparent risk aggregation.
// Sub-scores 0..100, combined with a weighted noisy-OR so several moderate
// signals escalate but a single low-confidence signal never dominates.

const W = {
  validation: 0.30,
  tampering: 0.30,
  face: 0.22,
  metadata: 0.10,
  quality: 0.08,
};

export function computeRisk({ findings, forensics, ocrConfidence, faceResult, docType }) {
  // --- validation component
  let vRaw = 0;
  for (const f of findings) {
    if (f.module === 'Tampering') continue;
    vRaw += f.weight;
  }
  const validation = Math.min(100, vRaw * 1.6);

  // --- tampering component
  const t = forensics || {};
  const parts = [
    { key: 'Error level analysis', v: t.ela?.score || 0, w: 0.22 },
    { key: 'Copy-move / clone', v: t.copy_move?.score || 0, w: 0.18 },
    { key: 'Noise inconsistency', v: t.noise?.score || 0, w: 0.15 },
    { key: 'Text baseline geometry', v: t.text_geometry?.score || 0, w: 0.15 },
    { key: 'Portrait splice', v: t.portrait_splice?.score || 0, w: 0.18 },
    { key: 'Seal / stamp integrity', v: t.stamps?.score || 0, w: 0.12 },
  ];
  // Forgery is local: a competent photo swap leaves five of six signals clean
  // and one screaming. Averaging would bury it, so the strongest single signal
  // dominates and the weighted mean only modulates around it.
  const tw = parts.reduce((s, p) => s + p.w, 0);
  const tamperingMean = parts.reduce((s, p) => s + p.v * p.w, 0) / tw;
  const tamperingMax = Math.max(...parts.map((p) => p.v));
  const tampering = Math.min(100, 0.25 * tamperingMean + 0.75 * tamperingMax);

  // --- face component
  let face = 20;
  if (faceResult?.verdict === 'MATCH') face = Math.max(0, 40 - (faceResult.similarity - 62) * 1.1);
  else if (faceResult?.verdict === 'REVIEW') face = 55;
  else if (faceResult?.verdict === 'MISMATCH') face = Math.min(100, 100 - faceResult.similarity * 0.6);
  else if (faceResult?.verdict === 'NO_FACE_IN_LIVE_CAPTURE') face = 45;
  else if (faceResult && !faceResult.document_face_found) face = 55;
  else if (t.error) face = 65; // failed analysis is an unresolved identity check
  else face = 22; // no live capture supplied — officer must do visual check
  if (faceResult?.faces_in_document > 1) face = Math.min(100, face + 18);

  const metadata = t.error ? 35 : (t.metadata?.score || 0);
  const quality = Math.max(0, 100 - (ocrConfidence ?? 60) * 1.05);

  const components = { validation, tampering, face, metadata, quality };
  let score = 0;
  for (const [k, w] of Object.entries(W)) score += components[k] * w;

  // hard escalations that must never be diluted by averaging
  const criticals = findings.filter((f) => f.severity === 'critical');
  if (criticals.length) score = Math.max(score, 72 + Math.min(20, criticals.length * 6));
  if (findings.some((f) => f.code === 'EXPIRED')) score = Math.max(score, 78);
  if (findings.some((f) => f.code === 'WATCHLIST' && f.severity === 'critical')) score = Math.max(score, 92);
  if (findings.some((f) => f.code === 'PHOTO_SWAP' && f.severity === 'critical')) score = Math.max(score, 80);
  // An unavailable forensic check is incomplete evidence, never a clean result.
  if (findings.some((f) => f.code === 'FORENSICS_UNAVAILABLE')) score = Math.max(score, 45);
  if (faceResult?.verdict === 'MISMATCH') score = Math.max(score, 80);

  score = Math.round(Math.max(0, Math.min(100, score)));
  const band = score >= 75 ? 'HIGH' : score >= 45 ? 'MEDIUM' : score >= 20 ? 'LOW' : 'CLEAR';
  // Risk bands are indicators only. The application never auto-admits, refuses,
  // clears, or refers a person; a qualified officer records the disposition.
  const decision = 'OFFICER REVIEW REQUIRED';

  return {
    score, band, decision,
    components: Object.fromEntries(Object.entries(components).map(([k, v]) => [k, Math.round(v)])),
    weights: W,
    tamperingBreakdown: parts.map((p) => ({ signal: p.key, score: Math.round(p.v), weight: p.w })),
  };
}

export function tamperingFindings(t) {
  const out = [];
  const add = (severity, code, title, detail) =>
    out.push({ severity, code, title, detail, module: 'Tampering', weight: 0 });

  const requiredSignals = ['ela', 'copy_move', 'noise', 'text_geometry', 'stamps', 'metadata', 'mrz_band', 'portrait_splice', 'face'];
  const incomplete = !t || typeof t !== 'object' || t.error || requiredSignals.some((key) => !t[key]);
  if (incomplete) {
    add('medium', 'FORENSICS_UNAVAILABLE', 'Forensic analysis incomplete',
      'The image analysis worker did not return a usable result. Treat the forensic checks as unavailable and refer the document for manual review.');
    return out;
  }
  if ((t.ela?.score || 0) > 55)
    add('high', 'ELA', 'Error level analysis shows localised recompression',
      `Residual dispersion ratio ${t.ela.dispersion} with ${t.ela.hotspots.length} high-energy blocks. Regions that were pasted or re-rendered compress differently from the surrounding scan.`);
  else if ((t.ela?.score || 0) > 30)
    add('medium', 'ELA', 'Mild error level irregularity', `Dispersion ratio ${t.ela.dispersion}; may also result from aggressive scanner sharpening.`);

  if ((t.copy_move?.score || 0) > 40)
    add('high', 'COPY_MOVE', 'Copy-move (clone) artefacts detected',
      `${t.copy_move.pairs.length} matched block pairs across ${t.copy_move.clusters} coherent shift cluster(s). Characteristic of characters or guilloche patterns duplicated to cover an edit.`);

  if ((t.noise?.score || 0) > 45)
    add('medium', 'NOISE', 'Sensor-noise field is not uniform',
      `Block noise sigma varies ${t.noise.sigma_std} around a mean of ${t.noise.sigma_mean}. Spliced content carries the noise fingerprint of its source image.`);

  if ((t.text_geometry?.score || 0) > 35)
    add('high', 'TEXT_GEOM', 'Text line geometry is inconsistent',
      `${t.text_geometry.anomalies.length} of ${t.text_geometry.lines} detected text rows deviate from the median glyph height (${t.text_geometry.median_height}px). Retyped fields rarely reproduce the original personalisation printer metrics.`);

  // Thresholds fitted on specimen pairs: authentic portraits score 0, a
  // spliced portrait ~36. Anything above 30 is therefore strongly indicative.
  const ps = t.portrait_splice || {};
  if ((ps.score || 0) > 30)
    add('critical', 'PHOTO_SWAP', 'Portrait appears to have been replaced',
      `Paste-edge discontinuity ${ps.edge_discontinuity} along the portrait border (authentic documents measure ~0.05) with a compression-history delta of ${ps.ela_delta} against the surrounding page. Consistent with photo substitution — inspect the laminate and perimeter under oblique light and UV.`);
  else if ((ps.score || 0) > 15)
    add('medium', 'PHOTO_SWAP', 'Minor portrait boundary irregularity',
      `Edge discontinuity ${ps.edge_discontinuity}. Could be a lifted laminate corner or glare; worth a physical check.`);

  const bad = (t.stamps?.stamps || []).filter((s) => s.suspicious);
  if (bad.length)
    add('high', 'STAMP', `${bad.length} suspect seal impression(s)`,
      bad.map((s, i) => `Seal ${i + 1}: ${s.reasons.join('; ')} (edge energy ${s.edge_energy}, ink variance ${s.ink_variance})`).join(' · '));
  else if ((t.stamps?.count || 0) > 0)
    add('info', 'STAMP_OK', `${t.stamps.count} seal impression(s) analysed`,
      'Ink density and edge profile fall within the wet-stamp envelope.');

  for (const flag of t.metadata?.flags || [])
    add(flag.includes('editing software') ? 'high' : 'low', 'META', 'Metadata provenance flag', flag);

  if (!out.filter((o) => o.severity !== 'info').length)
    add('info', 'FORENSIC_CLEAR', 'No forensic tampering indicators above threshold',
      'ELA, clone detection, noise field, text geometry, seal integrity and portrait splice tests all returned within-tolerance values.');
  return out;
}
