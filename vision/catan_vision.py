#!/usr/bin/env python3
"""Camera pipeline for table mode: finds settlements on the projected board.

Runs on the Raspberry Pi with the camera module (rpicam-still). Three steps:

  calibrate  Press C on the board first (black screen, a white dot on every
             corner, four coloured anchor dots). Works out where each corner
             of the board is in the camera image and saves it.
  reference  Press C again (normal board), with no pieces on it. Saves how
             each corner looks while empty.
  detect     Takes a photo and reports which corners now hold a piece.

Each step writes an annotated photo next to its data so you can check it.
Data lives in ~/catan-vision (override with --data). Needs numpy and Pillow.

    python3 vision/catan_vision.py calibrate --size standard
    python3 vision/catan_vision.py reference
    python3 vision/catan_vision.py detect
"""
import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

# --- Board geometry: must match src/model.ts (generateBoard, pointKey) -------
HEX_SIZE = 100.0
HEX_WIDTH = math.sqrt(3) * HEX_SIZE
ROWS = {"standard": [3, 4, 5, 4, 3], "large": [3, 4, 5, 6, 5, 4, 3]}
ANCHOR_NAMES = ["red", "green", "blue", "magenta"]

# Camera settings that suit a bright projection in a dark room.
WIDTH, HEIGHT = 1296, 972
SHUTTER_BOARD = 30000  # us; normal board
SHUTTER_CALIB = 15000  # us; dots on black


def js_round(x):
    """Math.round in JavaScript rounds .5 up, Python's round() does not."""
    return math.floor(x + 0.5)


def board_vertices(size):
    rows = ROWS[size]
    n = len(rows)
    verts = {}
    for r, length in enumerate(rows):
        for i in range(length):
            cx = (i - (length - 1) / 2) * HEX_WIDTH
            cy = (r - (n - 1) / 2) * 1.5 * HEX_SIZE
            for k in range(6):
                a = math.radians(-90 + 60 * k)
                x, y = cx + HEX_SIZE * math.cos(a), cy + HEX_SIZE * math.sin(a)
                verts[f"{js_round(x)},{js_round(y)}"] = (float(js_round(x)), float(js_round(y)))
    return verts


def anchors(verts):
    """Same choice as calibrationAnchors() in src/model.ts."""
    keys = list(verts)
    rules = [
        lambda p: (p[1], p[0]),
        lambda p: (-p[0], p[1]),
        lambda p: (-p[1], -p[0]),
        lambda p: (p[0], -p[1]),
    ]
    return [min(keys, key=lambda k: rule(verts[k])) for rule in rules]


# --- Camera -------------------------------------------------------------------
CAM = {"name": "ribbon", "settings": None}


