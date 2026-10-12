# Acceptance record — 2026-10-12

Native acceptance of the editor performance pass and the recording-pipeline
investigation. Machine: Windows 10 19045, RTX 5090 + AMD integrated GPU,
32 threads. The summary also lives at the end of `windows/ACCEPTANCE.md`.

## Editor performance: before (0.1.31) vs after

`ab-results/` holds the raw runs (`old-*` = 0.1.31, `new-*` = the performance
pass), two rounds per build, produced by `scripts/run_ab.sh` against the
release app. Project A is a copy of a real 67 s recording (5 takes, 4,258
cursor events); project B is a 10-minute 1080p video with 36,000 cursor events
(60 Hz).

| Scenario | Project A | Project B |
|---|---|---|
| Playback 6 s (frames over 33 ms / dropped video frames) | 0–1 / 0–2 both builds | 0 / 0 both builds |
| Dragging the playhead 2 s | smooth in both | smooth in both |
| Holding a keyboard trim for 30 steps (frames over 33 ms) | 0 both | 5–7 before → 0–1 after |
| One edit, input → painted frame (median) | 13.5 ms → 7–14.5 ms | 61–74 ms (max 110) → 6–8 ms |

Fields in each JSON: `stalls33` frames slower than 33 ms, `longTasks` /
`longMs` main-thread tasks over 50 ms, `videoPresented` / `videoDropped` from
`getVideoPlaybackQuality`, `edit.median` input-to-paint latency in ms.

## Native behaviour checks

- Keyboard trim: 30 held steps trim exactly 30 frames; the native
  reconciliation 300 ms later matches; one undo step; a padding edit made
  inside the 300 ms window survives.
- Session journal: normal restart and a forced kill one second after an edit
  both restore the edit.
- Hardware export (opt-in test `export_acceptance` in dogsc-media, 8 s 4K):
  libx264 6.9 s, SSIM 0.9996, 33 MB; AMF 7.5 s, SSIM 0.9997, 49 MB. NVENC
  needs NVIDIA driver 610+ for the bundled FFmpeg 9 (not available here);
  no QSV hardware here.
- Found and fixed: video dropped/imported into a new empty project left it
  without primary media and every autosave failed ("Source media").

## Recording stutter on the RTX 4080 SUPER machine (dual 4K 60 Hz)

The diagnostics reports sent from that machine were removed when the
installer folder was rebuilt; their numbers, recorded during the
investigation:

| Report | Capture fps | Frames written to ffmpeg | Avg / max write | ffmpeg speed | Devices |
|---|---|---|---|---|---|
| 0.1.34 | 30.1 | 48 in 14.4 s | 277 / 1173 ms | — | — |
| 0.1.35 | 30.2 | 42 in 10.4 s | 235 / 1235 ms | 1.03–1.27x | system audio + microphone |
| 0.1.35 | 30.1 | 41 in 10.8 s | 252 / 1223 ms | 1.02–1.17x | system audio + microphone |
| 0.1.36 (named pipe) | 30.1 | 54 in 20.6 s | 376 / 1291 ms | 1.0–1.14x | system audio + microphone |

Screen capture keeps up; ffmpeg reads the frame input slowly while its own
encoding speed stays at 1x, and a named pipe instead of loopback TCP did not
change it. Every report from that machine had a microphone open in the same
ffmpeg process. The microphone and camera now run in separate ffmpeg processes
(untested with a real device; microphone/video sync must be checked, the
microphone track is aligned by duration only).

## Scripts

`scripts/` contains the drivers used here; paths inside are those of this
machine. `cdp.mjs` drives the WebView2 window over the DevTools protocol (launch
the app with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333`),
`perf-harness.js` and `react-state.js` are injected into the page,
`frame_diffs.py` finds repeated frames in a recording, `tcp_bench.py` measures
raw 4K throughput into ffmpeg, `trace_hot.py` aggregates a Chrome trace.
