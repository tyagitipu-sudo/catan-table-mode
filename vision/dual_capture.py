#!/usr/bin/env python3
"""Both cameras at full resolution, with the exposure found once and then locked.

  trial   Shows plain white on the board and sweeps exposure on each camera to
          find the brightest setting that does not clip. Saves settings.json.
  shoot   Takes the flicker set (black, white, red, green, blue) from both
          cameras with those locked settings. Run it after each player move.

    python3 vision/dual_capture.py trial
    python3 vision/dual_capture.py shoot

The board must be open with ?remote. Data goes to ~/catan-vision/dual.
"""
import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from catan_vision import ShadeServer  # noqa: E402

RIBBON_SIZE = (2592, 1944)  # OV5647 full sensor
USB_SIZE = (1920, 1080)  # largest the USB camera offers
USB_DEV = "/dev/video1"
SHADES = [("black", "#000000"), ("white", "#ffffff"), ("red", "#ff0000"),
          ("green", "#00ff00"), ("blue", "#0000ff")]
RIBBON_SWEEP = [6000, 10000, 16000, 24000, 36000, 54000]  # shutter, microseconds
USB_SWEEP = [20, 40, 80, 160, 320, 640]  # exposure_time_absolute, units of 100 us
RIBBON_AWB = "2.4,1.0"


def shoot_ribbon(path, shutter):
    cmd = ["rpicam-still", "-n", "-t", "1200", "--width", str(RIBBON_SIZE[0]), "--height", str(RIBBON_SIZE[1]),
           "--shutter", str(shutter), "--gain", "1", "--awbgains", RIBBON_AWB, "-o", str(path)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.exit("Ribbon camera failed:\n" + r.stderr[-600:])


def usb_controls(exposure):
    subprocess.run(["v4l2-ctl", "-d", USB_DEV, "-c",
                    f"auto_exposure=1,exposure_time_absolute={exposure},gain=0,"
                    f"white_balance_automatic=0,white_balance_temperature=5500,exposure_dynamic_framerate=0"],
                   capture_output=True)


def shoot_usb(path, exposure):
    usb_controls(exposure)
    cmd = ["ffmpeg", "-loglevel", "error", "-y", "-f", "v4l2", "-input_format", "mjpeg",
           "-video_size", f"{USB_SIZE[0]}x{USB_SIZE[1]}", "-i", USB_DEV,
           "-frames:v", "20", "-update", "1", str(path)]  # last of 20 frames, after settling
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if r.returncode:
        sys.exit("USB camera failed:\n" + r.stderr[-600:])


def lit_stats(path):
    """Brightness of the lit board area, and how much of it is clipped."""
    a = np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)
    v = a.max(axis=2)
    lit = v > 0.5 * np.percentile(v, 99.5)
    if lit.sum() < 1000:
        return {"lit_px": int(lit.sum()), "mean": 0, "clipped": 0.0}
    return {"lit_px": int(lit.sum()), "mean": round(float(np.median(v[lit])), 1),
            "clipped": round(float((v[lit] >= 250).mean()), 4)}


def show(server, colour, settle=1.4):
    server.color = colour
    time.sleep(settle)


def pick(rows):
    """Brightest setting whose median level is under 215 and clipping under 0.5%."""
    ok = [r for r in rows if r["mean"] <= 215 and r["clipped"] <= 0.005 and r["mean"] > 0]
    return (ok[-1] if ok else min(rows, key=lambda r: r["clipped"]))["setting"]


def cmd_trial(args, data):
    server = ShadeServer()
    rows = {"ribbon": [], "usb": []}
    try:
        show(server, "#ffffff")
        for s in RIBBON_SWEEP:
            p = data / f"trial-ribbon-{s}.jpg"
            shoot_ribbon(p, s)
            rows["ribbon"].append({"setting": s, **lit_stats(p)})
            print("  ribbon shutter", s, rows["ribbon"][-1])
        for e in USB_SWEEP:
            p = data / f"trial-usb-{e}.jpg"
            shoot_usb(p, e)
            rows["usb"].append({"setting": e, **lit_stats(p)})
            print("  usb exposure", e, rows["usb"][-1])
    finally:
        server.color = None
        time.sleep(0.8)
        server.close()
    chosen = {"ribbon_shutter": pick(rows["ribbon"]), "usb_exposure": pick(rows["usb"]),
              "ribbon_awb": RIBBON_AWB, "trial": rows}
    (data / "settings.json").write_text(json.dumps(chosen, indent=1))
    print(f"Chosen: ribbon shutter {chosen['ribbon_shutter']} us, USB exposure {chosen['usb_exposure']} (x100 us)")


def cmd_shoot(args, data):
    f = data / "settings.json"
    if not f.exists():
        sys.exit("Run the trial first.")
    cfg = json.loads(f.read_text())
    run = data / ("shots-" + time.strftime("%Y%m%d-%H%M%S"))
    run.mkdir(parents=True)
    server = ShadeServer()
    t0 = time.time()
    try:
        for name, colour in SHADES:
            show(server, colour)
            shoot_ribbon(run / f"ribbon-{name}.jpg", cfg["ribbon_shutter"])
            shoot_usb(run / f"usb-{name}.jpg", cfg["usb_exposure"])
            print("  took", name)
    finally:
        server.color = None
        time.sleep(0.8)
        server.close()
    print(f"10 photos in {time.time() - t0:.0f} s, saved in {run}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", type=Path, default=Path.home() / "catan-vision" / "dual")
    ap.add_argument("step", choices=["trial", "shoot"])
    args = ap.parse_args()
    args.data.mkdir(parents=True, exist_ok=True)
    {"trial": cmd_trial, "shoot": cmd_shoot}[args.step](args, args.data)


if __name__ == "__main__":
    main()
