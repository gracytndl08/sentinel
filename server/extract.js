// Field extraction from raw OCR text for passports, visas, national IDs,
// driving licences and permits. Label-driven with MRZ reconciliation.
import { parseMrz } from './mrz.js';

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

export const COUNTRIES = {
  IND: 'India', USA: 'United States', GBR: 'United Kingdom', CAN: 'Canada', AUS: 'Australia',
  DEU: 'Germany', FRA: 'France', ITA: 'Italy', ESP: 'Spain', NLD: 'Netherlands', CHE: 'Switzerland',
  SWE: 'Sweden', NOR: 'Norway', DNK: 'Denmark', FIN: 'Finland', IRL: 'Ireland', PRT: 'Portugal',
  BEL: 'Belgium', AUT: 'Austria', POL: 'Poland', RUS: 'Russia', CHN: 'China', JPN: 'Japan',
  KOR: 'South Korea', SGP: 'Singapore', MYS: 'Malaysia', THA: 'Thailand', IDN: 'Indonesia',
  PHL: 'Philippines', VNM: 'Vietnam', NPL: 'Nepal', BGD: 'Bangladesh', LKA: 'Sri Lanka',
  PAK: 'Pakistan', AFG: 'Afghanistan', IRN: 'Iran', IRQ: 'Iraq', SAU: 'Saudi Arabia',
  ARE: 'United Arab Emirates', QAT: 'Qatar', KWT: 'Kuwait', OMN: 'Oman', BHR: 'Bahrain',
  TUR: 'Turkey', EGY: 'Egypt', ZAF: 'South Africa', NGA: 'Nigeria', KEN: 'Kenya', GHA: 'Ghana',
  BRA: 'Brazil', ARG: 'Argentina', MEX: 'Mexico', CHL: 'Chile', COL: 'Colombia', NZL: 'New Zealand',
  UTO: 'Utopia (specimen)', D: 'Germany',
};

const clean = (s) => (s || '').replace(/[^\S\n]+/g, ' ').trim();

export function normaliseDate(raw) {
  if (!raw) return null;
  const s = raw.toUpperCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
  let m;
  if ((m = s.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/)))
    return fmt(+m[1], +m[2], +m[3]);
  if ((m = s.match(/\b(\d{1,2})[ \-/]([A-Z]{3})[A-Z]*[ \-/](\d{2,4})\b/))) {
    const mo = MONTHS[m[2]];
    if (mo) return fmt(yr(+m[3]), mo, +m[1]);
  }
  if ((m = s.match(/\b([A-Z]{3})[A-Z]*[ \-/](\d{1,2})[ \-/](\d{2,4})\b/))) {
    const mo = MONTHS[m[1]];
    if (mo) return fmt(yr(+m[3]), mo, +m[2]);
  }
  if ((m = s.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/))) {
    let d = +m[1], mo = +m[2];
    if (mo > 12 && d <= 12) { const t = d; d = mo; mo = t; }
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return fmt(yr(+m[3]), mo, d);
  }
  return null;
}
const yr = (y) => (y > 999 ? y : y > new Date().getFullYear() % 100 + 15 ? 1900 + y : 2000 + y);
const fmt = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// Bilingual ID cards print labels like "GIVEN NAMES / PRÉNOMS". Naive
// "text after the label" grabbing happily returns the second language's label,
// so anything that is itself a known label word is rejected as a value.
const LABEL_WORDS = new Set([
  'NOM', 'PRENOMS', 'PRENOM', 'APELLIDOS', 'NOMBRE', 'NAME', 'NAMES', 'SURNAME',
  'NACIONALIDAD', 'NATIONALITE', 'NATIONALITY', 'SEXE', 'SEXO', 'SEX', 'GENDER',
  'DATEDENAISSANCE', 'FECHADENACIMIENTO', 'GEBURTSDATUM', 'DATEDEXPIRATION',
  'AUTORITE', 'AUTHORITY', 'PASSPORT', 'PASSEPORT', 'PASAPORTE', 'TYPE',
  'DUPASSEPORT', 'NODUPASSEPORT', 'DATEDEXPIRATION', 'CODE', 'NO',
]);
const isLabelish = (v) => {
  const toks = v.toUpperCase().split(/[^A-ZÉÈÀÜÖ]+/).filter(Boolean);
  if (!toks.length) return true;
  return toks.every((t) => LABEL_WORDS.has(t.replace(/[^A-Z]/g, '')));
};

