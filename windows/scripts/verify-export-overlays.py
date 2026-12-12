"""Windows integration check. Requires Chrome, Playwright, Pillow, NumPy, Cargo and project dependencies."""
import base64
import json
import os
from pathlib import Path
import subprocess
import tempfile

import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
out = Path(tempfile.mkdtemp(prefix="dogsc-overlay-export-"))
print(out, flush=True)
runtime = root / "src-tauri/resources/runtime"
ffmpeg = runtime / "ffmpeg.exe"
os.environ.update(DOGSC_FFMPEG=str(ffmpeg), DOGSC_FFPROBE=str(runtime / "ffprobe.exe"),
                  PATH=str(runtime) + os.pathsep + os.environ["PATH"])
media = root / "crates/dogsc-media"
images = out / "subtitle-images"
images.mkdir()
variants = ["full", "captions", "keys", "chapters", "graphics", "front", "nested", "gap", "empty", "glass", "cinema", "minimal", "pack"]

variants += ["rail-"+name for name in ("acid","doodle","zine","marker","gallery","galleryPop","gallery-counter","doodle-60")]

def run(*args):
    subprocess.run(args, cwd=root, check=True)


def png(key):
    return images / (key + ".png")


def save(key, data):
    png(key).write_bytes(base64.b64decode(data.split(",")[1]))


def manifest(name, entries):
    for entry in entries:
        image = png(entry.pop("key"))
        assert image.is_file()
        entry["image"] = str(image)
    if name == "full":
        assert any(e.get("beforeStickerId") == "card" for e in entries)
    path = out / (name + "-" + str(len(list(out.glob("*.json")))) + ".json")
    path.write_text(json.dumps(dict(entries=entries)), encoding="utf8")
    return str(path)


run("cargo", "build", "--locked", "--manifest-path", media / "Cargo.toml", "--example", "export_bench")
run("node", "node_modules/esbuild/bin/esbuild", "scripts/verify-export-overlays.mjs",
    "--bundle", "--outfile=" + str(out / "fixture.js"))
source, card = out / "source.mp4", out / "card.png"
run(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "color=c=0x171b24:s=960x540:r=24:d=2",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", source)
tile = Image.new("RGB", (320, 180), "#274464")
draw = ImageDraw.Draw(tile)
draw.rounded_rectangle((18, 18, 302, 162), radius=10, outline="#94bcec", width=2)
draw.rounded_rectangle((92, 74, 228, 106), radius=5, fill="#76c7ff")
tile.save(card)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    print("Chrome", browser.version)
    page = browser.new_page()
    page.route("**/*", lambda r: r.fulfill(body="<html></html>", content_type="text/html"))
    page.goto("http://localhost/")
    page.expose_function("present", lambda keys: [png(k).is_file() for k in keys])
    page.expose_function("saveImage", save)
    page.expose_function("manifest", manifest)
    page.add_script_tag(path=out / "fixture.js")
    for name in variants:
        project = page.evaluate("args=>window.buildFixture(args)", dict(source=str(source),card=str(card),variant=name))
        folder = out / name
        folder.mkdir()
        (folder / "project.json").write_text(json.dumps(project, ensure_ascii=False), encoding="utf8")
    browser.close()

frames = {}
for name in variants:
    movie = out / (name + ".mp4")
    frame = out / (name + ".png")
    run(media / "target/debug/examples/export_bench.exe", out / name, movie, "960", "540")
    run(ffmpeg, "-v", "error", "-i", movie, "-ss", "1", "-frames:v", "1", frame)
    if name in ("gap", "empty"):
        raw = subprocess.check_output([ffmpeg, "-v", "error", "-i", movie, "-vf", "crop=960:4:0:26",
                                       "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        frames_rgb = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 4, 960, 3)
        edges = (frames_rgb[:, 1, :, 1] > 150).sum(axis=1)
        print(name, "green progress pixels", edges.tolist(), flush=True)
        assert len(edges) == 48 and np.max(np.abs(edges - np.arange(48)*20)) <= 2
        (out / (name + "-edges.json")).write_text(json.dumps(edges.tolist()))
    if name in ("glass", "cinema", "minimal") or name.startswith("rail-"):
        raw = subprocess.check_output([ffmpeg, "-v", "error", "-i", movie, "-vf", "crop=960:144:0:0",
                                       "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        encoded = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 144, 960, 3)
        assert len(encoded) == (120 if name.endswith("-60") else 48)
        centers=[]
        def mascot(rgb):
            r,g,b=rgb.astype(np.int16).transpose(2,0,1)
            y,x=np.where((g-r>50)&(g-b>30)&(g>120))
            assert len(x)>80
            return np.array([np.median(x),np.median(y)])
        errors = []
        for i, actual in enumerate(encoded):
            preview = np.asarray(Image.open(png(f"{name}-preview-{i}")).convert("RGB"), dtype=np.int16)[:144]
            errors.append(float(np.abs(preview - actual).mean()))
            if name.startswith("rail-doodle"):
                center=mascot(actual)
                assert np.max(np.abs(center-mascot(preview)))<=3,(name,i,center,mascot(preview))
                centers.append(center[0])
        if centers:
            assert min(np.diff(centers))>0
            print(name,"moving mascot frames",len(centers),"step range",min(np.diff(centers)),max(np.diff(centers)))
        print(name, "max frame MAE", max(errors), flush=True)
        (out / (name + "-errors.json")).write_text(json.dumps(errors))
        assert max(errors) < 8
    frames[name] = np.asarray(Image.open(frame).convert("RGB"), dtype=np.int16)

# Compare one controlled change per encoded movie. Ignore small codec deviations.
regions = dict(captions=(180,310,780,530),keys=(0,0,400,200),chapters=(0,465,960,540),
               graphics=(0,120,420,340),front=(430,170,662,280))
counts = {}
for name, (x,y,r,b) in regions.items():
    diff = np.max(np.abs(frames["full"] - frames[name]),axis=2) > 36
    counts[name] = int(diff[y:b,x:r].sum())
    print(name, counts[name], flush=True)
    assert counts[name] > 80, f"{name} did not change the expected region"
# A single identity instance must carry all the same graphics through a child
# manifest. Allow minor interpolation and codec noise, never missing artwork.
for name, (x,y,r,b) in regions.items():
    if name=="front":
        continue
    nested = frames["nested"][y:b,x:r]
    original = frames["full"][y:b,x:r]
    removed = frames[name][y:b,x:r]
    assert np.abs(nested-original).sum() < np.abs(nested-removed).sum(), name
print("nested mean absolute channel error",np.abs(frames["full"]-frames["nested"]).mean())
(out / "counts.json").write_text(json.dumps(counts,indent=2))
print("PASS",out)
