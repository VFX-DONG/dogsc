# Per-frame difference to the previous frame (mean luma of |f[n]-f[n-1]|).
# During motion a value near zero means the recorder repeated a frame.
# Usage: python -I frame_diffs.py video.mp4
import re
import subprocess
import sys

video = sys.argv[1]
# Optional crop "w:h:x:y" (source pixels) to measure only the moving area.
crop = f"crop={sys.argv[2]}," if len(sys.argv) > 2 else ""
out = subprocess.run(
    ["ffmpeg", "-v", "error", "-i", video, "-vf",
     crop + "scale=480:-2,format=gray,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-",
     "-f", "null", "-"],
    capture_output=True, text=True, encoding="utf-8", errors="replace").stdout
values = [float(v) for v in re.findall(r"YAVG=([\d.]+)", out)]
moving = [i for i, v in enumerate(values) if v > 0.3]
# A "hole": a near-zero frame whose neighbours are both moving.
holes = [i for i in range(1, len(values) - 1) if values[i] < 0.05 and values[i - 1] > 0.3 and values[i + 1] > 0.3]
print(f"frames {len(values) + 1}, moving {len(moving)}, isolated repeats {len(holes)}")
if holes:
    gaps = [b - a for a, b in zip(holes, holes[1:])]
    print("repeat frame indices:", holes[:40])
    print("spacing between repeats:", gaps[:40])
line = "".join("#" if v > 0.3 else ("." if v < 0.05 else "-") for v in values)
for start in range(0, min(len(line), 600), 120):
    print(line[start:start + 120])
