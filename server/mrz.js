// ICAO 9303 Machine Readable Zone parser + check-digit verification.
const WEIGHTS = [7, 3, 1];

function charValue(c) {
  if (c === '<') return 0;
  if (c >= '0' && c <= '9') return c.charCodeAt(0) - 48;
  if (c >= 'A' && c <= 'Z') return c.charCodeAt(0) - 55;
  return 0;
}

export function checkDigit(str) {
  let sum = 0;
  for (let i = 0; i < str.length; i++) sum += charValue(str[i]) * WEIGHTS[i % 3];
  return String(sum % 10);
}

// OCR frequently confuses these inside the MRZ character set. The MRZ is
// position-typed, so we can repair confidently: numeric-only fields get
// letter->digit, alpha-only fields get digit->letter.
const TO_DIGIT = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6', A: '4', T: '7' };
const TO_ALPHA = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G' };
const numify = (s) => s.split('').map((c) => (/[0-9<]/.test(c) ? c : (TO_DIGIT[c] || c))).join('');
const alphify = (s) => s.split('').map((c) => (/[A-Z<]/.test(c) ? c : (TO_ALPHA[c] || c))).join('');

// Rebuild a line so that positionally-numeric slots contain digits and
// positionally-alphabetic slots contain letters, before any checksum work.
function repairLine2(l2, type) {
  const a = l2.split('');
  const put = (i, ch) => { if (i < a.length) a[i] = ch; };
  const fixNum = (from, to) => { for (let i = from; i < to && i < a.length; i++) put(i, numify(a[i])); };
  const fixAlpha = (from, to) => { for (let i = from; i < to && i < a.length; i++) put(i, alphify(a[i])); };
  if (type === 'TD3' || type === 'TD2') {
    put(9, numify(a[9] || '<'));        // doc-number check digit
    fixAlpha(10, 13);                    // nationality
    fixNum(13, 20);                      // DOB + its check digit
    fixNum(21, 28);                      // expiry + its check digit
    const len = type === 'TD3' ? 44 : 36;
    put(len - 2, numify(a[len - 2] || '<'));
    put(len - 1, numify(a[len - 1] || '<'));
  }
  return a.join('');
}

function yymmddToISO(s) {
  if (!/^\d{6}$/.test(s)) return null;
  const yy = +s.slice(0, 2), mm = +s.slice(2, 4), dd = +s.slice(4, 6);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return { yy, mm, dd };
}

function expandBirth(yy) {
  const cur = new Date().getFullYear() % 100;
  return yy > cur + 2 ? 1900 + yy : 2000 + yy;
}
function expandExpiry(yy) {
  return yy < 70 ? 2000 + yy : 1900 + yy;
}

export function extractMrzLines(rawText) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, '').toUpperCase())
    .filter(Boolean);
  const cand = lines.filter((l) => l.length >= 28 && (l.match(/</g) || []).length >= 3);
  // TD3 = 2x44, TD1 = 3x30, TD2 = 2x36
  const by = (n, tol = 6) => cand.filter((l) => Math.abs(l.length - n) <= tol);
  const td3 = by(44);
  if (td3.length >= 2) return { type: 'TD3', lines: td3.slice(-2) };
  const td2 = by(36, 4);
  if (td2.length >= 2) return { type: 'TD2', lines: td2.slice(-2) };
  const td1 = by(30, 4);
  if (td1.length >= 3) return { type: 'TD1', lines: td1.slice(-3) };
  return null;
}

export function parseMrz(rawText) {
  const found = extractMrzLines(rawText);
  if (!found) return { present: false, checks: [], fields: {} };

  const pad = (l, n) => l.padEnd(n, '<').slice(0, n);
  const checks = [];
  const fields = {};
  let ok = true;

  if (found.type === 'TD3' || found.type === 'TD2') {
    const len = found.type === 'TD3' ? 44 : 36;
    const l1 = pad(found.lines[0], len);
    const l2 = repairLine2(pad(found.lines[1], len), found.type);

    fields.documentCode = l1.slice(0, 2).replace(/</g, '');
    fields.issuingState = alphify(l1.slice(2, 5)).replace(/</g, '');
    const names = l1.slice(5).split('<<');
    fields.surname = (names[0] || '').replace(/</g, ' ').trim();
    fields.givenNames = (names[1] || '').replace(/</g, ' ').trim();

    const docNo = numifyDoc(l2.slice(0, 9));
    fields.documentNumber = docNo.replace(/</g, '');
    const docCd = l2[9];
    fields.nationality = l2.slice(10, 13).replace(/</g, '');
    const dob = numify(l2.slice(13, 19));
    const dobCd = l2[19];
    fields.sex = l2[20] === '<' ? 'X' : l2[20];
    const exp = numify(l2.slice(21, 27));
    const expCd = l2[27];
    const optional = l2.slice(28, len - 2);
    const optCd = l2[len - 2];
    const finalCd = l2[len - 1];

    const b = yymmddToISO(dob);
    const e = yymmddToISO(exp);
    if (b) fields.dateOfBirth = iso(expandBirth(b.yy), b.mm, b.dd);
    if (e) fields.dateOfExpiry = iso(expandExpiry(e.yy), e.mm, e.dd);
    fields.personalNumber = optional.replace(/</g, '');

    const push = (label, value, actual) => {
      const want = checkDigit(value);
      const pass = want === actual;
      if (!pass) ok = false;
      checks.push({ field: label, expected: want, found: actual, pass });
    };
    push('Document number', docNo, docCd);
    push('Date of birth', dob, dobCd);
    push('Date of expiry', exp, expCd);
    if (found.type === 'TD3') {
      push('Optional data', optional, optCd);
      const composite = l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43);
      push('Composite', composite, finalCd);
    } else {
      const composite = l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 35);
      push('Composite', composite, l2[35]);
    }
  } else {
    const l1 = pad(found.lines[0], 30), l2 = pad(found.lines[1], 30), l3 = pad(found.lines[2], 30);
    fields.documentCode = l1.slice(0, 2).replace(/</g, '');
    fields.issuingState = l1.slice(2, 5).replace(/</g, '');
    const docNo = numifyDoc(l1.slice(5, 14));
    fields.documentNumber = docNo.replace(/</g, '');
    const dob = numify(l2.slice(0, 6));
    const exp = numify(l2.slice(8, 14));
    fields.sex = l2[7] === '<' ? 'X' : l2[7];
    fields.nationality = l2.slice(15, 18).replace(/</g, '');
    const names = l3.split('<<');
    fields.surname = (names[0] || '').replace(/</g, ' ').trim();
    fields.givenNames = (names[1] || '').replace(/</g, ' ').trim();
    const b = yymmddToISO(dob), e = yymmddToISO(exp);
    if (b) fields.dateOfBirth = iso(expandBirth(b.yy), b.mm, b.dd);
    if (e) fields.dateOfExpiry = iso(expandExpiry(e.yy), e.mm, e.dd);
    const push = (label, value, actual) => {
      const want = checkDigit(value);
      const pass = want === actual;
      if (!pass) ok = false;
      checks.push({ field: label, expected: want, found: actual, pass });
    };
    push('Document number', docNo, l1[14]);
    push('Date of birth', dob, l2[6]);
    push('Date of expiry', exp, l2[14]);
    push('Composite', l1.slice(5) + l2.slice(0, 7) + l2.slice(8, 15) + l2.slice(18, 29), l3[29]);
  }

  return { present: true, type: found.type, lines: found.lines, fields, checks, allChecksPass: ok };
}

function numifyDoc(s) { return s; }
function iso(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
