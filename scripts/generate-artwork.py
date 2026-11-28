#!/usr/bin/env python3
"""Generates Veyra's demo artwork.

These are original abstract compositions used as placeholder cover art for the
fictional catalogue in `src/data/mock`. They are not real album covers and are
not presented as such. Deterministic output: same seed, same files.

Usage: python3 scripts/generate-artwork.py
"""

from __future__ import annotations

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

SIZE = 640
OUT = Path(__file__).resolve().parent.parent / "src" / "assets" / "artwork"

# (background, primary, secondary, shadow)
PALETTES = {
    "ink": ("#121110", "#efe0b8", "#c39a4e", "#3a2e18"),
    "cream": ("#e9e2d3", "#1b1713", "#a8552f", "#cbbfa8"),
    "teal": ("#0d1a19", "#c6e6da", "#4e8f86", "#173a36"),
    "rust": ("#1d1210", "#edbaa4", "#a4553c", "#4a2118"),
    "slate": ("#0f1217", "#ccd6e4", "#5c6b82", "#232a35"),
    "sand": ("#1a1611", "#e8d2ad", "#b98a52", "#513a20"),
    "olive": ("#13150e", "#dbe2b2", "#7e8a4a", "#333a1e"),
    "plum": ("#160f15", "#dfc2da", "#8a5a7e", "#3a2135"),
    "night": ("#0c0f14", "#b9c6dd", "#46536b", "#1a2029"),
    "clay": ("#e6d8c6", "#221a14", "#8a5a3c", "#c2ac93"),
}


def hex_to_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def base(palette: str):
    bg, primary, secondary, shadow = (hex_to_rgb(c) for c in PALETTES[palette])
    img = Image.new("RGB", (SIZE, SIZE), bg)
    return img, ImageDraw.Draw(img, "RGBA"), primary, secondary, shadow


