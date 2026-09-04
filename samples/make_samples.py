"""Generate synthetic specimen documents for demo/testing.
These are clearly-marked SPECIMEN images, not reproductions of real documents.
Produces: a clean passport, a tampered passport (photo swap + DOB overprint),
a visa sticker, and two 'live capture' portraits.
"""
import os, random
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
W, H = 1100, 760

def font(sz, mono=False, bold=False):
    cands = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf" if mono and bold else None,
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf" if mono else None,
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else None,
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for c in cands:
        if c and os.path.exists(c):
            return ImageFont.truetype(c, sz)
    return ImageFont.load_default()

def guilloche(img, seed=7):
    d = ImageDraw.Draw(img)
    rnd = random.Random(seed)
    for k in range(26):
        a = rnd.uniform(0.006, 0.02); b = rnd.uniform(0.006, 0.02)
        ph = rnd.uniform(0, 6.28); amp = rnd.uniform(18, 46)
        cy = rnd.uniform(60, H - 60)
        pts = []
        for x in range(0, W, 4):
            y = cy + amp * np.sin(a * x + ph) + 14 * np.sin(b * x * 2.3 + ph * 1.7)
            pts.append((x, y))
        col = (200 + rnd.randint(-14, 12), 196 + rnd.randint(-14, 12), 208 + rnd.randint(-12, 14))
        d.line(pts, fill=col, width=1)

REAL = sorted(__import__('glob').glob('/home/user/image-search/*.webp'))

