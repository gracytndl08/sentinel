#!/usr/bin/env python3
"""
Forensic image analysis worker.
Called as:  analyze.py <doc_image> [<live_face_image>]
Emits a single JSON object on stdout.

Implements:
  - Error Level Analysis (JPEG recompression residual) -> splicing / text edit hints
  - Copy-move / clone detection via block hashing
  - Noise-variance inconsistency map (median-filter residual, block-wise)
  - Colour-plane / edge sharpness discontinuity around the portrait region
  - Haar-cascade face detection on the document + optional live capture
  - Face similarity via ORB descriptor matching + downsampled histogram/LBP correlation
  - EXIF / metadata provenance flags
"""
import sys, os, json, math, io, warnings
warnings.filterwarnings("ignore")

import numpy as np
import cv2
from PIL import Image, ExifTags

CASCADE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cascades")

def load_cascade(filename):
    """Face cascades are optional; their absence must not disable document forensics."""
    factory = getattr(cv2, "CascadeClassifier", None)
    if factory is None:
        return None
    try:
        cascade = factory(os.path.join(CASCADE_DIR, filename))
        if hasattr(cascade, "empty") and cascade.empty():
            return None
        return cascade
    except Exception:
        return None


FACE_CASCADE = load_cascade("haarcascade_frontalface_default.xml")
FACE_ALT = load_cascade("haarcascade_frontalface_alt2.xml")
EYE_CASCADE = load_cascade("haarcascade_eye.xml")


def _json_default(o):
    if isinstance(o, (np.floating,)):
        return float(o)
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    if isinstance(o, (np.bool_,)):
        return bool(o)
    raise TypeError(f"not serializable: {type(o)}")


def clamp(v, lo=0.0, hi=100.0):
    return float(max(lo, min(hi, v)))


# ----------------------------------------------------------------- ELA
_ELA_CACHE = {}


