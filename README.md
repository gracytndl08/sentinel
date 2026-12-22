# SENTINEL — AI Border Document Screening

A full-stack screening console for border checkpoints. It reads identity and travel
documents, validates them against ICAO standards and local reference data, and runs image
forensics. It presents an explainable screening indicator for qualified human review; it
does not make admission, refusal, clearance, or referral decisions.

Everything runs locally — no image or biometric leaves the machine.

---

## Running it

### Requirements and first-time setup

- Node.js 20.19+ (or 22.12+) and npm, as required by Vite 8.
- Python 3 with `opencv-python`, `numpy`, `scikit-image` and Pillow on `PATH`.
- The first server start creates an administrator only when the user table is empty.
  Copy `.env.example` to `.env`, choose a 3–32 character username and a unique password
  of 12–128 characters, then start the server. No default credentials are created.
  Keep `.env` private. If users already exist, bootstrap does not change them.

Screening data and uploads are stored locally. This application does **not** encrypt
them at rest, configure automatic retention/deletion, or make audit rows tamper-evident.
Protect the host and backups. Use generated specimens only for demonstrations and tests.

```bash
npm install
npm run server     # API + engine on :4000
npm run client     # UI on :5173 (proxies /api to :4000)
```

For a single-process deployment:

```bash
npm run build && npm start   # serves the built UI from :4000
```

Requires Python 3 with `opencv-python`, `numpy`, `scikit-image` and `Pillow`
available on `PATH` — the forensic worker is invoked as a subprocess.

### Try it immediately

`samples/` contains generated, watermarked specimen documents only. They are useful for
walking through the UI, not for validating accuracy. Review OCR fields and findings manually;
face comparison has no effect on scores or recommended dispositions.

Regenerate samples with `python3 samples/make_samples.py`.

---
## The four modules

### Module 1 — OCR extraction
Captures are deskewed, greyscaled, contrast-normalised and upscaled to 1800px, then
recognised by a Tesseract LSTM model. Fields are recovered **twice** — once from the
printed visual inspection zone via layout-aware label anchoring, once from the MRZ —
and kept as separate readings. That redundancy is what makes alteration detectable:
a forger who overprints the human-readable date almost never re-encodes the MRZ.

Handles passports, visas, national ID cards, driving licences and permits. Visa
parsing covers number, type, entries, validity window and permitted stay.

Two OCR problems are handled explicitly. The MRZ is *position-typed*, so character
confusion is repaired by position — letters become digits in numeric slots and vice
versa (`UT0` → `UTO`), before any checksum is computed. And because bio pages print
bilingual labels with the value on the following line, name extraction reads
downward and rejects tokens that are themselves label words — otherwise
"GIVEN NAMES / PRÉNOMS" yields the holder name "PRENOMS".

### Module 2 — Validation
ICAO 9303 check digits are recomputed locally with the 7-3-1 weighting over the
document number, dates, optional data and the composite field. On top sits a rule
engine: expiry in the past, issue before birth, validity beyond the 10-year ICAO
ceiling (5 for minors), the six-month residual validity rule, inverted visa windows,
stays exceeding the visa window, ISO 3166 nationality codes, and format checks.

Cross-zone reconciliation catches the classic alterations — printed date vs MRZ date,
printed name vs MRZ name. When a forger paints out the *label* along with the value
(defeating label-anchored parsing), an orphan-date check still catches it: if the MRZ
birth date appears nowhere on the page but a same-day-and-month date with a different
year does, that is a year overprint.

Watchlist matching runs against stolen/lost, Interpol, national watch, overstay and
refused-entry registers, on exact document number or ≥86% name similarity combined
with an identical date of birth. Repeat presentations of one document under different
names raise a multiple-identity alert.

### Module 3 — Tampering forensics
Six independent signals, each scored 0–100 and reported separately so the officer sees
*why* something was flagged:

- **Error level analysis** — localised JPEG recompression residual
- **Copy-move detection** — DCT block signatures with shift-cluster voting
- **Noise inconsistency** — block-wise sensor-noise variance
- **Text geometry** — baseline and glyph-height regularity across rows
- **Seal integrity** — Hough circle detection with ink-density and edge-crispness profiling
- **Portrait splice** — photo replacement

The portrait test deserves a note, because the obvious implementation does not work.
Comparing sharpness inside the photo against the page flags *every* genuine document:
a portrait is inherently sharper and noisier than printed paper. What actually
distinguishes a swap is compression history and the paste edge. Measured on specimens,
the ELA delta is ~0.78 for authentic portraits and ~0.81 for spliced ones — useless
alone — while paste-edge discontinuity is 0.05 authentic versus 0.14 spliced. Edge
discontinuity therefore carries most of the weight, and only ELA *excess* above the
authentic baseline counts.

### Module 4 — Face verification
Haar cascades locate the portrait and the live face, with a skin-tone-and-layout
fallback for captures the cascade misses. Comparison blends mean-centred HOG cosine,
a colour signature, and the ORB inlier ratio.

Mean-centring matters: raw HOG bins are non-negative, so plain cosine between *any*
two face crops sits near 0.9 and carries almost no identity signal — an early version
scored genuine and impostor pairs identically at 100. Weights (0.40 / 0.15 / 0.45) and
the operating band were fitted on portrait pairs — same subject re-captured with
booth-like degradation (rescale, ±6° rotation, exposure shift, blur, noise, JPEG q68)
against all cross-subject pairs. Genuine pairs blend to 0.966–0.991, impostors to
0.479–0.932. Thresholds: ≥62 match, 48–62 review, <48 mismatch.