def capture(path, shutter=None, awb=None):
    """One photo from the chosen camera. With locked settings (from the exposure
    trial in dual_capture.py) the shutter/awb arguments are ignored."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import dual_capture as dc

    st = CAM["settings"]
    if st:
        if CAM["name"] == "usb":
            dc.shoot_usb(path, st["usb_exposure"])
        else:
            dc.RIBBON_AWB = st.get("ribbon_awb", dc.RIBBON_AWB)
            dc.shoot_ribbon(path, st["ribbon_shutter"])
    else:
        cmd = [
            "rpicam-still", "-n", "-t", "1200", "--width", str(WIDTH), "--height", str(HEIGHT),
            "--shutter", str(shutter), "--gain", "1", "--awbgains", awb or "1.5,1.5", "-o", str(path),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0:
            sys.exit("Camera capture failed:\n" + res.stderr[-800:])
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)


# --- Geometry helpers -----------------------------------------------------------
def homography(src, dst):
    a = []
    for (x, y), (u, v) in zip(src, dst):
        a.append([-x, -y, -1, 0, 0, 0, u * x, u * y, u])
        a.append([0, 0, 0, -x, -y, -1, v * x, v * y, v])
    _, _, vt = np.linalg.svd(np.asarray(a))
    h = vt[-1].reshape(3, 3)
    return h / h[2, 2]


def apply_h(h, p):
    x, y, w = h @ np.array([p[0], p[1], 1.0])
    return (x / w, y / w)


def blobs(mask):
    """Connected bright regions as (area, centre_x, centre_y, pixel_index_arrays)."""
    ys, xs = np.nonzero(mask)
    todo = set(zip(ys.tolist(), xs.tolist()))
    out = []
    while todo:
        seed = todo.pop()
        stack, pts = [seed], [seed]
        while stack:
            y, x = stack.pop()
            for n in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if n in todo:
                    todo.remove(n)
                    stack.append(n)
                    pts.append(n)
        py = np.array([q[0] for q in pts])
        px = np.array([q[1] for q in pts])
        out.append((len(pts), float(px.mean()), float(py.mean()), (py, px)))
    return out


def find_anchors(img):
    """The four big round dots, named by tint-corrected colour.

    Returns four (x, y) in ANCHOR_NAMES order; a dot the camera cannot see is None
    (at most one). Colours are divided by the white dots' own colour first, since
    the camera tints everything. Round, so frame glints (long bars) are ignored.
    """
    v = img.max(axis=2)
    thr = max(30.0, float(np.percentile(v, 99.9)) * 0.25)
    found = [b for b in blobs(v > thr) if b[0] >= 10]
    if len(found) < 8:
        return None, "too few bright dots seen"

    def roundish(b):
        ys, xs = b[3]
        w, h = xs.max() - xs.min() + 1, ys.max() - ys.min() + 1
        return 0.55 <= b[0] / (w * h) <= 0.95 and 0.6 <= w / h <= 1.7

    typical = float(np.median([b[0] for b in found]))
    big = sorted((b for b in found if b[0] >= 1.8 * typical and roundish(b)), key=lambda b: -b[0])[:4]
    small = [b for b in found if b[0] < 1.8 * typical and roundish(b)]
    if len(big) < 3 or len(small) < 6:
        return None, f"found {len(big)} big round dots and {len(small)} small ones"
    white = np.mean([img[b[3]].mean(axis=0) for b in small], axis=0) + 1
    cols = [img[b[3]].mean(axis=0) / white for b in big]
    left = list(range(len(big)))
    named = {}
    for name, score in (("red", lambda c: c[0] / (c[1] + c[2] + 0.05)), ("green", lambda c: c[1] / (c[0] + c[2] + 0.05))):
        i = max(left, key=lambda j: score(cols[j]))
        named[name] = i
        left.remove(i)
    if len(left) == 2:
        i, j = left
        named["magenta"], named["blue"] = (i, j) if cols[i][0] / cols[i][2] > cols[j][0] / cols[j][2] else (j, i)
    else:
        i = left[0]
        named["magenta" if cols[i][0] / cols[i][2] > 0.3 else "blue"] = i
    return [(big[named[n]][1], big[named[n]][2]) if n in named else None for n in ANCHOR_NAMES], ""


def find_anchors_by_position(img):
    """For a camera that sees the board the same way up as the board itself (the
    USB camera). The four anchors are the most strongly tinted round dots, and are
    named by where they sit: top=red, right=green, bottom=blue, left=magenta."""
    v = img.max(axis=2)
    thr = max(30.0, float(np.percentile(v, 99.9)) * 0.25)
    found = [b for b in blobs(v > thr) if b[0] >= 20]

    def roundish(b):
        ys, xs = b[3]
        w, h = xs.max() - xs.min() + 1, ys.max() - ys.min() + 1
        return 0.55 <= b[0] / (w * h) <= 0.95 and 0.6 <= w / h <= 1.7

    found = [b for b in found if roundish(b)]
    if len(found) < 12:
        return None, "too few round dots seen"
    chroma = [img[b[3]].mean(axis=0) / (img[b[3]].mean(axis=0).sum() + 1e-6) for b in found]
    white = np.median(chroma, axis=0)
    far = np.array([np.linalg.norm(c - white) for c in chroma])
    cand = [found[i] for i in np.argsort(-far)[:10]]
    top = min(cand, key=lambda b: b[2])
    right = max(cand, key=lambda b: b[1])
    bottom = max(cand, key=lambda b: b[2])
    left = min(cand, key=lambda b: b[1])
    if len({id(top), id(right), id(bottom), id(left)}) < 4:
        return None, "could not tell the four edge anchors apart"
    return [(top[1], top[2]), (right[1], right[2]), (bottom[1], bottom[2]), (left[1], left[2])], ""


def spacing(h, p):
    """Camera pixels per HEX_SIZE board units around board point p."""
    a = apply_h(h, p)
    b = apply_h(h, (p[0] + HEX_SIZE, p[1]))
    c = apply_h(h, (p[0], p[1] + HEX_SIZE))
    return (math.dist(a, b) + math.dist(a, c)) / 2


def disc(shape, cx, cy, r):
    ys, xs = np.ogrid[: shape[0], : shape[1]]
    return (xs - cx) ** 2 + (ys - cy) ** 2 <= r * r


# --- Steps ------------------------------------------------------------------------
def cmd_calibrate(args, data):
    verts = board_vertices(args.size)
    full = CAM["settings"]
    if full:
        CAM["settings"] = dict(full, ribbon_shutter=max(2000, full["ribbon_shutter"] // 5),
                               usb_exposure=max(5, full["usb_exposure"] // 5))
    img = capture(data / "calibrate.jpg", SHUTTER_CALIB)
    CAM["settings"] = full
    akeys = anchors(verts)
    found, why = find_anchors_by_position(img) if CAM["name"] == "usb" else find_anchors(img)
    if found is None:
        sys.exit(f"Could not find the calibration dots ({why}). Is the pattern showing?")
    if None in found:
        # One anchor is outside the camera's view: fit a plain affine map to the other three.
        pairs = [(verts[k], f) for k, f in zip(akeys, found) if f is not None]
        A = np.array([[p[0], p[1], 1.0] for p, _ in pairs])
        sol = np.linalg.solve(A, np.array([f for _, f in pairs]))
        h = np.vstack([sol.T, [0.0, 0.0, 1.0]])
        found = [f if f is not None else apply_h(h, verts[k]) for k, f in zip(akeys, found)]
        print("  (one anchor not visible; fitted from the other three)")
    else:
        h = homography([verts[k] for k in akeys], found)

    # Snap each predicted corner to the white dot actually seen there.
    v = img.max(axis=2)
    thr = max(60.0, float(np.percentile(v, 99.5)) * 0.5)
    corners, misses = {}, 0
    for k, p in verts.items():
        px, py = apply_h(h, p)
        r = 0.3 * spacing(h, p)
        x0, x1 = int(max(0, px - r)), int(min(WIDTH, px + r + 1))
        y0, y1 = int(max(0, py - r)), int(min(HEIGHT, py + r + 1))
        win = v[y0:y1, x0:x1] > thr
        if k not in akeys and win.sum() >= 4:
            ys, xs = np.nonzero(win)
            px, py = x0 + xs.mean(), y0 + ys.mean()
        elif k not in akeys:
            misses += 1
        corners[k] = [round(px, 1), round(py, 1)]

    radius = float(np.median([spacing(h, p) for p in verts.values()])) * 0.2
    out = {"size": args.size, "corners": corners, "patch_radius": round(radius, 1),
           "homography": h.tolist(), "anchors": dict(zip(ANCHOR_NAMES, found))}
    (data / "calibration.json").write_text(json.dumps(out, indent=1))

    vis = Image.open(data / "calibrate.jpg").convert("RGB")
    d = ImageDraw.Draw(vis)
    for x, y in corners.values():
        d.ellipse([x - radius, y - radius, x + radius, y + radius], outline=(0, 255, 255), width=2)
    for (x, y), name in zip(found, ANCHOR_NAMES):
        d.text((x + 12, y - 6), name, fill=(255, 255, 0))
    vis.save(data / "calibrate-check.jpg")
    print(f"Calibrated {len(corners)} corners ({misses} not seen, placed from the fit). "
          f"Patch radius {radius:.1f}px. Check {data / 'calibrate-check.jpg'}")


def load_calibration(data):
    f = data / "calibration.json"
    if not f.exists():
        sys.exit("No calibration yet: run the calibrate step first.")
    return json.loads(f.read_text())


def patch_stats(img, cal):
    r = cal["patch_radius"]
    out = {}
    for k, (x, y) in cal["corners"].items():
        x0, x1 = int(max(0, x - r)), int(min(WIDTH, x + r + 1))
        y0, y1 = int(max(0, y - r)), int(min(HEIGHT, y + r + 1))
        sub = img[y0:y1, x0:x1]
        m = disc(sub.shape, x - x0, y - y0, r)
        out[k] = sub[m]  # N x 3 pixels
    return out


def cmd_reference(args, data):
    cal = load_calibration(data)
    img = capture(data / "reference.jpg", SHUTTER_BOARD)
    np.save(data / "reference.npy", img)
    print(f"Saved the empty-board reference ({len(cal['corners'])} corners). "
          f"Retake it after a new board, a zoom/rotation change or moving the camera.")


PIECE_COLORS = {
    "red": (215, 38, 61), "blue": (30, 111, 217), "white": (242, 242, 242),
    "orange": (242, 140, 40), "green": (46, 158, 68), "brown": (139, 90, 43),
}


def colour_guess(rgb):
    """Rough guess from chromaticity; projected light tints pieces, so treat as a hint."""
    s = sum(rgb) + 1e-6
    c = np.array(rgb) / s
    best = min(PIECE_COLORS, key=lambda n: np.linalg.norm(c - np.array(PIECE_COLORS[n]) / sum(PIECE_COLORS[n])))
    return best


def cmd_detect(args, data):
    cal = load_calibration(data)
    ref_file = data / "reference.npy"
    if not ref_file.exists():
        sys.exit("No reference yet: run the reference step with an empty board first.")
    ref = np.load(ref_file)
    img = capture(data / "detect.jpg", SHUTTER_BOARD)

    # Even out overall brightness changes (projector dimming, room light).
    gain = float(np.median(img) + 1) / float(np.median(ref) + 1)
    now, before = patch_stats(img, cal), patch_stats(ref / 1.0 * gain, cal)

    model = None if args.no_model else load_model(data)
    results = {}
    for k in cal["corners"]:
        diff = np.abs(now[k] - before[k]).mean(axis=1)  # per pixel
        score = float(diff.mean())
        occupied = score >= args.threshold
        entry = {"score": round(score, 1), "occupied": bool(occupied)}
        if model:
            # Compare the live corner with "empty" and with each learned piece
            # colour as it would look under this corner's light.
            E, L = before[k].mean(axis=0), now[k].mean(axis=0)
            d_empty = float(np.abs(L - E).mean())
            d = {n: float(np.abs(L - M @ E).mean()) for n, M in model.items()}
            best = min(d, key=d.get)
            occupied = d_empty >= args.min_change and d[best] < args.ratio * d_empty
            entry.update({"occupied": bool(occupied), "empty_dist": round(d_empty, 1),
                          "piece_dist": {n: round(v, 1) for n, v in d.items()}})
            if occupied:
                entry["colour"] = best
        if occupied and not model:
            changed = now[k][diff >= args.threshold] if (diff >= args.threshold).any() else now[k]
            rgb = changed.mean(axis=0)
            entry["rgb"] = [int(c) for c in rgb]
            entry["colour_guess"] = colour_guess(rgb)
        results[k] = entry

    found = {k: e for k, e in results.items() if e["occupied"]}
    (data / "detect.json").write_text(json.dumps({"threshold": args.threshold, "corners": results}, indent=1))

    vis = Image.open(data / "detect.jpg").convert("RGB")
    d = ImageDraw.Draw(vis)
    r = cal["patch_radius"]
    for k, (x, y) in cal["corners"].items():
        e = results[k]
        col = (255, 60, 60) if e["occupied"] else (90, 90, 90)
        d.ellipse([x - r, y - r, x + r, y + r], outline=col, width=3 if e["occupied"] else 1)
        if e["occupied"]:
            d.text((x + r + 2, y - 6), f"{e['score']:.0f} {e.get('colour') or e['colour_guess']}", fill=(255, 255, 0))
    vis.save(data / "detect-check.jpg")

    scores = sorted((e["score"] for e in results.values()), reverse=True)
    print(f"{len(found)} corner(s) with a piece (threshold {args.threshold}).")
    for k, e in sorted(found.items(), key=lambda kv: -kv[1]["score"]):
        print(f"  {k:>10}  score {e['score']:5.1f}  looks {e.get('colour') or e['colour_guess']}")
    print("Highest scores:", ", ".join(f"{s:.0f}" for s in scores[:8]))
    print(f"Check {data / 'detect-check.jpg'}")


# --- Colour learning ------------------------------------------------------------
# The board shows plain shades (the board's own tile colours plus white and pure
# red/green/blue) while pieces of known colour sit on known corners. For each
# piece colour we fit a 3x3 matrix M so that  piece_colour ~= M @ surface_colour,
# where surface_colour is how the bare board looks under the same light. In a
# game, the empty-board reference tells us the light at each corner, so M
# predicts how each player's piece would look there.
SHADES = [
    "#ffffff", "#18582e", "#9a4a2e", "#b3f2a0", "#d7aa37", "#92967c",
    "#cccfa7", "#174a73", "#ff0000", "#00ff00", "#0000ff", "#808080",
]
SHUTTER_LEARN = 28000  # us; long enough for clear photos, short enough not to wash out
SHADE_PORT = 8765


class ShadeServer:
    """Tiny local web service the board polls (when opened with ?remote)."""

    def __init__(self):
        import http.server
        import threading

        self.color = None
        outer = self

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body = json.dumps({"color": outer.color}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", SHADE_PORT), H)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()


def piece_and_surface(img, x, y, r):
    """Mean colour on the corner disc, and median colour of a ring around it."""
    R = int(r * 3.2) + 1
    x0, y0 = int(max(0, x - R)), int(max(0, y - R))
    sub = img[y0 : int(min(HEIGHT, y + R + 1)), x0 : int(min(WIDTH, x + R + 1))]
    ys, xs = np.ogrid[: sub.shape[0], : sub.shape[1]]
    d2 = (xs - (x - x0)) ** 2 + (ys - (y - y0)) ** 2
    inner = sub[d2 <= r * r]
    ring = sub[(d2 >= (1.9 * r) ** 2) & (d2 <= (3.2 * r) ** 2)]
    return inner.mean(axis=0), np.median(ring, axis=0)


def cmd_learn(args, data):
    import time

    cal = load_calibration(data)
    pieces = {}
    for item in args.piece:
        name, _, key = item.partition("=")
        if key not in cal["corners"]:
            sys.exit(f"Unknown corner {key!r} for {name}.")
        pieces[name] = key
    if not pieces:
        sys.exit("Give pieces as --piece colour=corner, e.g. --piece red=260,50")

    run_dir = data / ("learn-" + time.strftime("%Y%m%d-%H%M%S"))  # every photo is kept
    run_dir.mkdir(parents=True, exist_ok=True)
    server = ShadeServer()
    pairs = {n: [] for n in pieces}
    try:
        for i, shade in enumerate(SHADES):
            server.color = shade
            time.sleep(1.5)
            img = capture(run_dir / f"shade-{i:02d}.jpg", SHUTTER_LEARN)
            for n, k in pieces.items():
                x, y = cal["corners"][k]
                piece, surf = piece_and_surface(img, x, y, cal["patch_radius"])
                ok = piece.max() < 245 and surf.max() < 245 and surf.max() > 8
                pairs[n].append({"shade": shade, "piece": piece.round(1).tolist(),
                                 "surface": surf.round(1).tolist(), "used": bool(ok)})
            print(f"  shade {shade} done")
    finally:
        server.color = None
        time.sleep(0.8)
        server.close()

    model = {"pieces": {}, "shades": SHADES}
    for n, rows in pairs.items():
        use = [r for r in rows if r["used"]]
        if len(use) < 4:
            print(f"  {n}: only {len(use)} usable shades, skipped")
            continue
        S = np.array([r["surface"] for r in use])
        P = np.array([r["piece"] for r in use])
        M, *_ = np.linalg.lstsq(S, P, rcond=None)  # P ~= S @ M
        err = float(np.abs(S @ M - P).mean())
        # How far this piece is from looking like bare surface, on average.
        contrast = float(np.abs(P - S).mean())
        model["pieces"][n] = {"matrix": M.T.tolist(), "fit_error": round(err, 2),
                              "contrast": round(contrast, 1), "samples": rows}
        print(f"  {n:7}: fit error {err:5.1f}, differs from bare board by {contrast:5.1f} on average")
    (data / "colours.json").write_text(json.dumps(model, indent=1))
    print(f"Saved {data / 'colours.json'}; photos in {run_dir}")


def load_model(data):
    f = data / "colours.json"
    if not f.exists():
        return None
    m = json.loads(f.read_text())
    return {n: np.array(v["matrix"]) for n, v in m["pieces"].items()}


# --- Flicker scan ------------------------------------------------------------------
# Flash black, white, red, green and blue over the whole board and photograph each.
# Subtracting the black frame leaves only the projector's light, and the plain
# shades cancel the board image, so the surface is flat and a piece shows as a
# deviation from the surface around it. No empty-board reference is needed.
FLICKER = [("black", "#000000"), ("white", "#ffffff"), ("red", "#ff0000"),
           ("green", "#00ff00"), ("blue", "#0000ff")]


def cmd_scan(args, data):
    import time

    cal = load_calibration(data)
    server = ShadeServer()
    frames = {}
    try:
        for name, col in FLICKER:
            server.color = col
            time.sleep(1.2)
            shots = [capture(data / f"flicker-{name}.jpg", args.shutter, args.awb) for _ in range(args.avg)]
            frames[name] = np.mean(shots, axis=0)  # averaging cuts noise
    finally:
        server.color = None
        time.sleep(0.8)
        server.close()

    dark = frames["black"]
    lit = {n: np.clip(frames[n] - dark, 0, None) for n in ("white", "red", "green", "blue")}
    r = cal["patch_radius"]
    results = {}
    for k, (x, y) in cal["corners"].items():
        devs, ratios = [], {}
        for n, a in lit.items():
            inner, ring = piece_and_surface(a, x, y, r)
            rel = np.abs(inner - ring) / (ring + 8.0)
            devs.append(float(rel.max()))
            ratios[n] = (inner / (ring + 8.0)).round(2).tolist()
        results[k] = {"score": round(max(devs), 2), "occupied": bool(max(devs) >= args.threshold),
                      "ratio_inner_to_surface": ratios}
    found = {k: e for k, e in results.items() if e["occupied"]}
    (data / "scan.json").write_text(json.dumps({"threshold": args.threshold, "corners": results}, indent=1))

    vis = Image.fromarray(np.clip(lit["white"] * 1.0, 0, 255).astype("uint8")).convert("RGB")
    d = ImageDraw.Draw(vis)
    for k, (x, y) in cal["corners"].items():
        e = results[k]
        col = (255, 60, 60) if e["occupied"] else (90, 90, 90)
        d.ellipse([x - r, y - r, x + r, y + r], outline=col, width=3 if e["occupied"] else 1)
        if e["occupied"]:
            d.text((x + r + 2, y - 6), f"{e['score']:.2f}", fill=(255, 255, 0))
    vis.save(data / "scan-check.jpg")
    scores = sorted((e["score"] for e in results.values()), reverse=True)
    print(f"{len(found)} corner(s) with a piece (threshold {args.threshold}).")
    for k, e in sorted(found.items(), key=lambda kv: -kv[1]["score"]):
        print(f"  {k:>10}  score {e['score']:.2f}")
    print("Highest scores:", ", ".join(f"{v:.2f}" for v in scores[:10]))
    print(f"Check {data / 'scan-check.jpg'}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", type=Path, default=None)
    ap.add_argument("--camera", choices=["ribbon", "usb"], default="ribbon")
    ap.add_argument("--locked", action="store_true", help="use the locked settings from dual_capture.py trial")
    sub = ap.add_subparsers(dest="step", required=True)
    c = sub.add_parser("calibrate")
    c.add_argument("--size", choices=sorted(ROWS), default="standard")
    sub.add_parser("reference")
    d = sub.add_parser("detect")
    d.add_argument("--threshold", type=float, default=30.0)
    d.add_argument("--no-model", action="store_true", help="ignore learned colours")
    d.add_argument("--min-change", type=float, default=6.0)
    d.add_argument("--ratio", type=float, default=0.6, help="piece must match this much better than empty")
    sc = sub.add_parser("scan")
    sc.add_argument("--threshold", type=float, default=0.35)
    sc.add_argument("--shutter", type=int, default=24000)
    sc.add_argument("--awb", default="2.4,1.0", help="red,blue gains; balances the cyan tint")
    sc.add_argument("--avg", type=int, default=4, help="photos averaged per shade")
    l = sub.add_parser("learn")
    l.add_argument("--piece", action="append", default=[], help="colour=corner, e.g. red=260,50")
    args = ap.parse_args()
    global WIDTH, HEIGHT
    CAM["name"] = args.camera
    if args.locked:
        CAM["settings"] = json.loads((Path.home() / "catan-vision" / "dual" / "settings.json").read_text())
        WIDTH, HEIGHT = (1920, 1080) if args.camera == "usb" else (2592, 1944)
    if args.data is None:
        args.data = Path.home() / "catan-vision" / (args.camera if args.locked else ".")
    args.data = Path(args.data)
    args.data.mkdir(parents=True, exist_ok=True)
    {"calibrate": cmd_calibrate, "reference": cmd_reference, "detect": cmd_detect, "learn": cmd_learn, "scan": cmd_scan}[args.step](args, args.data)


if __name__ == "__main__":
    main()
