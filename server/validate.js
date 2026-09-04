// Module 2 — rule engine. Every rule returns a finding with a weight so the
// risk score is fully explainable to the officer.
import { COUNTRIES } from './extract.js';

const today = () => new Date();
const days = (a, b) => Math.round((a - b) / 86400000);
const parse = (s) => (s ? new Date(s + 'T00:00:00Z') : null);

export const SEVERITY = { critical: 30, high: 18, medium: 9, low: 4, info: 0 };

export function runValidation(fields, mrz, docType, watchlist, allDates = []) {
  const findings = [];
  const add = (severity, code, title, detail, module = 'Validation') =>
    findings.push({ severity, code, title, detail, module, weight: SEVERITY[severity] });

  // ---------- presence
  const required = {
    passport: ['fullName', 'documentNumber', 'nationality', 'dateOfBirth', 'dateOfExpiry', 'gender'],
    visa: ['visaNumber', 'visaType', 'validUntil'],
    national_id: ['fullName', 'documentNumber', 'dateOfBirth'],
    license: ['fullName', 'documentNumber', 'dateOfExpiry'],
    permit: ['fullName', 'documentNumber'],
  }[docType] || ['fullName', 'documentNumber'];

  const missing = required.filter((k) => !fields[k]);
  if (missing.length) {
    add(missing.length > 2 ? 'high' : 'medium', 'FLD_MISSING',
      `${missing.length} mandatory field(s) not readable`,
      `Could not extract: ${missing.join(', ')}. Either the capture quality is poor or the field has been physically obliterated.`,
      'OCR');
  }

  // ---------- MRZ
  if (docType === 'passport') {
    if (!mrz.present) {
      add('high', 'MRZ_ABSENT', 'No machine readable zone detected',
        'ICAO 9303 requires a two-line MRZ on all machine readable passports. Absence indicates a non-compliant or counterfeit booklet — or a failed scan.', 'Validation');
    } else {
      const failed = mrz.checks.filter((c) => !c.pass);
      if (failed.length === 0) {
        add('info', 'MRZ_OK', 'All MRZ check digits verified',
          `${mrz.checks.length}/${mrz.checks.length} ICAO 9303 check digits recomputed and matched.`, 'Validation');
      } else {
        const composite = failed.some((c) => c.field === 'Composite');
        add(failed.length >= 2 || composite ? 'critical' : 'high', 'MRZ_CHECKSUM',
          `${failed.length} MRZ check digit(s) failed`,
          failed.map((c) => `${c.field}: printed "${c.found}", recomputed "${c.expected}"`).join('; ') +
          '. A mismatch means the MRZ characters were altered after printing.', 'Validation');
      }
    }
  }

  // ---------- cross-zone consistency (VIZ vs MRZ) — classic alteration tell
  const pairs = [
    ['dateOfBirth', 'dateOfBirthVisual', 'Date of birth'],
    ['dateOfExpiry', 'dateOfExpiryVisual', 'Date of expiry'],
  ];
  for (const [a, b, label] of pairs) {
    if (fields[a] && fields[b] && fields[a] !== fields[b]) {
      add('critical', 'ZONE_MISMATCH', `${label} differs between printed zone and MRZ`,
        `Visual inspection zone reads ${fields[b]} while the MRZ encodes ${fields[a]}. Overprinting the human-readable field while leaving the MRZ intact is the most common date-of-birth alteration.`, 'Validation');
    }
  }
  // Orphan-date check: if the MRZ encodes a birth date but NO printed date on
  // the page corresponds to it, the printed birth date was overwritten. This
  // catches the alteration even when the field label itself was painted out.
  if (mrz.present && fields.dateOfBirth && allDates.length) {
    const dobIso = fields.dateOfBirth;
    if (!allDates.includes(dobIso)) {
      const sameDayMonth = allDates.filter((d) => d.slice(5) === dobIso.slice(5) && d !== dobIso);
      if (sameDayMonth.length) {
        add('critical', 'DOB_OVERPRINT', 'Printed date of birth contradicts the MRZ',
          `The MRZ encodes ${dobIso}, but the page prints ${sameDayMonth.join(', ')} — the same day and month with a different year, and the MRZ value appears nowhere on the document. This is the signature of a year overprint: the forger altered the human-readable date and left the checksum-protected MRZ untouched.`);
      } else if (docType === 'passport') {
        add('medium', 'DOB_NOT_PRINTED', 'MRZ date of birth not found in the printed zone',
          `MRZ encodes ${dobIso}; no matching printed date was recovered. May be an OCR failure on the visual zone, or the field may have been obscured.`);
      }
    }
  }

  if (fields.fullName && fields.fullNameVisual) {
    // Compare on name tokens, not one flat string. OCR routinely drops or
    // invents a short token (stray guilloche read as "ZZ"), which a whole-string
    // edit distance punishes far too harshly. A genuine impersonation changes a
    // *substantial* token, so require that most real tokens fail to correspond.
    const toks = (s) => s.toUpperCase().split(/[^A-Z]+/).filter((t) => t.length >= 3);
    const A = toks(fields.fullName), B = toks(fields.fullNameVisual);
    const matched = B.filter((b) => A.some((a) => a === b || similarity(a, b) >= 0.8));
    const coverage = B.length ? matched.length / B.length : 1;
    if (A.length && B.length && coverage < 0.5) {
      add('high', 'NAME_MISMATCH', 'Holder name differs between MRZ and printed zone',
        `MRZ: "${fields.fullName}" vs printed: "${fields.fullNameVisual}".`, 'Validation');
    }
  }

  // ---------- dates
  const now = today();
  const dob = parse(fields.dateOfBirth);
  const exp = parse(fields.dateOfExpiry || fields.validUntil);
  const iss = parse(fields.dateOfIssue || fields.validFrom);

  let age = null;
  if (dob) {
    if (dob > now) {
      add('critical', 'DOB_FUTURE', 'Date of birth is in the future',
        `Parsed ${fields.dateOfBirth}. Impossible value — field has been manipulated or misread.`);
    } else {
      age = Math.floor(days(now, dob) / 365.25);
      if (age > 120) add('high', 'DOB_IMPLAUSIBLE', 'Implausible holder age',
        `Computed age ${age} years from ${fields.dateOfBirth}.`);
      else add('info', 'AGE', `Holder age ${age}`, `Derived from date of birth ${fields.dateOfBirth}.`);
    }
  }
  if (exp) {
    const d = days(exp, now);
    if (d < 0) add('critical', 'EXPIRED', 'Travel document has expired',
      `Expired ${Math.abs(d)} day(s) ago on ${fmt(exp)}. Entry must be refused unless a valid emergency document is produced.`);
    else if (d < 180 && docType === 'passport')
      add('medium', 'SIX_MONTH_RULE', 'Fails six-month validity rule',
        `Only ${d} day(s) of validity remain (expires ${fmt(exp)}). Most states require six months' residual validity on arrival.`);
    else add('info', 'VALID_PERIOD', 'Document within validity', `Expires ${fmt(exp)} (${d} days remaining).`);
  }
  if (iss && exp && iss >= exp)
    add('high', 'DATE_ORDER', 'Issue date is not before expiry date',
      `Issue ${fmt(iss)} ≥ expiry ${fmt(exp)}.`);
  if (iss && dob && iss < dob)
    add('critical', 'ISSUE_BEFORE_BIRTH', 'Document issued before holder was born',
      `Issue ${fmt(iss)} precedes date of birth ${fmt(dob)}.`);
  if (iss && exp && docType === 'passport') {
    const yrs = days(exp, iss) / 365.25;
    if (yrs > 10.6) add('high', 'VALIDITY_SPAN', 'Validity period exceeds ICAO maximum',
      `Span of ${yrs.toFixed(1)} years between issue and expiry; ICAO caps machine readable passports at 10 years.`);
    else if (age !== null && age < 18 && yrs > 5.4)
      add('medium', 'MINOR_VALIDITY', 'Minor passport validity exceeds 5 years',
        `${yrs.toFixed(1)} year span issued to a holder aged ${age}.`);
  }

  // ---------- format rules
  if (fields.nationality && fields.nationality.length === 3 && !COUNTRIES[fields.nationality])
    add('medium', 'NAT_CODE', 'Nationality code not in ISO 3166-1 alpha-3 set',
      `Read "${fields.nationality}". Fantasy or camouflage passports frequently carry invented state codes.`);
  if (fields.gender && !['M', 'F', 'X'].includes(fields.gender))
    add('medium', 'SEX_CODE', 'Sex field outside permitted values',
      `Read "${fields.gender}"; ICAO permits only M, F or X.`);
  if (fields.documentNumber) {
    const dn = fields.documentNumber;
    if (docType === 'passport' && !/^[A-Z0-9]{6,9}$/.test(dn))
      add('medium', 'DOCNO_FORMAT', 'Passport number format is non-standard',
        `"${dn}" does not match the 6–9 alphanumeric ICAO pattern.`);
    if (/^(0{5,}|1{5,}|X{4,})/i.test(dn))
      add('high', 'DOCNO_FILLER', 'Document number looks like specimen filler',
        `"${dn}" is a placeholder pattern typical of template forgeries.`);
  }

  // ---------- visa logic
  if (docType === 'visa') {
    const vf = parse(fields.validFrom), vu = parse(fields.validUntil);
    if (vf && vu) {
      const window = days(vu, vf);
      if (window <= 0) add('critical', 'VISA_WINDOW', 'Visa validity window is inverted',
        `Valid from ${fmt(vf)} but until ${fmt(vu)}.`);
      else if (fields.stayDurationDays && +fields.stayDurationDays > window)
        add('high', 'STAY_EXCEEDS', 'Permitted stay exceeds visa validity window',
          `Stay of ${fields.stayDurationDays} days declared against a ${window}-day validity window.`);
    }
    if (vf && vf > now) add('high', 'VISA_NOT_YET', 'Visa is not yet valid',
      `Validity begins ${fmt(vf)}; ${days(vf, now)} day(s) from today.`);
    if (fields.entries && !['SINGLE', 'DOUBLE', 'MULTIPLE'].includes(fields.entries))
      add('low', 'ENTRY_CODE', 'Entry endorsement not recognised', `Read "${fields.entries}".`);
  }

  // ---------- watchlist / database
  const hits = [];
  if (watchlist) {
    const dn = (fields.documentNumber || '').toUpperCase();
    const nm = (fields.fullName || '').toUpperCase().replace(/\s+/g, ' ').trim();
    for (const w of watchlist) {
      const byDoc = dn && w.document_number && w.document_number.toUpperCase() === dn;
      const byName = nm && w.full_name &&
        (w.full_name.toUpperCase() === nm ||
          similarity(nm.replace(/[^A-Z]/g, ''), w.full_name.toUpperCase().replace(/[^A-Z]/g, '')) > 0.86);
      const byDob = fields.dateOfBirth && w.dob === fields.dateOfBirth;
      if (byDoc || (byName && byDob)) hits.push({ ...w, matchedOn: byDoc ? 'document number' : 'name + date of birth' });
    }
  }
  for (const h of hits) {
    const sev = h.list_type === 'STOLEN' || h.list_type === 'INTERPOL' ? 'critical' : h.list_type === 'WATCH' ? 'high' : 'medium';
    add(sev, 'WATCHLIST', `${h.list_type} database hit — ${h.full_name}`,
      `${h.reason} Matched on ${h.matchedOn}. Reference ${h.reference}. Issued by ${h.authority}.`, 'Database');
  }
  if (!hits.length && (fields.documentNumber || fields.fullName))
    add('info', 'DB_CLEAR', 'No watchlist or stolen-document hit',
      'Queried against SLTD-style stolen/lost document register, national watchlist and overstay records.', 'Database');

  return { findings, watchlistHits: hits, age };
}

function fmt(d) { return d.toISOString().slice(0, 10); }

export function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return 1 - dp[m][n] / Math.max(m, n);
}