---

## Risk scoring

Weighted composite — validation 38%, tampering 38%, metadata 13%, quality 11%.
Face comparison has zero score weight. The band is an indicator only; the application
always requires an officer to record the consequential disposition.

Within the tampering component the strongest single signal dominates (75/25 against the
weighted mean), because forgery is *local*: a competent photo swap leaves five of six
signals clean and one screaming, and averaging would bury it.

Critical findings, confirmed database hits, expired documents and
confirmed photo swaps apply a score **floor**, so a single decisive indicator can never
be averaged away by otherwise-clean signals.

| Band | Score | Interpretation |
|---|---|---|
| CLEAR | 0–19 | Lower indicator; officer review still required |
| LOW | 20–44 | Elevated indicator for officer review |
| MEDIUM | 45–74 | Manual review indicator |
| HIGH | 75–100 | Higher indicator; officer assesses next steps |

---

## Interface

Six views, keyboard-switchable (S/R/I/W/A/?):

- **Screening desk** — drag-and-drop intake, live pipeline progress, full result
- **Case records** — searchable, filterable history with CSV export
- **Intelligence** — volume, risk trend, disposition mix, nationality breakdown
- **Watchlist** — reference database management
- **Audit trail** — every screening, decision and watchlist change
- **Method notes** — how detection works, thresholds, and known limitations

The result view overlays detections on the document with toggleable layers (portrait
window, ELA hotspots, text anomalies, seals, MRZ band, clone pairs, OCR word boxes) and
an ELA heat-map. Every finding is written in plain language with the measured values
behind it, and the officer records a disposition before the traveller is released.

---

## Limitations

Stated plainly, because a screening tool that overstates itself is dangerous:

- ELA is only meaningful on JPEG captures; a PNG scan reads as uniformly low.
- Glossy laminate can produce false portrait-splice signals.
- Face comparison is a classical descriptor method, not a deep embedding. It is
  deliberately conservative and should gate a human check, never replace one.
- Chip (eMRTD) reading, UV/IR imaging and hologram verification need dedicated
  hardware and are out of scope for a software-only build.
- Detection thresholds were calibrated on generated specimens and a small portrait
  set. Deployment against a real document corpus would require recalibration.

The score is a screening aid, not an identity decision. Face comparison is displayed for
officer context and excluded from scoring. A qualified officer independently reviews
the evidence and makes every consequential disposition. Unavailable checks remain
incomplete and require manual review.

## Development and verification

```powershell
Copy-Item .env.example .env  # first run only; edit the local file without sharing it
npm install
npm run server
npm run client
npm test
npm run build -- --outDir node_modules/.cache/sentinel-build
```

The test suite uses an in-memory SQLite database for auth cases, synthetic text for
extraction cases, and an in-memory generated image for the Tesseract OCR regression. It
also runs the Python forensic worker against a generated specimen with artifact writing
disabled. It does not open `data/sentinel.db` or create test image files.

## API overview

- `GET /api/health` is public. `POST /api/auth/login`, `GET /api/auth/me`, and
  `POST /api/auth/logout` manage sessions.
- Authenticated officers can submit screenings, read screening history and details,
  read statistics and the watchlist, and record officer decisions.
- Admin-only operations add/remove watchlist entries, delete screening rows, and read
  audit records. Uploaded images are served only to authenticated sessions.
- Mutating authenticated requests require the session CSRF token in `X-CSRF-Token`.

## Security and known limitations

Passwords use scrypt hashes and random salts. Session cookies are HttpOnly and SameSite
Strict, and Secure in production mode. Session tokens are stored hashed and expire after
eight hours. Failed logins are rate limited per normalized username and source IP using
SQLite so the counter survives a process restart; users behind the same NAT do not share
one combined account bucket. There is no two-factor authentication, password recovery,
encrypted-at-rest storage, tamper-evident audit log, or automatic data retention. The
login throttle can still be distributed across source IPs, so it is not a replacement for
deployment-level abuse controls.

Uploads accept JPEG, PNG and WebP, with file-size and decoded-pixel limits. Real-world
forensic accuracy, genuine-document performance, and suitability for consequential
screening have not been established. Checks can be incomplete; qualified human review is
required. Face comparison does not affect the score or recommended disposition.

## Git workflow

Work on a feature branch, inspect `git status` and `git diff` before committing, and keep
`.env`, SQLite files, uploads, and generated build output out of commits. Do not force-push
or merge a feature branch into `main` without explicit approval.

---

## Layout

```
server/
  index.js          Express API, screening orchestration
  extract.js        field parsing (VIZ + MRZ reconciliation)
  mrz.js            ICAO 9303 parser, positional OCR repair, check digits
  validate.js       rule engine
  risk.js           score aggregation + tampering findings
  db.js             SQLite schema, watchlist seed, audit log
  engine/analyze.py OpenCV forensic worker
client/src/
  App.jsx           shell + all six views
  Result.jsx        screening result
  Viewer.jsx        annotated document viewer
  ui.jsx            panels, meters, charts
samples/            specimen generator + generated documents
```