def error_level_analysis(path, quality=90):
    """Recompress, diff, and report where the residual energy concentrates."""
    im = Image.open(path).convert("RGB")
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=quality)
    buf.seek(0)
    re_im = Image.open(buf).convert("RGB")

    a = np.asarray(im, dtype=np.int16)
    b = np.asarray(re_im, dtype=np.int16)
    diff = np.abs(a - b).astype(np.float32)
    ela = diff.max(axis=2)

    peak = float(ela.max()) or 1.0
    norm = ela / peak
    _ELA_CACHE['norm'] = norm

    # block-wise mean residual, 16x16
    h, w = norm.shape
    bs = 16
    hh, ww = (h // bs) * bs, (w // bs) * bs
    if hh == 0 or ww == 0:
        return {"score": 0.0, "hotspots": [], "map": None, "mean": 0.0}
    blocks = norm[:hh, :ww].reshape(hh // bs, bs, ww // bs, bs).mean(axis=(1, 3))

    mean, std = float(blocks.mean()), float(blocks.std())
    thresh = mean + 2.6 * std
    ys, xs = np.where(blocks > max(thresh, 0.06))

    hotspots = []
    for y, x in zip(ys.tolist(), xs.tolist()):
        hotspots.append({
            "x": round(x * bs / w, 4), "y": round(y * bs / h, 4),
            "w": round(bs / w, 4), "h": round(bs / h, 4),
            "intensity": round(float(blocks[y, x]), 4),
        })
    hotspots.sort(key=lambda d: -d["intensity"])
    hotspots = hotspots[:40]

    # score: dispersion of residual energy (authentic scans are fairly uniform)
    ratio = (std / (mean + 1e-6))
    score = clamp(ratio * 26.0 + len(hotspots) * 0.6)
    heat = (np.clip(norm * 6.0, 0, 1) * 255).astype(np.uint8)
    return {"score": score, "hotspots": hotspots, "mean": round(mean, 4),
            "dispersion": round(ratio, 3), "map": heat}


# --------------------------------------------------- copy-move detection
def copy_move(gray):
    """DCT-lite block signature matching with a shift histogram."""
    g = cv2.resize(gray, (min(640, gray.shape[1]), min(640, gray.shape[0]))) \
        if max(gray.shape) > 640 else gray.copy()
    h, w = g.shape
    bs, step = 16, 8
    sigs = {}
    shifts = {}
    gf = g.astype(np.float32)
    for y in range(0, h - bs, step):
        for x in range(0, w - bs, step):
            blk = gf[y:y + bs, x:x + bs]
            if blk.std() < 6:          # skip flat paper areas
                continue
            d = cv2.dct(blk)[:4, :4].flatten()
            key = tuple(np.round(d / 12.0).astype(np.int16))
            if key in sigs:
                oy, ox = sigs[key]
                dy, dx = y - oy, x - ox
                if abs(dy) + abs(dx) > 24:
                    shifts.setdefault((dy, dx), []).append((x, y, ox, oy))
            else:
                sigs[key] = (y, x)
    if not shifts:
        return {"score": 0.0, "pairs": [], "clusters": 0}
    best = max(shifts.values(), key=len)
    strong = [s for s in shifts.values() if len(s) >= 4]
    pairs = [{"x1": round(p[0] / w, 4), "y1": round(p[1] / h, 4),
              "x2": round(p[2] / w, 4), "y2": round(p[3] / h, 4)} for p in best[:30]]
    score = clamp((len(best) - 3) * 5.0 + len(strong) * 3.0) if len(best) >= 4 else 0.0
    return {"score": score, "pairs": pairs if score > 0 else [], "clusters": len(strong)}


# ------------------------------------------------ noise inconsistency
def noise_map(gray):
    med = cv2.medianBlur(gray, 3)
    res = cv2.absdiff(gray, med).astype(np.float32)
    h, w = res.shape
    bs = 32
    hh, ww = (h // bs) * bs, (w // bs) * bs
    if hh == 0 or ww == 0:
        return {"score": 0.0, "regions": []}
    blocks = res[:hh, :ww].reshape(hh // bs, bs, ww // bs, bs).std(axis=(1, 3))
    m, s = float(blocks.mean()), float(blocks.std())
    ys, xs = np.where(np.abs(blocks - m) > 2.8 * s + 1e-3)
    regions = [{"x": round(x * bs / w, 4), "y": round(y * bs / h, 4),
                "w": round(bs / w, 4), "h": round(bs / h, 4),
                "sigma": round(float(blocks[y, x]), 3)} for y, x in zip(ys.tolist(), xs.tolist())][:25]
    score = clamp((s / (m + 1e-6)) * 34.0)
    return {"score": score, "regions": regions,
            "sigma_mean": round(m, 3), "sigma_std": round(s, 3)}


# --------------------------------------------------------- face utils
def detect_faces(bgr):
    if FACE_CASCADE is None and FACE_ALT is None:
        return []
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    gray = cv2.equalizeHist(gray)
    faces = FACE_CASCADE.detectMultiScale(gray, 1.08, 5, minSize=(48, 48)) if FACE_CASCADE else []
    if len(faces) == 0 and FACE_ALT is not None:
        faces = FACE_ALT.detectMultiScale(gray, 1.06, 4, minSize=(40, 40))
    return [tuple(int(v) for v in f) for f in faces]


def skin_mask(bgr):
    ycc = cv2.cvtColor(bgr, cv2.COLOR_BGR2YCrCb)
    return cv2.inRange(ycc, (0, 133, 77), (255, 180, 130))


def locate_portrait_by_layout(bgr):
    """Fallback when Haar fails: ID portraits are a large skin-toned, high-detail
    rectangle sitting in the left third of the page. Find the dominant such blob."""
    H, W = bgr.shape[:2]
    m = skin_mask(bgr)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE,
                         cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN,
                         cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best, best_s = None, 0.0
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        area = w * h
        if area < 0.008 * H * W or w < 40 or h < 40:
            continue
        ar = h / float(w)
        if not (0.75 < ar < 2.1):
            continue
        fill = cv2.contourArea(c) / float(area)
        centre_bias = 1.25 if (x + w / 2) < W * 0.45 else 0.8
        s = area * fill * centre_bias
        if s > best_s:
            best_s, best = s, (x, y, w, h)
    if best is None:
        return None
    # tighten to the head: portraits include shoulders, the face is the upper part
    x, y, w, h = best
    return (x, y, w, int(h * 0.86))


def face_chip(bgr, box, size=160):
    x, y, w, h = box
    pad = int(0.12 * w)
    x0, y0 = max(0, x - pad), max(0, y - pad)
    x1, y1 = min(bgr.shape[1], x + w + pad), min(bgr.shape[0], y + h + pad)
    chip = bgr[y0:y1, x0:x1]
    if chip.size == 0:
        return None
    return cv2.resize(chip, (size, size))


def face_signature(chip):
    g = cv2.cvtColor(chip, cv2.COLOR_BGR2GRAY)
    g = cv2.equalizeHist(g)
    # coarse LBP-ish gradient histogram grid
    gx = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
    mag, ang = cv2.cartToPolar(gx, gy, angleInDegrees=True)
    cells, feats = 8, []
    ch, cw = g.shape[0] // cells, g.shape[1] // cells
    for i in range(cells):
        for j in range(cells):
            m = mag[i * ch:(i + 1) * ch, j * cw:(j + 1) * cw]
            a = ang[i * ch:(i + 1) * ch, j * cw:(j + 1) * cw] % 180
            hist, _ = np.histogram(a, bins=9, range=(0, 180), weights=m)
            feats.append(hist)
    v = np.concatenate(feats).astype(np.float32)
    # Mean-centre: raw HOG bins are non-negative, so plain cosine between ANY
    # two face crops sits around 0.9 and carries almost no identity signal.
    v -= v.mean()
    n = np.linalg.norm(v)
    return v / n if n else v


def colour_signature(chip):
    """Coarse 3x3 grid of hue/sat histograms — captures skin tone, hair and
    clothing colour, which HOG (a pure gradient descriptor) throws away."""
    hsv = cv2.cvtColor(chip, cv2.COLOR_BGR2HSV)
    h, w = hsv.shape[:2]
    feats = []
    for i in range(3):
        for j in range(3):
            cell = hsv[i * h // 3:(i + 1) * h // 3, j * w // 3:(j + 1) * w // 3]
            hh = cv2.calcHist([cell], [0], None, [12], [0, 180]).flatten()
            hs = cv2.calcHist([cell], [1], None, [8], [0, 256]).flatten()
            feats.append(np.concatenate([hh, hs]))
    v = np.concatenate(feats).astype(np.float32)
    v /= (v.sum() + 1e-6)
    v -= v.mean()
    n = np.linalg.norm(v)
    return v / n if n else v


def face_match(chip_a, chip_b):
    """Blend mean-centred HOG cosine, colour signature and ORB inlier ratio."""
    sa, sb = face_signature(chip_a), face_signature(chip_b)
    cos = float(np.dot(sa, sb))
    ca, cb = colour_signature(chip_a), colour_signature(chip_b)
    ccos = float(np.dot(ca, cb))

    orb = cv2.ORB_create(600)
    ga = cv2.cvtColor(chip_a, cv2.COLOR_BGR2GRAY)
    gb = cv2.cvtColor(chip_b, cv2.COLOR_BGR2GRAY)
    ka, da = orb.detectAndCompute(ga, None)
    kb, db = orb.detectAndCompute(gb, None)
    orb_ratio = 0.0
    if da is not None and db is not None and len(ka) > 8 and len(kb) > 8:
        bf = cv2.BFMatcher(cv2.NORM_HAMMING)
        raw = bf.knnMatch(da, db, k=2)
        good = [m for m, n in (p for p in raw if len(p) == 2) if m.distance < 0.78 * n.distance]
        orb_ratio = len(good) / max(len(ka), len(kb))

    # Map each signed cosine from [-1,1] onto [0,1] before blending.
    hog_n = (cos + 1.0) / 2.0
    col_n = (ccos + 1.0) / 2.0
    orb_n = min(1.0, orb_ratio * 3.2)

    # Weights and the operating band below were fitted on a held-out set of
    # portrait pairs (same subject re-captured with booth-like degradation:
    # rescale, +/-6 deg rotation, exposure shift, blur, sensor noise, JPEG q68)
    # against all cross-subject pairs. Genuine pairs blend to 0.966-0.991,
    # impostor pairs to 0.479-0.932, so the raw band is stretched onto 0-100.
    blend = 0.40 * hog_n + 0.15 * col_n + 0.45 * orb_n
    LO, HI = 0.60, 0.98
    sim = (blend - LO) / (HI - LO) * 100.0
    return clamp(sim), round(cos, 4), round(orb_ratio, 4)


def portrait_splice_check(bgr, box, ela_norm=None):
    """Photo-replacement test.

    A portrait is *inherently* sharper and noisier than the printed page around
    it, so comparing raw sharpness inside-vs-outside flags every genuine
    document. What actually distinguishes a swapped photo is its compression
    history: a pasted portrait has been through a different JPEG generation
    than the page it sits on. We therefore compare the ELA residual inside the
    portrait against a ring of page immediately surrounding it, and check the
    border for the discontinuity a paste edge leaves behind.
    """
    x, y, w, h = box
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    H, W = gray.shape
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(W, x + w), min(H, y + h)
    if x1 - x0 < 24 or y1 - y0 < 24:
        return {"score": 0.0}

    out = {"score": 0.0}

    # --- 1. compression-history mismatch (the primary signal)
    ela_delta = 0.0
    if ela_norm is not None:
        e = cv2.resize(ela_norm, (W, H)).astype(np.float32)
        inner = e[y0:y1, x0:x1]
        pad_x, pad_y = int(0.55 * (x1 - x0)), int(0.55 * (y1 - y0))
        rx0, ry0 = max(0, x0 - pad_x), max(0, y0 - pad_y)
        rx1, ry1 = min(W, x1 + pad_x), min(H, y1 + pad_y)
        ring = e[ry0:ry1, rx0:rx1].copy()
        ring[y0 - ry0:y1 - ry0, x0 - rx0:x1 - rx0] = np.nan
        rv = ring[~np.isnan(ring)]
        if rv.size > 200 and inner.size > 200:
            mi, mo = float(inner.mean()), float(rv.mean())
            ela_delta = abs(mi - mo) / (mo + 1e-3)
        out["ela_delta"] = round(ela_delta, 3)

    # --- 2. paste-edge discontinuity along the portrait border
    band = 3
    edge_score = 0.0
    try:
        top_in = gray[y0:y0 + band, x0:x1].astype(np.float32).mean()
        top_out = gray[max(0, y0 - band):y0, x0:x1].astype(np.float32).mean()
        lft_in = gray[y0:y1, x0:x0 + band].astype(np.float32).mean()
        lft_out = gray[y0:y1, max(0, x0 - band):x0].astype(np.float32).mean()
        edge_score = (abs(top_in - top_out) + abs(lft_in - lft_out)) / 2.0 / 255.0
    except Exception:
        pass
    out["edge_discontinuity"] = round(edge_score, 3)

    # --- 3. residual noise-floor ratio, measured against the surrounding ring
    ni = float(cv2.absdiff(gray[y0:y1, x0:x1], cv2.medianBlur(gray[y0:y1, x0:x1], 3)).std())
    no = float(cv2.absdiff(gray, cv2.medianBlur(gray, 3)).std())
    noise_ratio = ni / (no + 1e-3)
    # only *extreme* ratios are meaningful; a photo is legitimately 1-3x noisier
    noise_pen = max(0.0, min(1.0, (abs(math.log(noise_ratio + 1e-3)) - 1.1) / 1.4))
    out["noise_ratio"] = round(noise_ratio, 3)

    # Calibration note: a *genuine* portrait already differs from the page in
    # compression terms (measured ela_delta ~0.78 on authentic specimens), so
    # only the excess above that baseline counts. The paste edge is the sharper
    # discriminator — authentic ~0.05, spliced ~0.14 — so it carries most weight.
    ela_excess = max(0.0, ela_delta - 0.80)
    score = clamp(ela_excess * 90.0 + max(0.0, edge_score - 0.06) * 420.0 + noise_pen * 25.0)
    out["score"] = score
    return out


# ------------------------------------------------------------- metadata
SUSPECT_SOFTWARE = ["photoshop", "gimp", "paint", "pixlr", "canva", "lightroom",
                    "affinity", "snapseed", "picsart", "inkscape", "krita"]


def metadata(path):
    out = {"software": None, "datetime": None, "camera": None, "has_exif": False,
            "flags": [], "score": 0.0, "quantization": None}
    try:
        im = Image.open(path)
        out["format"] = im.format
        out["size"] = list(im.size)
        exif = getattr(im, "_getexif", lambda: None)()
        if exif:
            out["has_exif"] = True
            tags = {ExifTags.TAGS.get(k, k): v for k, v in exif.items()}
            out["software"] = str(tags.get("Software")) if tags.get("Software") else None
            out["datetime"] = str(tags.get("DateTimeOriginal") or tags.get("DateTime") or "") or None
            mk, md = tags.get("Make"), tags.get("Model")
            out["camera"] = (f"{mk} {md}".strip() if (mk or md) else None)
        if im.format == "JPEG":
            q = getattr(im, "quantization", None)
            if q:
                out["quantization"] = int(np.mean(list(q.values())[0]))
    except Exception as e:
        out["flags"].append(f"Metadata unreadable: {e}")
        out["score"] = 20.0
        return out

    sw = (out["software"] or "").lower()
    for s in SUSPECT_SOFTWARE:
        if s in sw:
            out["flags"].append(f"Image last written by editing software: {out['software']}")
            out["score"] += 55
            break
    if not out["has_exif"]:
        out["flags"].append("No EXIF block present — capture provenance cannot be established")
        out["score"] += 18
    if out["has_exif"] and not out["camera"]:
        out["flags"].append("EXIF present but camera make/model stripped")
        out["score"] += 12
    if out.get("quantization") is not None and out["quantization"] > 28:
        out["flags"].append("Heavy JPEG requantisation detected (multi-generation save)")
        out["score"] += 14
    out["score"] = clamp(out["score"])
    return out


# ------------------------------------------------------------ text line geometry
def text_geometry(gray):
    """Baseline/height consistency of text rows — retyped fields break the rhythm."""
    th = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C,
                               cv2.THRESH_BINARY_INV, 25, 12)
    ker = cv2.getStructuringElement(cv2.MORPH_RECT, (25, 3))
    dil = cv2.dilate(th, ker, iterations=2)
    cnts, _ = cv2.findContours(dil, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    H, W = gray.shape
    lines = []
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        if w > W * 0.09 and 8 < h < H * 0.13:
            lines.append((x, y, w, h))
    if len(lines) < 4:
        return {"score": 0.0, "lines": len(lines), "anomalies": []}
    heights = np.array([l[3] for l in lines], float)
    med = float(np.median(heights))
    anomalies = []
    for (x, y, w, h) in lines:
        if abs(h - med) > 0.42 * med:
            anomalies.append({"x": round(x / W, 4), "y": round(y / H, 4),
                              "w": round(w / W, 4), "h": round(h / H, 4),
                              "delta": round((h - med) / med, 3)})
    score = clamp(len(anomalies) / len(lines) * 120.0)
    return {"score": score, "lines": len(lines), "anomalies": anomalies[:20],
            "median_height": round(med, 2)}


# ------------------------------------------------------------- stamps
def stamp_analysis(bgr):
    """Locate circular/ink seals and test edge crispness + colour purity."""
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    blur = cv2.medianBlur(gray, 5)
    H, W = gray.shape
    minr = int(min(H, W) * 0.05)
    maxr = int(min(H, W) * 0.30)
    circles = cv2.HoughCircles(blur, cv2.HOUGH_GRADIENT, dp=1.2,
                               minDist=int(min(H, W) * 0.18),
                               param1=140, param2=86,
                               minRadius=max(12, minr), maxRadius=max(24, maxr))
    page_sat = float(hsv[..., 1].mean())
    page_val = float(hsv[..., 2].mean())
    stamps, score = [], 0.0
    if circles is not None:
        for cx, cy, r in np.round(circles[0]).astype(int)[:6]:
            x0, y0 = max(0, cx - r), max(0, cy - r)
            x1, y1 = min(W, cx + r), min(H, cy + r)
            patch = bgr[y0:y1, x0:x1]
            if patch.size == 0:
                continue
            hp = hsv[y0:y1, x0:x1]
            sat = float(hp[..., 1].mean())
            val = float(hp[..., 2].mean())
            edge = float(cv2.Laplacian(cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY), cv2.CV_32F).var())
            uneven = float(hp[..., 1].std())

            # Reject circles that are really just background guilloche/paper:
            # a real seal is either notably more saturated or notably darker.
            is_inked = (sat > page_sat * 1.35 + 6) or (val < page_val - 18)
            if not is_inked:
                continue

            # A genuine wet/ink stamp is porous: moderate edge energy, uneven ink.
            reasons = []
            if edge > 1400 and uneven < 18:
                reasons.append("vector-sharp edges with uniform ink density (digitally pasted seal)")
            if sat < 12 and val > page_val - 30:
                reasons.append("ink saturation below wet-stamp range")
            suspicious = bool(reasons)
            stamps.append({
                "x": round(x0 / W, 4), "y": round(y0 / H, 4),
                "w": round((x1 - x0) / W, 4), "h": round((y1 - y0) / H, 4),
                "edge_energy": round(edge, 1), "saturation": round(sat, 1),
                "ink_variance": round(uneven, 1),
                "suspicious": bool(suspicious), "reasons": reasons,
            })
            if suspicious:
                score += 34
    return {"score": clamp(score), "stamps": stamps, "count": len(stamps)}


# --------------------------------------------------------------- MRZ band
def mrz_band(bgr):
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    H, W = gray.shape
    band = gray[int(H * 0.72):, :]
    rect = cv2.getStructuringElement(cv2.MORPH_RECT, (21, 5))
    bh = cv2.morphologyEx(band, cv2.MORPH_BLACKHAT, rect)
    _, th = cv2.threshold(bh, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    closed = cv2.morphologyEx(th, cv2.MORPH_CLOSE,
                              cv2.getStructuringElement(cv2.MORPH_RECT, (41, 9)))
    cnts, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    best = None
    for c in cnts:
        x, y, w, h = cv2.boundingRect(c)
        if w > W * 0.6 and h > 10:
            if best is None or w * h > best[2] * best[3]:
                best = (x, y, w, h)
    if not best:
        return {"found": False}
    x, y, w, h = best
    y += int(H * 0.72)
    return {"found": True, "box": {"x": round(x / W, 4), "y": round(y / H, 4),
                                    "w": round(w / W, 4), "h": round(h / H, 4)}}


# ---------------------------------------------------------------- main
def main():
    doc_path = sys.argv[1]
    live_path = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] not in ("", "-") else None
    out_dir = sys.argv[3] if len(sys.argv) > 3 else os.path.dirname(doc_path)
    write_artifacts = out_dir != "-"

    bgr = cv2.imread(doc_path)
    if bgr is None:
        print(json.dumps({"error": "unreadable image"}))
        return
    if max(bgr.shape[:2]) > 1600:
        s = 1600 / max(bgr.shape[:2])
        bgr = cv2.resize(bgr, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    H, W = gray.shape

    ela = error_level_analysis(doc_path)
    heat = ela.pop("map")
    ela_png = None
    if heat is not None and write_artifacts:
        heat = cv2.resize(heat, (W, H))
        cm = cv2.applyColorMap(heat, cv2.COLORMAP_INFERNO)
        ela_png = os.path.join(out_dir, os.path.splitext(os.path.basename(doc_path))[0] + "_ela.jpg")
        cv2.imwrite(ela_png, cm, [cv2.IMWRITE_JPEG_QUALITY, 78])

    cm_res = copy_move(gray)
    nz = noise_map(gray)
    tx = text_geometry(gray)
    st = stamp_analysis(bgr)
    md = metadata(doc_path)
    mrz = mrz_band(bgr)

    faces = detect_faces(bgr)
    portrait = None
    portrait_method = None
    face_crop_path = None
    if faces:
        # the portrait on an ID is normally the largest face in the left third
        faces_sorted = sorted(faces, key=lambda f: -(f[2] * f[3]))
        portrait = faces_sorted[0]
        portrait_method = "haar"
    else:
        portrait = locate_portrait_by_layout(bgr)
        if portrait:
            portrait_method = "layout"

    if portrait is not None:
        chip = face_chip(bgr, portrait)
        if chip is not None:
            if write_artifacts:
                face_crop_path = os.path.join(
                    out_dir, os.path.splitext(os.path.basename(doc_path))[0] + "_face.jpg")
                cv2.imwrite(face_crop_path, chip)

    splice = (portrait_splice_check(bgr, portrait, _ELA_CACHE.get('norm'))
              if portrait else {"score": 0.0})

    face_res = {
        "document_face_found": bool(portrait),
        "faces_in_document": len(faces),
        "detector": portrait_method,
        "portrait_box": ({"x": round(portrait[0] / W, 4), "y": round(portrait[1] / H, 4),
                          "w": round(portrait[2] / W, 4), "h": round(portrait[3] / H, 4)}
                         if portrait else None),
        "live_face_found": False,
        "similarity": None,
        "verdict": "NO_LIVE_CAPTURE",
    }

    if live_path and portrait is not None and os.path.exists(live_path):
        live = cv2.imread(live_path)
        if live is not None:
            if max(live.shape[:2]) > 1200:
                s = 1200 / max(live.shape[:2])
                live = cv2.resize(live, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
            lf = detect_faces(live)
            lf = sorted(lf, key=lambda f: -(f[2] * f[3]))[0] if lf else locate_portrait_by_layout(live)
            if lf:
                lchip = face_chip(live, lf)
                dchip = face_chip(bgr, portrait)
                if lchip is not None and dchip is not None:
                    sim, cos, orb = face_match(dchip, lchip)
                    face_res.update({
                        "live_face_found": True,
                        "similarity": round(sim, 2),
                        "hog_cosine": cos, "orb_inlier_ratio": orb,
                        "verdict": "MATCH" if sim >= 62 else ("REVIEW" if sim >= 48 else "MISMATCH"),
                    })
            else:
                face_res["verdict"] = "NO_FACE_IN_LIVE_CAPTURE"

    result = {
        "image": {"width": W, "height": H},
        "ela": ela,
        "copy_move": cm_res,
        "noise": nz,
        "text_geometry": tx,
        "stamps": st,
        "metadata": md,
        "mrz_band": mrz,
        "portrait_splice": splice,
        "face": face_res,
        "artifacts": {
            "ela_overlay": os.path.basename(ela_png) if ela_png else None,
            "face_crop": os.path.basename(face_crop_path) if face_crop_path else None,
        },
    }
    print(json.dumps(result, default=_json_default))


if __name__ == "__main__":
    main()
