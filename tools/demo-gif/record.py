#!/usr/bin/env python3
"""Record docs/media/demo.gif from the built site (make demo-gif).

A manual tool for the host, like the browser check. It needs Docker, Google Chrome and
Pillow (python3-pil; made with 10.2). Chrome and Node record the real page, and Pillow
builds the GIF. Each frame lasts as long as it did in the recording, so the speed is real.

  record.py <dev image>
"""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import Image, ImageColor

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / "docs/media/demo.gif"
APP_PORT, CHROME_PORT = 5176, 9336
APP_URL = f"http://127.0.0.1:{APP_PORT}/"
GIF_WIDTH = 800
COLORS = 256
# The page's colours that carry meaning (web/src/ui/orbit-view.ts, charts.ts, style.css). Most
# cover few pixels, so an automatic palette would merge them, for example drag with the model.
KEY_COLORS = [
    "#2b6cb0", "#14263d", "#f2c14e", "#8b949e", "#dc3c3d", "#338ced", "#e6edf3", "#9887ef", "#00a888", "#ff9bf5",
    "#e76624", "#3fb950", "#79c0ff", "#d2a8ff", "#ff7b72", "#e3b341", "#f85149", "#0e1116", "#161b22", "#30363d",
]
MAX_BYTES = 5_000_000
# What the recording must show, in this order.
EXPECTED = ["DENS-01 fault: no answer (NACK)", "SENSOR_FAULT NACK", "MODE_CHANGED NOMINAL → SAFE (FDIR)",
            "FAULT_CLEARED density sensor", "MODE_CHANGED SAFE → NOMINAL (TC)"]


def wait_http(url, seconds=30):
    deadline = time.monotonic() + seconds
    while True:
        try:
            urllib.request.urlopen(url, timeout=1).close()
            return
        except OSError:
            if time.monotonic() > deadline:
                sys.exit(f"timeout waiting for {url}")
            time.sleep(0.2)


def record(image, out):
    """Save the frames and recording.json in `out`."""
    user = f"{os.getuid()}:{os.getgid()}"
    server = subprocess.run(
        ["docker", "run", "-d", "--rm", "--network", "host", "-u", user, "-v", f"{ROOT}:/work", "-w", "/work/web",
         image, "npx", "vite", "preview", "--host", "127.0.0.1", "--port", str(APP_PORT), "--strictPort"],
        check=True, capture_output=True, text=True).stdout.strip()
    chrome = None
    try:
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
            chrome = subprocess.Popen(
                ["google-chrome", "--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars",
                 f"--user-data-dir={profile}", "--remote-debugging-address=127.0.0.1",
                 f"--remote-debugging-port={CHROME_PORT}", "about:blank"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                wait_http(APP_URL)
                wait_http(f"http://127.0.0.1:{CHROME_PORT}/json/version")
                subprocess.run(
                    ["docker", "run", "--rm", "--network", "host", "-u", user,
                     "-v", f"{ROOT}/tools/demo-gif:/demo:ro", "-v", f"{out}:/out",
                     image, "node", "/demo/capture.mjs", str(CHROME_PORT), APP_URL, "/out"],
                    check=True)
            finally:
                chrome.terminate()
                chrome.wait()
    finally:
        subprocess.run(["docker", "stop", server], check=False, stdout=subprocess.DEVNULL)


def check_colors(path):
    """Stop if a colour with a meaning in this scene is missing from the finished GIF."""
    wanted = {"plume": "#ff9bf5", "Sun": "#f2c14e", "drag": "#00a888", "thrust": "#9887ef",
              "model": "#338ced", "firmware density": "#e76624"}
    seen = set()
    with Image.open(path) as gif:
        for i in range(gif.n_frames):
            gif.seek(i)
            seen.update(color for _, color in gif.convert("RGB").getcolors(1 << 24))
    missing = [name for name, c in wanted.items() if ImageColor.getrgb(c) not in seen]
    if missing:
        sys.exit(f"colours missing from the GIF: {', '.join(missing)}")


def build_gif(out):
    recording = json.loads((out / "recording.json").read_text(encoding="utf-8"))
    log, at = recording["log"], 0
    for text in EXPECTED:
        hits = [i for i in range(at, len(log)) if text in log[i]]
        if not hits:
            sys.exit(f"the recording does not show {text!r}:\n" + "\n".join(log))
        at = hits[0] + 1

    frames, times = [], [f["atMs"] for f in recording["frames"]] + [recording["endMs"]]
    for f in recording["frames"]:
        with Image.open(out / f["file"]) as im:
            size = (GIF_WIDTH, round(im.height * GIF_WIDTH / im.width))
            frames.append(im.convert("RGB").resize(size, Image.Resampling.LANCZOS))
    # One palette for all frames, so that colours do not flicker: the key colours, then
    # automatic ones from four frames (mostly for the edges of text and lines).
    w, h = frames[0].size
    sample = Image.new("RGB", (w, 4 * h))
    for k in range(4):
        sample.paste(frames[k * (len(frames) - 1) // 3], (0, k * h))
    keys = [ImageColor.getrgb(c) for c in KEY_COLORS]
    auto = sample.quantize(COLORS - len(keys), dither=Image.Dither.NONE).getpalette()
    entries = [v for color in keys for v in color] + auto[:3 * (COLORS - len(keys))]
    entries += entries[:3] * (COLORS - len(entries) // 3)  # fill up with the first colour
    palette = Image.new("P", (1, 1))
    palette.putpalette(entries)
    frames = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
    # GIF times are in 1/100 s. Rounding each time, not each duration, avoids drift.
    cs = [round(t / 10) for t in times]
    durations = [10 * (b - a) for a, b in zip(cs, cs[1:])]
    temp = out / "demo.gif"
    frames[0].save(temp, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True)
    check_colors(temp)
    data = temp.read_bytes()
    if len(data) > MAX_BYTES:
        sys.exit(f"the GIF is {len(data)} bytes, more than {MAX_BYTES}")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(data)
    print(f"wrote {OUT.relative_to(ROOT)}: {w}x{h}, {len(frames)} frames, {sum(durations) / 1000:.1f} s, "
          f"{len(data) / 1e6:.2f} MB")


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    with tempfile.TemporaryDirectory() as tmp:
        out = pathlib.Path(tmp)
        record(sys.argv[1], out)
        build_gif(out)


if __name__ == "__main__":
    main()