def portrait(seed, size=(230, 290)):
    """Use a real photographic headshot when one is available, so the face
    matcher is exercised against genuine imagery; fall back to a synthetic
    avatar otherwise."""
    if REAL:
        src = REAL[seed % len(REAL)]
        im = Image.open(src).convert("RGB")
        w, h = size
        sr, tr = im.width / im.height, w / h
        if sr > tr:
            nw = int(im.height * tr); im = im.crop(((im.width - nw) // 2, 0, (im.width + nw) // 2, im.height))
        else:
            nh = int(im.width / tr); im = im.crop((0, 0, im.width, nh))
        return im.resize((w, h), Image.LANCZOS)
    return _synth_portrait(seed, size)


def _synth_portrait(seed, size=(230, 290)):
    rnd = random.Random(seed)
    w, h = size
    im = Image.new("RGB", (w, h), (196, 200, 206))
    d = ImageDraw.Draw(im)
    for y in range(h):
        d.line([(0, y), (w, y)], fill=(180 + y // 12, 188 + y // 14, 200 + y // 16))
    skin = (rnd.randint(190, 226), rnd.randint(150, 186), rnd.randint(126, 160))
    cx, cy = w // 2, int(h * 0.44)
    d.ellipse([cx - 68, cy - 84, cx + 68, cy + 76], fill=skin)           # head
    d.ellipse([cx - 84, cy - 96, cx + 84, cy - 18], fill=(
        max(0, skin[0] - 120), max(0, skin[1] - 105), max(0, skin[2] - 90)))  # hair
    d.ellipse([cx - 66, cy - 40, cx + 66, cy + 78], fill=skin)
    for sx in (-30, 30):                                                   # eyes
        d.ellipse([cx + sx - 13, cy - 12, cx + sx + 13, cy + 5], fill=(250, 250, 248))
        d.ellipse([cx + sx - 6, cy - 8, cx + sx + 6, cy + 4], fill=(rnd.randint(40, 100), rnd.randint(50, 90), rnd.randint(50, 110)))
        d.ellipse([cx + sx - 2, cy - 4, cx + sx + 2, cy], fill=(12, 12, 14))
        d.arc([cx + sx - 17, cy - 26, cx + sx + 17, cy - 2], 190, 350, fill=(60, 45, 40), width=3)
    d.polygon([(cx, cy + 6), (cx - 9, cy + 30), (cx + 9, cy + 30)], fill=(max(0, skin[0] - 26), max(0, skin[1] - 24), max(0, skin[2] - 22)))
    d.arc([cx - 26, cy + 26, cx + 26, cy + 62], 15, 165, fill=(150, 82, 78), width=5)
    d.polygon([(cx - 78, h), (cx - 44, int(h * 0.80)), (cx + 44, int(h * 0.80)), (cx + 78, h)], fill=(58, 66, 84))
    a = np.asarray(im).astype(np.int16)
    a = np.clip(a + np.random.RandomState(seed).normal(0, 4.5, a.shape), 0, 255).astype(np.uint8)
    return Image.fromarray(a)

def stamp(img, xy, text, colour=(46, 74, 140), seed=3, crisp=False):
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x, y = xy; r = 74
    a = 255 if crisp else 190
    d.ellipse([x - r, y - r, x + r, y + r], outline=colour + (a,), width=5 if crisp else 4)
    d.ellipse([x - r + 11, y - r + 11, x + r - 11, y + r - 11], outline=colour + (a,), width=2)
    f = font(15, bold=True)
    for i, line in enumerate(text):
        tw = d.textlength(line, font=f)
        d.text((x - tw / 2, y - 26 + i * 19), line, font=f, fill=colour + (a,))
    if not crisp:                       # simulate porous wet ink
        arr = np.array(layer)
        m = np.random.RandomState(seed).rand(*arr.shape[:2])
        arr[..., 3] = (arr[..., 3] * (0.55 + 0.45 * m)).astype(np.uint8)
        layer = Image.fromarray(arr)
        layer = layer.rotate(-9, resample=Image.BICUBIC, center=(x, y))
    else:
        layer = layer.rotate(-9, resample=Image.NEAREST, center=(x, y))
    img.alpha_composite(layer)

def passport(name_s, name_g, docno, nat, dob, exp, sex, mrz1, mrz2, seed, out):
    img = Image.new("RGBA", (W, H), (238, 234, 226, 255))
    base = Image.new("RGB", (W, H), (238, 234, 226))
    guilloche(base, seed)
    img = Image.alpha_composite(Image.new("RGBA", (W, H), (238, 234, 226, 255)), base.convert("RGBA"))
    d = ImageDraw.Draw(img)

    d.rectangle([0, 0, W, 74], fill=(30, 44, 74, 255))
    d.text((30, 16), "REPUBLIC OF ARENIA", font=font(28, bold=True), fill=(255, 255, 255, 255))
    d.text((30, 48), "PASSPORT  ·  PASSEPORT  ·  PASAPORTE", font=font(13), fill=(178, 194, 220, 255))
    d.text((W - 210, 26), "TYPE  P", font=font(17, mono=True, bold=True), fill=(255, 255, 255, 255))

    p = portrait(seed)
    img.paste(p, (44, 116))
    d.rectangle([44, 116, 44 + p.width, 116 + p.height], outline=(120, 120, 130, 255), width=1)

    gh = portrait(seed).resize((92, 116)).convert("L").point(lambda v: 190 + v // 7)
    img.paste(gh.convert("RGB"), (44, 428))
    d.text((44, 550), "SECONDARY IMAGE", font=font(9), fill=(120, 120, 130, 255))

    X = 320
    rows = [("Surname / Nom", name_s), ("Given names / Prénoms", name_g),
            ("Passport No. / No. du passeport", docno), ("Nationality / Nationalité", nat),
            ("Date of birth / Date de naissance", dob), ("Sex / Sexe", sex),
            ("Place of birth", "MERIDIAN CITY"), ("Date of issue", "15 MAR 2019"),
            ("Date of expiry / Date d'expiration", exp), ("Authority / Autorité", "MINISTRY OF INTERIOR")]
    y = 122
    for lbl, val in rows:
        d.text((X, y), lbl.upper(), font=font(10), fill=(112, 116, 128, 255))
        d.text((X, y + 13), val, font=font(21, mono=True, bold=True), fill=(24, 26, 34, 255))
        y += 46

    stamp(img, (900, 250), ["MINISTRY", "OF INTERIOR", "ARENIA"], seed=seed)

    d.rectangle([0, H - 118, W, H], fill=(246, 244, 238, 255))
    d.line([(0, H - 118), (W, H - 118)], fill=(160, 158, 150, 255), width=1)
    mf = font(31, mono=True, bold=True)
    d.text((30, H - 100), mrz1, font=mf, fill=(20, 20, 24, 255))
    d.text((30, H - 56), mrz2, font=mf, fill=(20, 20, 24, 255))

    d.text((W - 250, 96), "S P E C I M E N", font=font(19, bold=True), fill=(190, 60, 50, 120))

    rgb = img.convert("RGB")
    a = np.asarray(rgb).astype(np.int16)
    a = np.clip(a + np.random.RandomState(seed + 1).normal(0, 2.6, a.shape), 0, 255).astype(np.uint8)
    Image.fromarray(a).save(out, "JPEG", quality=92)
    return out


def tamper(src, dst, swap_seed):
    """Photo replacement (pasted at a different compression/noise level) + DOB overprint."""
    img = Image.open(src).convert("RGB")
    newp = portrait(swap_seed)
    # simulate a photo taken from another source: separate heavy JPEG round-trip
    import io
    b = io.BytesIO(); newp.save(b, "JPEG", quality=42); b.seek(0)
    newp = Image.open(b).convert("RGB").filter_ = None or Image.open(io.BytesIO(b.getvalue())).convert("RGB")
    newp = newp.resize((230, 290))
    img.paste(newp, (44, 116))

    d = ImageDraw.Draw(img)
    # blank out the printed date of birth and retype it with a different year & font metric
    d.rectangle([318, 300, 660, 336], fill=(240, 236, 228))
    d.text((320, 302), "12 AUG 1991", font=font(24, mono=True, bold=True), fill=(26, 26, 34))
    img.save(dst, "JPEG", quality=93)
    return dst


def visa(out):
    w, h = 900, 620
    img = Image.new("RGBA", (w, h), (232, 240, 233, 255))
    base = Image.new("RGB", (w, h), (232, 240, 233)); guilloche(base, 21)
    img = Image.alpha_composite(Image.new("RGBA", (w, h), (232, 240, 233, 255)),
                                base.resize((w, h)).convert("RGBA"))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, 62], fill=(20, 70, 52, 255))
    d.text((26, 16), "REPUBLIC OF ARENIA  —  VISA", font=font(24, bold=True), fill=(255, 255, 255, 255))
    rows = [("VISA NUMBER", "AR7729140X"), ("VISA TYPE", "B-2"), ("NUMBER OF ENTRIES", "MULTIPLE"),
            ("VALID FROM", "01 FEB 2026"), ("VALID UNTIL", "31 JAN 2027"),
            ("DURATION OF STAY", "90 DAYS"), ("SURNAME", "ERIKSSON"), ("GIVEN NAMES", "ANNA MARIA"),
            ("PASSPORT NUMBER", "L898902C3"), ("ISSUED AT", "MERIDIAN CITY")]
    y = 92
    for lbl, val in rows:
        d.text((36, y), lbl, font=font(11), fill=(96, 104, 100, 255))
        d.text((320, y - 2), val, font=font(20, mono=True, bold=True), fill=(20, 24, 28, 255))
        y += 44
    stamp(img, (720, 470), ["CONSULATE", "ARENIA", "VISA SECTION"], colour=(120, 40, 40), seed=9)
    img.paste(portrait(31).resize((150, 190)), (700, 100))
    img.convert("RGB").save(out, "JPEG", quality=92)
    return out


if __name__ == "__main__":
    clean = passport("ERIKSSON", "ANNA MARIA", "L898902C3", "ARENIAN", "12 AUG 1974",
                     "15 APR 2029", "F",
                     "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
                     "L898902C36UTO7408122F2904157ZE184226B<<<<<18",
                     11, os.path.join(HERE, "passport_clean.jpg"))
    tamper(clean, os.path.join(HERE, "passport_tampered.jpg"), 77)
    visa(os.path.join(HERE, "visa_specimen.jpg"))
    portrait(11, (420, 520)).save(os.path.join(HERE, "live_match.jpg"), "JPEG", quality=90)
    portrait(77, (420, 520)).save(os.path.join(HERE, "live_impostor.jpg"), "JPEG", quality=90)
    print("samples written to", HERE)