function grabAfter(lines, patterns, { sameLine = true, valueRe = null, lookahead = 2 } = {}) {
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i].toUpperCase();
    for (const p of patterns) {
      const m = L.match(p);
      if (!m) continue;
      if (sameLine) {
        const after = lines[i].slice(m.index + m[0].length);
        const v = valueRe ? (after.match(valueRe) || [])[0] : clean(after.replace(/^[:\-–—/\s]+/, ''));
        if (v && clean(v).length > 1 && (valueRe || !isLabelish(v))) return clean(v);
      }
      for (let k = 1; k <= lookahead && i + k < lines.length; k++) {
        const nxt = lines[i + k];
        const v = valueRe ? (nxt.match(valueRe) || [])[0] : clean(nxt);
        if (v && clean(v).length > 1 && (valueRe || !isLabelish(v))) return clean(v);
      }
    }
  }
  return null;
}

const DATE_RE = /\b(\d{1,2}[ \-/](?:[A-Z]{3}[A-Z]*|\d{1,2})[ \-/]\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2}|[A-Z]{3}[A-Z]*[ \-/]\d{1,2}[ \-/]\d{2,4})\b/i;

export function extractFields(text, docType) {
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const upper = text.toUpperCase();
  const mrz = parseMrz(text);
  const f = {};
  const src = {};
  const set = (k, v, from) => { if (v && !f[k]) { f[k] = v; src[k] = from; } };

  // ---- MRZ takes precedence: it is machine-printed and checksum protected
  if (mrz.present) {
    const mf = mrz.fields;
    const full = [mf.givenNames, mf.surname].filter(Boolean).join(' ').trim();
    set('fullName', full || null, 'MRZ');
    set('surname', mf.surname, 'MRZ');
    set('givenNames', mf.givenNames, 'MRZ');
    set('documentNumber', mf.documentNumber, 'MRZ');
    set('nationality', mf.nationality, 'MRZ');
    set('issuingState', mf.issuingState, 'MRZ');
    set('dateOfBirth', mf.dateOfBirth, 'MRZ');
    set('dateOfExpiry', mf.dateOfExpiry, 'MRZ');
    set('gender', mf.sex, 'MRZ');
  }

  // ---- visual zone
  // Passport bio pages print a bilingual label with the value on the line
  // BELOW it ("GIVEN NAMES / PRÉNOMS" then "ARJUN KUMAR"). Anything left on the
  // label line itself is the second language, not data — so read downward and
  // keep only clean uppercase name tokens.
  const nameBelow = (labelRe) => {
    for (let i = 0; i < lines.length; i++) {
      const U = lines[i].toUpperCase();
      const m = U.match(labelRe);
      if (!m) continue;
      // Visa stickers and ID cards put the value on the SAME line, to the right
      // of the label; passport bio pages put it on the next line. Try same-line
      // first and fall through to the line below.
      const inline = lines[i].slice(m.index + m[0].length).toUpperCase()
        .replace(/[^A-Z\s]/g, ' ').split(/\s+/)
        .filter((t) => t.length >= 2 && !LABEL_WORDS.has(t));
      if (inline.length && inline.join('').length >= 3) return inline.join(' ');
      for (let k = 1; k <= 2 && i + k < lines.length; k++) {
        const toks = lines[i + k].toUpperCase()
          .replace(/[^A-Z\s]/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 2 && !LABEL_WORDS.has(t));
        if (toks.length && toks.join('').length >= 3) return toks.join(' ');
      }
    }
    return null;
  };
  const surV = nameBelow(/\b(SURNAME|APELLIDOS)\b/);
  const givV = nameBelow(/\b(GIVEN NAMES?|PRENOMS?)\b/);
  const combined = [givV, surV].filter(Boolean).join(' ').trim();
  const nm = combined || grabAfter(lines, [/\b(?:FULL\s+)?NAME\b/]);
  set('fullNameVisual', (nm || '').replace(/[^A-Za-z .'\-]/g, '').trim() || null, 'VIZ');
  if (!f.fullName && f.fullNameVisual) set('fullName', f.fullNameVisual, 'VIZ');

  const pno = grabAfter(lines, [/\b(PASSPORT\s*(?:NO|NUMBER|#)|DOCUMENT\s*(?:NO|NUMBER))\b\.?/],
    { valueRe: /[A-Z]{1,2}\s?\d{6,8}|\d{7,9}/ });
  set('documentNumber', pno && pno.replace(/\s/g, ''), 'VIZ');

  const dobV = grabAfter(lines, [/\b(DATE OF BIRTH|BIRTH DATE|DOB|D\.O\.B|GEBURTSDATUM|FECHA DE NACIMIENTO)\b/], { valueRe: DATE_RE });
  set('dateOfBirthVisual', normaliseDate(dobV), 'VIZ');
  if (!f.dateOfBirth) set('dateOfBirth', f.dateOfBirthVisual, 'VIZ');

  const expV = grabAfter(lines, [/\b(DATE OF EXPIRY|EXPIRY DATE|EXPIRES?|VALID UNTIL|VALID THRU|DATE OF EXPIRATION)\b/], { valueRe: DATE_RE });
  set('dateOfExpiryVisual', normaliseDate(expV), 'VIZ');
  if (!f.dateOfExpiry) set('dateOfExpiry', f.dateOfExpiryVisual, 'VIZ');

  const issV = grabAfter(lines, [/\b(DATE OF ISSUE|ISSUE DATE|ISSUED ON)\b/], { valueRe: DATE_RE });
  set('dateOfIssue', normaliseDate(issV), 'VIZ');

  const natV = grabAfter(lines, [/\b(NATIONALITY|NATIONALITE|CITIZENSHIP)\b/]);
  if (natV) {
    const code = Object.keys(COUNTRIES).find((c) => natV.toUpperCase().startsWith(c)) ||
      Object.entries(COUNTRIES).find(([, n]) => natV.toUpperCase().includes(n.toUpperCase()))?.[0];
    set('nationality', code || natV.toUpperCase().slice(0, 24), 'VIZ');
  }
  const sexV = grabAfter(lines, [/\b(SEX|GENDER)\b/], { valueRe: /\b[MFX]\b/ });
  set('gender', sexV && sexV.trim().toUpperCase()[0], 'VIZ');

  const pob = grabAfter(lines, [
    /\b(PLACE\s+OF\s+BIRTH|PLACE\s+OF\s+BRITH|PLACE\s+0F\s+BIRTH|BIRTH\s+PLACE|BIRTHPLACE|PLACE\s+DE\s+NAISSANCE|LIEU\s+DE\s+NAISSANCE|VILLE\s+DE\s+NAISSANCE)\b/i,
  ]);
  set('placeOfBirth', pob, 'VIZ');
  const auth = grabAfter(lines, [/\b(AUTHORITY|ISSUING AUTHORITY|ISSUED BY)\b/]);
  set('issuingAuthority', auth, 'VIZ');

  // ---- visa specific
  if (docType === 'visa' || /\bVISA\b/.test(upper)) {
    const vno = grabAfter(lines, [/\b(VISA\s*(?:NO|NUMBER|#)|CONTROL\s*(?:NO|NUMBER))\b\.?/],
      { valueRe: /[A-Z0-9]{6,14}/ });
    set('visaNumber', vno && vno.replace(/\s/g, ''), 'VIZ');
    const vt = grabAfter(lines, [/\b(VISA\s*(?:TYPE|CLASS|CATEGORY)|TYPE\/?CLASS|CLASS)\b/],
      { valueRe: /[A-Z]{1,3}[-\s]?\d?[A-Z]?/ });
    set('visaType', vt && vt.trim().toUpperCase(), 'VIZ');
    const ent = grabAfter(lines, [/\b(ENTRIES|NUMBER OF ENTRIES|ENTRY)\b/]);
    if (ent) {
      const e = ent.toUpperCase();
      set('entries', /MULT|M\b/.test(e) ? 'MULTIPLE' : /DOUB|TWO/.test(e) ? 'DOUBLE' : /SING|ONE|S\b/.test(e) ? 'SINGLE' : e.slice(0, 12), 'VIZ');
    } else if (/MULTIPLE/.test(upper)) set('entries', 'MULTIPLE', 'VIZ');
    const dur = grabAfter(lines, [/\b(DURATION OF STAY|STAY DURATION|MAX(?:IMUM)? STAY|STAY)\b/],
      { valueRe: /\d{1,3}\s*(?:DAYS?|D\b|MONTHS?|M\b)?/i });
    if (dur) {
      const d = dur.match(/\d{1,3}/);
      if (d) set('stayDurationDays', /MONTH/i.test(dur) ? String(+d[0] * 30) : d[0], 'VIZ');
    }
    const vf = grabAfter(lines, [/\b(VALID FROM|FROM|ISSUE DATE)\b/], { valueRe: DATE_RE });
    set('validFrom', normaliseDate(vf), 'VIZ');
    const vu = grabAfter(lines, [/\b(VALID UNTIL|UNTIL|EXPIRY)\b/], { valueRe: DATE_RE });
    set('validUntil', normaliseDate(vu) || f.dateOfExpiry, 'VIZ');
  }

  if (docType === 'license') {
    const dl = grabAfter(lines, [/\b(DL\s*(?:NO|NUMBER)|LICEN[CS]E\s*(?:NO|NUMBER))\b\.?/], { valueRe: /[A-Z0-9\-]{6,20}/ });
    set('documentNumber', dl && dl.replace(/\s/g, ''), 'VIZ');
    const cls = grabAfter(lines, [/\b(CLASS|COV|VEHICLE CLASS)\b/], { valueRe: /[A-Z0-9,\s]{1,14}/ });
    set('vehicleClass', cls && cls.trim(), 'VIZ');
  }
  if (docType === 'national_id') {
    const idn = grabAfter(lines, [/\b(ID\s*(?:NO|NUMBER)|IDENTITY\s*(?:NO|NUMBER)|AADHAAR|NATIONAL ID)\b\.?/], { valueRe: /[A-Z0-9\-\s]{6,20}/ });
    set('documentNumber', idn && idn.replace(/\s/g, ''), 'VIZ');
  }

  // Aadhaar-style 12 digit fallback
  if (!f.documentNumber) {
    const m = text.match(/\b\d{4}\s?\d{4}\s?\d{4}\b/);
    if (m) set('documentNumber', m[0].replace(/\s/g, ''), 'VIZ');
  }
  if (!f.documentNumber) {
    const m = upper.match(/\b[A-Z]{1,2}\d{6,8}\b/);
    if (m) set('documentNumber', m[0], 'VIZ');
  }

  // Every date visible anywhere on the page, regardless of whether its label
  // survived. Forgers commonly paint over the label along with the value, which
  // defeats label-anchored parsing — but the altered date is still printed, and
  // can still be checked against the MRZ.
  const allDates = [];
  const dre = new RegExp(DATE_RE.source, 'gi');
  let dm;
  while ((dm = dre.exec(text)) !== null) {
    const iso = normaliseDate(dm[0]);
    if (iso && !allDates.includes(iso)) allDates.push(iso);
  }

  return { fields: f, sources: src, mrz, lineCount: lines.length, allDates };
}
