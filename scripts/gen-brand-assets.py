"""Generate ORION's brand assets into public/: favicon + app icons, og-image, themed artwork.

Usage (from the frontend folder): python scripts/gen-brand-assets.py

Everything is drawn here (no stock imagery) and is deterministic: fixed seeds, so re-running
yields byte-identical art unless this file changes. Needs Pillow and numpy.

Mark geometry mirrors src/components/brand/Wordmark.tsx (OrionMark) and public/favicon.svg:
an orbit ring plus Orion's three belt stars on a diagonal, linked. All coordinates below are
in a 256-unit box.
"""
import io
import math
import random
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

PUBLIC = Path(__file__).resolve().parent.parent / "public"
ART = PUBLIC / "art"

# Belt stars as (x, y, radius) in 256 units; centre star largest for a clear focal point.
STARS = [(72, 184, 20), (128, 128, 28), (184, 72, 20)]
# The same stars with fatter radii: at 16-32 px the ring and fine detail would turn to mud.
STARS_SMALL = [(70, 186, 28), (128, 128, 38), (186, 70, 28)]
RING_R = 92

EMERALD = (16, 185, 129)
MINT = (110, 240, 190)
GOLD = (222, 176, 40)
TILE_TOP, TILE_BOTTOM = (11, 23, 18), (15, 31, 24)


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(len(a)))


# ───────────────────────────── app icon ─────────────────────────────

def draw_mark(canvas_px, scale, small):
    """RGBA layer holding the mark (glow + stars), centred, `scale` = fraction of the tile."""
    k = canvas_px / 256 * scale
    off = canvas_px * (1 - scale) / 2

    def p(x, y):
        return (off + x * k, off + y * k)

    stars = STARS_SMALL if small else STARS
    glow = Image.new("RGBA", (canvas_px, canvas_px), (0, 0, 0, 0))
    sharp = Image.new("RGBA", (canvas_px, canvas_px), (0, 0, 0, 0))
    gd, sd = ImageDraw.Draw(glow), ImageDraw.Draw(sharp)

    if not small:
        cx, cy = p(128, 128)
        r = RING_R * k
        sd.ellipse([cx - r, cy - r, cx + r, cy + r], outline=MINT + (70,), width=max(1, round(6 * k)))

    line_w = round((26 if small else 20) * k)
    x0, y0, _ = stars[0]
    x2, y2, _ = stars[2]
    for d in (gd, sd):
        # Gradient along the diagonal is faked with two half-segments in the two end colours.
        mid = (128, 128)
        d.line([p(x0, y0), p(*mid)], fill=EMERALD + (255,), width=line_w)
        d.line([p(*mid), p(x2, y2)], fill=MINT + (255,), width=line_w)
    for i, (x, y, r) in enumerate(stars):
        colour = lerp(EMERALD, MINT, i / 2)
        cx, cy = p(x, y)
        rr = r * k
        gd.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=colour + (255,))
        sd.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=colour + (255,))
    if not small:  # gold accent star: the one warm note, dropped at favicon sizes where it is noise
        gx, gy = p(46, 64)
        gr = 6 * k
        sd.ellipse([gx - gr, gy - gr, gx + gr, gy + gr], fill=GOLD + (235,))
        gd.ellipse([gx - gr * 2, gy - gr * 2, gx + gr * 2, gy + gr * 2], fill=GOLD + (160,))

    glow = glow.filter(ImageFilter.GaussianBlur(canvas_px * (0.016 if small else 0.028)))
    return Image.alpha_composite(glow, sharp)


def render_icon(size, shape):
    """shape: 'rounded' (transparent corners), 'square' (opaque, for apple-touch / maskable)."""
    ss = 4
    px = size * ss
    small = size <= 48
    grad = np.linspace(0, 1, px)[:, None, None]
    top, bottom = np.array(TILE_TOP), np.array(TILE_BOTTOM)
    arr = (top + (bottom - top) * grad).repeat(px, axis=1).astype(np.uint8)
    tile = Image.fromarray(arr, "RGB").convert("RGBA")

    # Faint centre bloom so the tile is not a flat slab.
    bloom = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    ImageDraw.Draw(bloom).ellipse([px * 0.22, px * 0.22, px * 0.78, px * 0.78], fill=EMERALD + (38,))
    tile = Image.alpha_composite(tile, bloom.filter(ImageFilter.GaussianBlur(px * 0.1)))

    # Maskable keeps the mark inside the 80% safe circle (ring diameter 72% * 0.9 = 65%).
    scale = 0.9 if shape == "maskable" else (1.0 if small else 0.96)
    tile = Image.alpha_composite(tile, draw_mark(px, scale, small))

    if shape == "rounded":
        mask = Image.new("L", (px, px), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, px - 1, px - 1], radius=int(px * 0.225), fill=255)
        tile.putalpha(mask)
    else:
        tile = tile.convert("RGB").convert("RGBA")
    return tile.resize((size, size), Image.LANCZOS)


