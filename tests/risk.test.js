import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRisk, tamperingFindings } from '../server/risk.js';

test('unavailable forensics are explicitly incomplete and require manual review', () => {
  for (const result of [null, undefined, {}, { error: 'worker unavailable' }]) {
    const findings = tamperingFindings(result);
    assert.equal(findings.some((finding) => finding.code === 'FORENSICS_UNAVAILABLE'), true);
    assert.equal(findings.some((finding) => finding.code === 'FORENSIC_CLEAR'), false);

    const risk = computeRisk({ findings, forensics: { error: 'worker unavailable' }, ocrConfidence: 99 });
    assert.ok(risk.score >= 45);
    assert.equal(risk.band, 'MEDIUM');
    assert.equal(risk.decision, 'OFFICER REVIEW REQUIRED');
  }
});

test('face comparison results do not change risk scores or dispositions', () => {
  const base = { findings: [], forensics: {}, ocrConfidence: 90 };
  const withoutFace = computeRisk({ ...base, faceResult: null });
  const withMismatch = computeRisk({ ...base, faceResult: { verdict: 'MISMATCH', similarity: 1 } });
  assert.equal(withMismatch.score, withoutFace.score);
  assert.equal(withMismatch.decision, withoutFace.decision);
  assert.equal(withMismatch.components.face, 0);
  assert.equal(withMismatch.weights.face, 0);
});