def grain(img: Image.Image, amount: int = 10) -> Image.Image:
    rnd = random.Random(11)
    noise = Image.new("L", (SIZE // 2, SIZE // 2))
    noise.putdata([rnd.randint(0, 255) for _ in range((SIZE // 2) ** 2)])
    noise = noise.resize((SIZE, SIZE), Image.Resampling.BILINEAR).filter(
        ImageFilter.GaussianBlur(0.4)
    )
    return Image.blend(img, Image.merge("RGB", (noise, noise, noise)), amount / 255)


def vignette(img: Image.Image, strength: int = 90) -> Image.Image:
    mask = Image.new("L", (SIZE, SIZE), 0)
    d = ImageDraw.Draw(mask)
    d.ellipse((-SIZE * 0.25, -SIZE * 0.25, SIZE * 1.25, SIZE * 1.25), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(SIZE * 0.16))
    dark = Image.new("RGB", (SIZE, SIZE), (0, 0, 0))
    return Image.composite(img, Image.blend(img, dark, strength / 255), mask)


def rings(palette, rnd):
    img, draw, p, s, d = base(palette)
    cx, cy = SIZE * rnd.uniform(0.42, 0.6), SIZE * rnd.uniform(0.42, 0.6)
    for i in range(18):
        r = 40 + i * 18
        draw.ellipse(
            (cx - r, cy - r, cx + r, cy + r),
            outline=(*s, max(150 - i * 6, 18)),
            width=rnd.choice([1, 2, 3, 6]),
        )
    draw.ellipse((cx - 46, cy - 46, cx + 46, cy + 46), fill=(*p, 235))
    return vignette(grain(img))


def arch(palette, rnd):
    img, draw, p, s, d = base(palette)
    w = SIZE * 0.52
    draw.rounded_rectangle(
        (SIZE / 2 - w / 2, SIZE * 0.22, SIZE / 2 + w / 2, SIZE * 0.88),
        radius=w / 2,
        fill=(*s, 220),
    )
    draw.ellipse((SIZE * 0.3, SIZE * 0.1, SIZE * 0.7, SIZE * 0.5), fill=(*p, 240))
    draw.rectangle((0, SIZE * 0.86, SIZE, SIZE), fill=(*d, 160))
    for i in range(9):
        y = SIZE * (0.88 + i * 0.012)
        draw.line((0, y, SIZE, y), fill=(*s, 26), width=1)
    return vignette(grain(img))


def horizon(palette, rnd):
    img, draw, p, s, d = base(palette)
    for i in range(SIZE):
        t = i / SIZE
        c = tuple(int(s[k] * (0.25 + 0.75 * (1 - t)) + d[k] * t * 0.8) for k in range(3))
        draw.line((0, i, SIZE, i), fill=c)
    draw.ellipse((SIZE * 0.28, SIZE * 0.18, SIZE * 0.72, SIZE * 0.62), fill=(*p, 210))
    draw.rectangle((0, SIZE * 0.66, SIZE, SIZE), fill=(*d, 235))
    draw.line((0, SIZE * 0.66, SIZE, SIZE * 0.66), fill=(*p, 90), width=2)
    return vignette(grain(img, 14))


def contour(palette, rnd):
    img, draw, p, s, d = base(palette)
    for i in range(26):
        y0 = SIZE * 0.12 + i * 18
        amp = 10 + 22 * math.sin(i * 0.4)
        pts = [
            (x, y0 + math.sin(x / SIZE * math.pi * rnd.uniform(1.4, 2.6) + i) * amp)
            for x in range(0, SIZE + 8, 8)
        ]
        draw.line(pts, fill=(*s, 60 + i * 3), width=rnd.choice([1, 1, 2]))
    draw.ellipse((SIZE * 0.62, SIZE * 0.1, SIZE * 0.9, SIZE * 0.38), fill=(*p, 200))
    return vignette(grain(img))


def bloom(palette, rnd):
    img, draw, p, s, d = base(palette)
    layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    for _ in range(9):
        r = rnd.randint(70, 210)
        x, y = rnd.randint(0, SIZE), rnd.randint(0, SIZE)
        ld.ellipse((x - r, y - r, x + r, y + r), fill=(*rnd.choice([p, s, d]), rnd.randint(60, 130)))
    layer = layer.filter(ImageFilter.GaussianBlur(46))
    img = Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB")
    draw = ImageDraw.Draw(img, "RGBA")
    draw.ellipse((SIZE * 0.38, SIZE * 0.38, SIZE * 0.62, SIZE * 0.62), fill=(*p, 120))
    return vignette(grain(img))


def shards(palette, rnd):
    img, draw, p, s, d = base(palette)
    cx, cy = SIZE / 2, SIZE / 2
    for i in range(22):
        a = (i / 22) * math.tau + rnd.uniform(-0.08, 0.08)
        r1, r2 = 70, rnd.randint(200, 420)
        spread = rnd.uniform(0.04, 0.12)
        pts = [
            (cx + math.cos(a) * r1, cy + math.sin(a) * r1),
            (cx + math.cos(a + spread) * r2, cy + math.sin(a + spread) * r2),
            (cx + math.cos(a - spread) * r2, cy + math.sin(a - spread) * r2),
        ]
        draw.polygon(pts, fill=(*rnd.choice([p, s, d]), rnd.randint(40, 110)))
    draw.ellipse((cx - 30, cy - 30, cx + 30, cy + 30), fill=(*s, 220))
    return vignette(grain(img))


def blocks(palette, rnd):
    img, draw, p, s, d = base(palette)
    for _ in range(11):
        w, h = rnd.randint(80, 260), rnd.randint(60, 300)
        x, y = rnd.randint(-40, SIZE - 40), rnd.randint(-40, SIZE - 40)
        draw.rectangle((x, y, x + w, y + h), fill=(*rnd.choice([p, s, d]), rnd.randint(28, 74)))
    draw.line((SIZE * 0.5, 0, SIZE * 0.5, SIZE), fill=(*p, 120), width=1)
    return vignette(grain(img))


def bars(palette, rnd):
    img, draw, p, s, d = base(palette)
    n = 34
    for i in range(n):
        h = rnd.randint(30, 300) * (0.6 + 0.4 * math.sin(i / n * math.pi))
        x = 26 + i * ((SIZE - 52) / n)
        draw.rounded_rectangle(
            (x, SIZE / 2 - h / 2, x + (SIZE - 52) / n - 7, SIZE / 2 + h / 2),
            radius=4,
            fill=(*rnd.choice([p, s]), rnd.randint(90, 210)),
        )
    draw.line((0, SIZE / 2, SIZE, SIZE / 2), fill=(*s, 70), width=1)
    return vignette(grain(img))


def halftone(palette, rnd):
    img, draw, p, s, d = base(palette)
    step = 26
    for gy in range(0, SIZE + step, step):
        for gx in range(0, SIZE + step, step):
            wave = math.sin(gx / 90) * math.cos(gy / 120)
            r = max(1.2, (wave + 1) * 6.5)
            draw.ellipse((gx - r, gy - r, gx + r, gy + r), fill=(*s, 150))
    draw.rectangle((0, SIZE * 0.78, SIZE, SIZE), fill=(*d, 120))
    return vignette(grain(img))


def figure(palette, rnd):
    """Soft abstract portrait for artist cards."""
    img, draw, p, s, d = base(palette)
    layer = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    cx = SIZE * rnd.uniform(0.44, 0.56)
    ld.ellipse((cx - 96, SIZE * 0.24, cx + 96, SIZE * 0.56), fill=(*s, 205))
    ld.rounded_rectangle((cx - 190, SIZE * 0.55, cx + 190, SIZE * 1.05), radius=120, fill=(*s, 190))
    layer = layer.filter(ImageFilter.GaussianBlur(26))
    img = Image.alpha_composite(img.convert("RGBA"), layer).convert("RGB")
    glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((cx - 260, SIZE * 0.02, cx + 260, SIZE * 0.66), fill=(*p, 46))
    glow = glow.filter(ImageFilter.GaussianBlur(70))
    img = Image.alpha_composite(img.convert("RGBA"), glow).convert("RGB")
    return vignette(grain(img, 13))


def heart(palette, rnd):
    img, draw, p, s, d = base(palette)
    draw.ellipse((SIZE * 0.16, SIZE * 0.16, SIZE * 0.84, SIZE * 0.84), outline=(*s, 90), width=2)
    cx, cy, k = SIZE / 2, SIZE * 0.52, 150
    pts = []
    for i in range(120):
        t = i / 120 * math.tau
        x = 16 * math.sin(t) ** 3
        y = -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t))
        pts.append((cx + x * k / 16, cy + y * k / 16))
    draw.polygon(pts, fill=(*s, 225))
    return vignette(grain(img))


MOTIFS = {
    "rings": rings,
    "arch": arch,
    "horizon": horizon,
    "contour": contour,
    "bloom": bloom,
    "shards": shards,
    "blocks": blocks,
    "bars": bars,
    "halftone": halftone,
    "figure": figure,
    "heart": heart,
}

COVERS = [
    ("album-night-geometry", "rings", "ink"),
    ("album-paper-sun", "arch", "cream"),
    ("album-tidal", "horizon", "teal"),
    ("album-slow-static", "contour", "slate"),
    ("album-amber-hours", "bloom", "sand"),
    ("album-vermilion", "shards", "rust"),
    ("album-field-notes", "halftone", "olive"),
    ("album-glasshouse", "blocks", "plum"),
    ("album-lowlight", "bars", "night"),
    ("album-salt", "horizon", "clay"),
    ("album-understory", "contour", "olive"),
    ("album-signal", "rings", "teal"),
    ("artist-nocturne-assembly", "figure", "ink"),
    ("artist-elin-marlow", "figure", "clay"),
    ("artist-kestrel-vane", "figure", "teal"),
    ("artist-mira-oduya", "figure", "plum"),
    ("artist-long-quiet", "figure", "sand"),
    ("artist-sable-choir", "figure", "rust"),
    ("artist-alder-fen", "figure", "olive"),
    ("artist-ivo-renn", "figure", "slate"),
    ("playlist-late-night-drive", "bars", "night"),
    ("playlist-deep-focus", "contour", "slate"),
    ("playlist-sunday-morning", "arch", "cream"),
    ("playlist-rainy-window", "bloom", "teal"),
    ("playlist-golden-hour", "horizon", "sand"),
    ("playlist-warehouse-floor", "shards", "rust"),
    ("liked-songs", "heart", "ink"),
]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, motif, palette in COVERS:
        rnd = random.Random(name)
        image = MOTIFS[motif](palette, rnd)
        image.save(OUT / f"{name}.webp", "WEBP", quality=84, method=6)
        print("wrote", name)


if __name__ == "__main__":
    main()