def write_ico(path, images):
    """ICO with one PNG-compressed entry per image (exact per-size renders, no resampling)."""
    blobs = []
    for im in images:
        buf = io.BytesIO()
        im.save(buf, "PNG")
        blobs.append((im.width, buf.getvalue()))
    header = struct.pack("<HHH", 0, 1, len(blobs))
    offset = 6 + 16 * len(blobs)
    entries, data = b"", b""
    for w, blob in blobs:
        entries += struct.pack("<BBBBHHII", w % 256, w % 256, 0, 0, 1, 32, len(blob), offset + len(data))
        data += blob
    path.write_bytes(header + entries + data)


def build_icons():
    for name, size, shape in [
        ("favicon-16.png", 16, "rounded"),
        ("favicon-32.png", 32, "rounded"),
        ("apple-touch-icon.png", 180, "square"),
        ("icon-192.png", 192, "rounded"),
        ("icon-512.png", 512, "rounded"),
        ("icon-maskable-512.png", 512, "maskable"),
    ]:
        render_icon(size, shape).save(PUBLIC / name, optimize=True)
    write_ico(PUBLIC / "favicon.ico", [render_icon(s, "rounded") for s in (16, 32, 48)])


# ───────────────────────────── themed art ─────────────────────────────

THEMES = {
    "light": dict(
        c0=(245, 242, 234), c1=(239, 232, 216), glow=(250, 246, 232),
        emerald=(10, 92, 65), gold=(184, 134, 11), node=(10, 92, 65), spark=(8, 112, 79),
        thread_a=95, orbit_a=44, bokeh_a=26, dust_a=110,
    ),
    "dark": dict(
        c0=(15, 25, 21), c1=(7, 15, 11), glow=(24, 52, 40),
        emerald=(94, 234, 176), gold=(212, 160, 23), node=(94, 234, 176), spark=(214, 255, 238),
        thread_a=105, orbit_a=50, bokeh_a=34, dust_a=150,
    ),
}


def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def ground(w, h, th, glow_xy):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    gx, gy = glow_xy[0] * w, glow_xy[1] * h
    t = np.minimum(1.0, np.hypot((xx - gx) / w, (yy - gy) / h) * 1.35) ** 0.8
    mix = (xx / w) * 0.35 + (yy / h) * 0.25
    c0, c1, g = (np.array(th[k], np.float32) for k in ("c0", "c1", "glow"))
    base = c0 + (c1 - c0) * mix[..., None]
    out = g + (base - g) * t[..., None]
    return Image.fromarray(out.clip(0, 255).astype(np.uint8), "RGB").convert("RGBA")


