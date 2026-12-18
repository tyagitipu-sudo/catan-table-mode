"""Draws the grain and brick tile art (assets/tiles/tile-wheat.png, tile-brick.png).

Run: python3 scripts/draw-tiles.py
Keeps each tile's existing round resource badge and redraws the terrain around it
with bold shapes and strong contrast so it reads clearly on a projector.
"""
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw

W, H = 345, 398
S = 3  # supersampling for smooth edges
TILES = Path(__file__).resolve().parent.parent / "assets" / "tiles"
BADGE_C = (172, 108)  # centre of the resource badge
ORIGINALS = Path(__file__).resolve().parent / "tile-originals"  # icon source


def hex_mask():
    m = Image.new("L", (W * S, H * S), 0)
    pts = [(172.5, 0), (345, 99.5), (345, 298.5), (172.5, 398), (0, 298.5), (0, 99.5)]
    ImageDraw.Draw(m).polygon([(x * S, y * S) for x, y in pts], fill=255)
    return m


def finish(img, name):
    """Clip to the hex, downscale, add the resource badge and save."""
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    out.paste(img, (0, 0), hex_mask())
    out = out.resize((W, H), Image.LANCZOS)
    # Fresh badge: a soft cream disc, then only the icon's strongly coloured
    # pixels from the original tile (committed version), so no old art shows through.
    src = Image.open(ORIGINALS / name).convert("RGBA")
    cx, cy = BADGE_C
    disc = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(disc).ellipse([cx - 48, cy - 48, cx + 48, cy + 48], fill=(250, 242, 222, 225))
    out = Image.alpha_composite(out, disc)
    px, op = src.load(), out.load()
    for y in range(cy - 46, cy + 47):
        for x in range(cx - 46, cx + 47):
            r, g, b, a = px[x, y]
            if (x - cx) ** 2 + (y - cy) ** 2 <= 44 ** 2 and max(r, g, b) - min(r, g, b) > 75:
                op[x, y] = (r, g, b, 255)
    out.save(TILES / name)


def wheat():
    rnd = random.Random(7)
    img = Image.new("RGBA", (W * S, H * S), (226, 172, 38, 255))
    d = ImageDraw.Draw(img)
    # Field bands, alternating gold tones, slanted like ploughed rows.
    band = 46 * S
    for i in range(-12, 20):
        y0 = i * band
        col = (238, 190, 52) if i % 2 else (205, 145, 24)
        d.polygon([(0, y0), (W * S, y0 - 120 * S), (W * S, y0 - 120 * S + band), (0, y0 + band)], fill=col)
    # Wheat stalks: stem + head of grains, in rows.
    for row in range(9):
        for k in range(9):
            x = (k * 40 + (row % 2) * 20 + rnd.uniform(-6, 6) + 4) * S
            y = (150 + row * 30 - k * 4 + rnd.uniform(-4, 4)) * S
            lean = rnd.uniform(-6, 6) * S
            stem_col = (146, 98, 10)
            d.line([(x, y + 34 * S), (x + lean, y)], fill=stem_col, width=3 * S)
            for g in range(5):
                gy = y - g * 7 * S
                gx = x + lean * (1 + g * 0.08)
                for side in (-1, 1):
                    d.ellipse(
                        [gx + side * 5 * S - 4 * S, gy - 6 * S, gx + side * 5 * S + 4 * S, gy + 6 * S],
                        fill=(250, 214, 90), outline=(150, 100, 12), width=S,
                    )
            d.ellipse([x + lean - 3 * S, y - 46 * S, x + lean + 3 * S, y - 34 * S],
                      fill=(250, 214, 90), outline=(150, 100, 12), width=S)
    finish(img, "tile-wheat.png")


def brick():
    rnd = random.Random(3)
    img = Image.new("RGBA", (W * S, H * S), (150, 72, 40, 255))
    d = ImageDraw.Draw(img)
    # Clay ground with darker patches.
    for _ in range(70):
        x, y, r = rnd.uniform(0, W) * S, rnd.uniform(0, H) * S, rnd.uniform(8, 26) * S
        d.ellipse([x - r, y - r * 0.6, x + r, y + r * 0.6], fill=(128, 58, 32))
    mortar = (92, 40, 22)

    def stack(cx, base, cols, rows):
        bw, bh = 30 * S, 14 * S
        for r in range(rows):
            n = cols - r // 2
            off = (r % 2) * bw / 2 + (cols - n) * bw / 2
            for c in range(n):
                x0 = cx - cols * bw / 2 + off + c * bw
                y0 = base - (r + 1) * bh
                shade = rnd.choice([(204, 78, 46), (186, 66, 38), (214, 92, 56)])
                d.rectangle([x0, y0, x0 + bw, y0 + bh], fill=shade, outline=mortar, width=2 * S)
                d.line([(x0 + 3 * S, y0 + 3 * S), (x0 + bw - 3 * S, y0 + 3 * S)], fill=(236, 128, 90), width=S)

    stack(95 * S, 270 * S, 4, 6)
    stack(255 * S, 255 * S, 4, 5)
    stack(175 * S, 360 * S, 6, 6)
    stack(60 * S, 350 * S, 2, 3)
    stack(290 * S, 345 * S, 2, 3)
    finish(img, "tile-brick.png")


wheat()
brick()