def render_art(w, h, theme, seed, vis, node_box, glow_xy, out, quality=82):
    """One constellation composition. `vis(x, y)` in 0..1 fades detail so a chosen area stays
    calm for text; node_box = (x0, x1, y0, y1) as fractions where star points may sit."""
    th = THEMES[theme]
    ss = 2
    rnd = random.Random(seed)  # same seed for both themes -> identical composition

    n = 34
    nodes = []
    for _ in range(n):
        x = w * (node_box[0] + (node_box[1] - node_box[0]) * rnd.random() ** 0.8)
        y = h * (node_box[2] + (node_box[3] - node_box[2]) * rnd.random())
        nodes.append((x, y, rnd.uniform(1.6, 4.8) * max(0.8, min(w, h) / 900)))
    edges = set()
    for i, (x, y, _) in enumerate(nodes):
        near = sorted(range(n), key=lambda j: math.hypot(nodes[j][0] - x, nodes[j][1] - y))[1:4]
        for j in near:
            edges.add(tuple(sorted((i, j))))
    edges = sorted(edges)
    dust = [(rnd.uniform(0, w), rnd.uniform(0, h), rnd.uniform(0.8, 2.6), rnd.random()) for _ in range(300)]
    bokeh = [(w * rnd.uniform(0, 1), h * rnd.uniform(0, 1), rnd.uniform(0.012, 0.04) * min(w, h), rnd.random()) for _ in range(20)]
    # Orbit arcs: tilted ellipses around a shared centre, like the mark's ring repeated outward.
    ocx, ocy = w * (node_box[0] + node_box[1]) / 2, h * (node_box[2] + node_box[3]) / 2
    orbits = [(min(w, h) * f * 0.9, min(w, h) * f * 0.42, math.radians(a)) for f, a in ((0.55, -24), (0.85, -24), (1.2, -24))]

    layer = Image.new("RGBA", (w * ss, h * ss), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    for rx, ry, rot in orbits:
        steps = 240
        prev = None
        for s in range(steps + 1):
            t = 2 * math.pi * s / steps
            ex, ey = rx * math.cos(t), ry * math.sin(t)
            pt = (ocx + ex * math.cos(rot) - ey * math.sin(rot), ocy + ex * math.sin(rot) + ey * math.cos(rot))
            if prev:
                a = int(th["orbit_a"] * vis((pt[0] + prev[0]) / 2, (pt[1] + prev[1]) / 2))
                if a > 0:
                    d.line([(prev[0] * ss, prev[1] * ss), (pt[0] * ss, pt[1] * ss)], fill=th["emerald"] + (a,), width=ss)
            prev = pt

    # Threads alternate emerald / gold so the web reads as outlets wired into one.
    for k, (i, j) in enumerate(edges):
        (x1, y1, _), (x2, y2, _) = nodes[i], nodes[j]
        colour = th["gold"] if k % 3 == 0 else th["emerald"]
        a = int(th["thread_a"] * vis((x1 + x2) / 2, (y1 + y2) / 2))
        if a > 0:
            d.line([(x1 * ss, y1 * ss), (x2 * ss, y2 * ss)], fill=colour + (a,), width=ss)
    for x, y, r, kk in dust:
        a = int(th["dust_a"] * (0.2 + 0.8 * kk) * vis(x, y))
        d.ellipse([(x - r / 2) * ss, (y - r / 2) * ss, (x + r / 2) * ss, (y + r / 2) * ss], fill=th["gold"] + (a,))
    layer = layer.resize((w, h), Image.LANCZOS)

    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    for x, y, r, kk in bokeh:
        g.ellipse([x - r, y - r, x + r, y + r], fill=th["node"] + (int(th["bokeh_a"] * (0.4 + kk) * vis(x, y)),))
    for k, (x, y, r) in enumerate(nodes):
        colour = th["gold"] if k % 5 == 0 else th["node"]
        R = r * 3.4
        g.ellipse([x - R, y - R, x + R, y + R], fill=colour + (int(64 * vis(x, y)) + 6,))
    glow = glow.filter(ImageFilter.GaussianBlur(max(6, min(w, h) * 0.012)))

    sharp = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    s = ImageDraw.Draw(sharp)
    for k, (x, y, r) in enumerate(nodes):
        a = int(255 * (0.25 + 0.75 * vis(x, y)))
        colour = th["gold"] if k % 5 == 0 else th["spark"]
        s.ellipse([x - r, y - r, x + r, y + r], fill=colour + (a,))
        if r > 4.6:  # four-point glint on the brightest stars
            for dx, dy in ((1, 0), (0, 1)):
                s.line([(x - dx * r * 3, y - dy * r * 3), (x + dx * r * 3, y + dy * r * 3)], fill=colour + (a // 2,), width=1)

    img = Image.alpha_composite(ground(w, h, th, glow_xy), glow)
    img = Image.alpha_composite(img, layer)
    img = Image.alpha_composite(img, sharp).convert("RGB")
    # Fine grain breaks up gradient banding; kept faint so the WebP stays small.
    noise = Image.effect_noise((w, h), 18).convert("L")
    img = Image.blend(img, Image.merge("RGB", (noise, noise, noise)), 0.02)
    if out is not None:
        img.save(out, "WEBP", quality=quality, method=6)
    return img


def hero_vis(w):
    # Left ~55% calm: detail ramps in from 50% to 72% of the width.
    return lambda x, y: smoothstep(0.50 * w, 0.72 * w, x)


def auth_vis(h):
    # Copy sits at the bottom of the side panel; keep detail in the upper two thirds.
    return lambda x, y: 1 - smoothstep(0.55 * h, 0.92 * h, y)


def build_art():
    ART.mkdir(exist_ok=True)
    for theme in THEMES:
        w, h = 2400, 560
        render_art(w, h, theme, 2026, hero_vis(w), (0.46, 1.0, 0.08, 0.92), (0.78, 0.45), ART / f"hero-{theme}.webp")
        w, h = 1200, 1500
        render_art(w, h, theme, 7, auth_vis(h), (0.06, 0.96, 0.05, 0.68), (0.55, 0.3), ART / f"auth-{theme}.webp", quality=80)


# ───────────────────────────── og image ─────────────────────────────

def spaced_text(draw, xy, text, font, fill, tracking):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill)
        x += draw.textlength(ch, font=font) + tracking


def build_og():
    w, h = 1200, 630
    img = render_art(w, h, "dark", 99, lambda x, y: smoothstep(0.42 * w, 0.8 * w, x), (0.5, 1.0, 0.1, 0.9), (0.8, 0.45), None).convert("RGBA")
    mark = draw_mark(1024, 1.0, False).resize((256, 256), Image.LANCZOS)
    img.alpha_composite(mark, (86, 64))
    d = ImageDraw.Draw(img)
    bold = ImageFont.truetype("C:/Windows/Fonts/segoeuib.ttf", 112)
    body = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 34)
    spaced_text(d, (86, 340), "ORION", bold, (232, 245, 238), 14)
    d.text((90, 512), "One live dashboard for every outlet,", font=body, fill=(168, 196, 183))
    d.text((90, 556), "brand and delivery channel.", font=body, fill=(168, 196, 183))
    img.convert("RGB").save(PUBLIC / "og-image.png", optimize=True)


if __name__ == "__main__":
    build_icons()
    build_art()
    build_og()
    print("ok")
