# DogSC Windows parity checklist

Baseline: upstream commit `5d88791` (DogSC 0.1.3), `README.md`, the four screenshots in `docs/images/`, and the Swift implementation. This file records evidence, not a claim of complete parity. The Windows port is not accepted until all required rows are implemented and verified.

Legend: pending = not verified; implemented = code exists; verified = evidence recorded; partial = known differences.

| Area | Requirement | Status | Evidence / gap |
|---|---|---|---|
| Build | Windows x64 release executable and installer | verified | 0.1.1 NSIS build 123.36 MiB, including media runtime; release main window loaded and exited via Alt+F4 with empty stderr. Production assets: index-CmWplqQ9.js / index-Bg5kyAEc.css. |
| UI | Light/dark/system appearance, editor layout matching reference | implemented / partial | Browser screenshot compared with reference layout; not an exact pixel reproduction of SwiftUI. |
| UI | Recorder controls, floating memo, completion flow | implemented | Separate protected windows; memo font/opacity and persisted text. White-window hotfix: recorder, memo and region creation now run in async commands to avoid the documented WebView2 synchronous-IPC deadlock on Windows. Standalone recorder browser route renders without console errors; native end-to-end interaction still needs manual acceptance. |
| UI | Inspector sections, transport, tracks, export modal | implemented / partial | Tested real video playback, trim, speed, undo, steady-state zoom preview and track collapse in browser. Five independent effect tracks with overlap lanes. Export modal requests an actual composed PNG. |
| Capture | Display, window, region recording, multi-display DPI | partial | Real 640×360 Windows recording passed. Two native tests cover negative monitor origin, 125% DPI, invalid bounds and even encoder dimensions; multiple-monitor hardware matrix untested. |
| Capture | System audio and microphone independently selectable | partial | WASAPI system sound captured and encoded in real recording test; separate microphone sidecar implemented. No physical microphone available on this test machine. |
| Capture | Independent camera track and synchronization | partial | Camera sidecar and synthetic camera composition tested. No physical camera available on this test machine. |
| Capture | Pause/resume and interrupted-capture recovery | verified for tested interruption / partial | Real pause/resume test produced H.264/AAC; forced session termination recovered 2.02s H.264/AAC plus pointer events. Last unfinished fragment can be lost; arbitrary power-loss recovery is not guaranteed. |
| Capture | Exclude recorder/memo windows | partial | Windows content protection also affects other recording applications; differs from macOS own-process-only exclusion. |
| Capture | Markers and global shortcut | implemented | Ctrl+Alt+M native registration, elapsed-source markers and event delivery; shortcut failure exposed to UI. |
| Project | Portable .dogscproject packages | verified in core and media integration | Sample package load → Save As → reopen → 6s 1280×720 H.264/AAC export passed. Media, camera, microphone, stickers and image background carried with package; traversal/collision checks tested. |
| Project | Original schema 23–27 import | partial | Original manifest and unknown fields preserved. Windows edits are separate; macOS does not see Windows-specific edits. |
| Project | Explicit unsupported-effects/missing-media warnings | verified in core | Import warnings list unsupported original rendering semantics; preserving JSON does not mean rendering equivalence. |
| Timeline | Split, trim, ripple delete, reorder, speed, restore | verified in core | Edit/remapping tests passed; browser 8s → trim 1s + 2× = 3.5s, undo = 7s. |
| Timeline | Real thumbnails and waveform | verified | FFmpeg thumbnail/waveform tests; browser actual-frame thumbnails observed. |
| Timeline | Snapping, zoom, markers, keyboard navigation | implemented / partial interaction verification | 8px same-track/playhead snapping, separate camera-motion track, drag/resize and overlap lanes. Browser track collapse and 2× horizontal zoom verified with matching scroll positions after fixing focus-scroll desynchronization. |
| Timeline | Undo/redo and effect copy/paste | implemented / core verified | Core effect copies/remapping tested, browser undo tested; complete native clipboard workflow needs manual acceptance. |
| Motion | Intro, auto-follow, manual zoom, timing/easing | partial | Working scene evaluation and real export. Original spring/custom curves and some animation phase details differ and produce import warnings. |
| Motion | Screen 3D tilt, perspective, focus blur | implemented / export verified | FFmpeg composition and shared deterministic scene values; focus feathering may differ from macOS. |
| Cursor | Smoothing, click feedback, hiding, calibration | partial | Source events captured; exported cursor pixels asserted. Original cursor assets/tilt are not reproduced. |
| Camera | Layout, motion, independent alignment | partial | Scene interpolation and FFmpeg composition implemented; legacy sync anchors/source crop have explicit warnings. |
| Canvas | Ratios, crop, padding, corners, shadow, backgrounds | implemented / export verified | Shared layout math; solid, two-color linear gradient and local image backgrounds. Original macOS background library is not reproduced. |
| Canvas | Frames, stickers, blur, scene presets | partial | Seven basic frame styles and editable layers; original chrome, sticker border/backdrop/exit variants differ. |
| Preview | Shared deterministic visual rules with export | verified numerically / partial visually | 2,658 sampled frames, 140,418 comparisons, maximum error 2.22e-16; CSS and FFmpeg are different rasterizers. |
| Preview | Unsupported WebView codec fallback | verified in media | FFV1/PCM MKV → H.264/AAC proxy test passed; main video and camera have one-shot proxy fallbacks. Project retains the original source for full-quality export. |
| Preview | Composed export-modal still | verified in media / native UI pending | Same FFmpeg graph for PNG and MP4; average RGB-channel error against the encoded frame is below 8/255. Native modal loading/error states implemented. |
| Export | MP4/M4A, resolution and frame-rate choices | implemented / media verified | Real MP4 and M4A tests pass. Exhaustive 4K/60 FPS performance matrix untested. |
| Export | Progress, estimates, cancellation, safe output | verified in media | Real FFmpeg progress; cancellation preserves existing destination. Native UI cancellation still needs manual acceptance. |
| Reliability | Long recordings, unplugging devices, full disk, corrupt projects | partial | Validation and path tests pass; long-duration/device-removal/disk-full stress testing not completed. |
| Release | Runtime bundle, notices, clean-machine test | partial | Exact FFmpeg/FFprobe binaries, license and hash manifest bundled. Clean-machine test and exact corresponding-source publication outstanding. |
| Release | Signing and update feed | unavailable | No Windows publisher certificate or update infrastructure supplied; no public release performed. |

## Acceptance policy

- A visible control is not evidence of working media behavior.
- Unsupported settings must be unavailable with a reason or cause an explicit export error; they must never be silently ignored.
- Browser preview validates presentation only, not Windows capture or native packaging.
- Compare preview and exported frames at cuts, changed speed, zoom transitions, and the final frame.
- The source checkout remains the authoritative macOS reference; Windows work lives under `windows/`.

## 0.1.1 interaction regression pass (2026-10-10)

- Fixed window close permissions: Tauri's `onCloseRequested` calls `destroy`, which requires `core:window:allow-destroy` in addition to `allow-close`. Both debug and 0.1.1 release main windows exited after Alt+F4 (window and process absent afterward); empty main-window close is verified, not all child-window/save/recording cases.
- Fixed Escape removing the sole dialog from standalone recorder/memo windows. Standalone views remain mounted while a guarded native close is requested; the browser recorder route stays visible after Escape.
- Fixed editor shortcuts reaching the timeline through an open dialog. Pressing M in Settings no longer adds a marker.
- Fixed uppercase shortcut handling for Ctrl+Shift+Z. Browser undo/redo of a real split passed, and buttons retain normal Space activation.
- Fixed memo controls overflowing the 300-pixel minimum width; controls wrap and the body scrolls while the footer remains accessible.
- Browser checks used a real local 8-second MP4: thumbnails, playback, trim to 7 seconds, 2x speed to 3.5 seconds, split into two clips, undo/redo, portrait ratio, gradient background, phone frame, intro options, zoom/focus blur, screen-3D controls, redaction mode, cursor/audio switches, camera-empty state, export format/FPS controls, light/dark appearance, JSON save. The saved JSON has two segments totaling 3.5 seconds and a black redaction. Browser console contained no warnings/errors.
- Native memo font, opacity and text values updated through accessibility; original user memo text and values were restored. Native screenshot capture repeatedly timed out, including on an unprotected test main window after helper reset. Complete native recording/device/export interaction and native visual capture remain unverified. Browser checks are not substitutes for those paths.
- The temporary debug screenshot-protection override was removed. Release recorder/memo exclusion remains enabled.

## Reproduced verification commands

```powershell
cd windows
./build.ps1 -SkipInstall
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

The full build run passes 35 core tests, two media unit tests, two real-media integration tests and the cross-language scene check. Native adapter tests add two coordinate/DPI tests. Device-dependent capture/recovery evidence and exact commands are described in `crates/dogsc-media/README.md`.

## 0.1.3 workspace, recorder and live preview pass (2026-10-11)

- Implemented workspace selection (new/recent/browse/explicit temporary), Windows Videos/DogSC configurable default root, multi-take packages and preservation of legacy directories. Temporary workspaces remain on disk. Async refreshes atomically pair workspace identity with its take list; clearing an editor writes a tombstone to prevent delayed snapshots restoring an old project.
- Replaced setup plus duplicate editor controls with one 520×76 native recorder window. Gear expands the same window to 520×440, constrained to the current monitor work area (negative origins and DPI covered). The eight first-level entries are display, window, region, microphone, system sound, camera, FPS and memo. Source/device changes apply while paused; FPS stays fixed per take.
- Main live/timeline preview switching is integrated. Empty editor Record enters live monitoring; timeline/material operations switch back; completed media restores the main window and opens the take after saving current changes. User controls main-window minimization; recursive screen capture is accepted.
- Real browser mouse drags moved the 24px hit-target / 3px playhead from 0.40s to 3.99s, and ruler drag to 5.99s automatically returned from live to timeline preview. Home plus Right advanced exactly one 30fps frame. Recorder menus, FPS selection, close, project creation/cancel and refresh restoration passed. The standalone 520×440 menu fitted with no document overflow. These browser checks do not establish native capture behavior.
- Frontend regressions: 16 component SSR cases, 9 capture-configuration async cases, workspace out-of-order event/read checks. Rust/TS scene parity: 3544 frames / 200244 numeric comparisons, maximum error 2.22e-16, including camera disabled intervals after source reorder/speed/offset changes.
- Real native media acceptance: shared WGC capture, local tokenized HTTP JPEG stream, hardware-preferred recording (AMF on this host), pause/change-region/system-audio/resume, EOF finalization and interruption recovery. Full-desktop testing exposed nonblocking inherited TCP sockets truncating 4K capture. Explicit blocking sockets, wall-clock timestamps, EOF drain and deterministic slow-reader/slow-input tests fix that regression.
- Release-mode full display 3840×2160: activity 3.171s→3.067s at configured30fps, and 3.162s→3.033s at configured60fps; stop0.845/0.754s. Capture updates measured17.66/22.77Hz on this test desktop, with repeated frames maintaining elapsed time; encoded60fps is not evidence of60 distinct captured motion frames. Rust process CPU56.67%/106.73% of one core and working set150/183MiB exclude FFmpeg. These short samples are not a sustained performance guarantee.
- Native release main window loaded existing media and workspace through accessibility with empty stderr. A recorder window was observed with actual running controls. Complete automated native clicking/visual checks remain blocked by the Windows computer-use helper's coordinate-geometry and FrameArrived timeout failures; user input during testing was respected. Native physical microphone/camera and a full clean-machine UI cycle remain unverified.


## 0.1.4 hover menus and appended recordings (2026-10-11)

- Restored a 420×64 rounded capsule in a transparent 432×76 native window; expansion uses 608×470. Browser geometry at the exact expanded size: combined menus end at x590/y440, document 608×470 without overflow. Real pointer drags verified hover-to-open, selecting 60fps while keeping both menus, returning to system sound, and closing only after leaving the combined region. Native window appearance is not inferred from browser screenshots.
- Every completed recording now appends segments and independent source metadata to the current edit. Existing cuts/effects remain. Workspace main.dogscproject is separate from unchanged original take packages; source library can add another clip instance. Core validates workspace ownership, save retries and portable multi-source packages.
- Browser acceptance preserved two existing edited clips (0.4s + 7.6s) and their zoom; imported a separate 240×400 blue 3s source (11s total), then added that source again through the material library (14s total, still 2 assets). Playback crossed the 8s source boundary, selected the correct 240×400 video, and ended at 14s. Reload restored all four clips, two assets, effect, thumbnails and second-source position. Contain preview kept the portrait source undistorted in the original landscape composition.
- Native async editing and append share optimistic revision checks. An old edit cannot overwrite a newly appended take; switching/closing the editor aborts old work. Drag previews defer append until their commit. Media loads are tied to currentSrc, and camera/microphone playback waits for screen playback readiness.
- Core: 45 tests; native: 22 tests; media: 9 tests; Clippy passes. Frontend: 16 component, 8 menu-interaction, 9 source-model, 8 asynchronous transaction, 9 capture-configuration checks plus workspace out-of-order checks. Rust/TS parity: 4430 frames, 287668 numeric comparisons, max absolute error 2.22e-16.
- Real media integration uses two different source dimensions/colors/tones, split/reorder/2× speed, separate camera/microphone offsets and active ranges, missing-track silence, and exported PNG/video pixel/audio checks. Source bytes remain unchanged. Physical camera/microphone hardware and the full native visual interaction cycle remain unverified for the reasons above.
- Packaged version is 0.1.4 to distinguish it from the older 0.1.3 executable already running on the user desktop. The final x64 target build is isolated from that running binary; no user window was stopped for packaging.

- Final inspector regression: 7 component/helper checks pass. Camera imports and synchronization fields, microphone imports/offsets follow the playhead source; appearance and gains remain global. Asynchronous import stays bound to the original source and rejects a switched project. Camera replacement resets old capture gaps/offsets.

## 0.1.11 editor frame, localization, guide, wallpapers and cursor library (2026-10-11)

| Area | Requirement | Status | Evidence / gap |
|---|---|---|---|
| UI | Six separated regions (menu bar, library, viewer, parameters, timeline, status bar) | implemented / browser verified | Grid placement from `layoutConfig.ts`; browser at 1440×900 measured each region; hiding the library widened the viewer; reset restored it. 10 editor-frame checks. |
| UI | Application menus and status bar | implemented / browser verified | File, Edit, View, Recording and Help reach existing commands; submenu selection closes the menu; dialogs stack above the menu bar. Native window interaction not yet accepted. |
| UI | About, update check, support sheet | implemented / partial | GitHub Releases API returns 200 with no releases for VFX-DONG/dogsc, so the page reports no Windows release. Update flow opens the release page; no signed auto-install. CSP allows api.github.com. |
| UI | First-use intro and tour | implemented / browser verified | Intro, welcome card and 8 spotlight steps; Esc, arrows, back and replay from Help or Settings. Recorder-window tour from macOS is not ported. |
| UI | English interface | implemented / verified | 934 dictionary entries (131 from the macOS catalog). `tests/i18n-coverage.mjs` checks all frontend literals, cursor names and native messages. Browser English mode showed no Chinese text or attributes. |
| Canvas | Windows wallpaper library and background blur | implemented / export verified | Real machine scan found 18 wallpapers and the current desktop picture. Blur test: background contrast 123 → 5 with image edges preserved. Dynamic/video wallpapers and patterns not ported. |
| Cursor | Style library, click styles, tilt | implemented / export verified | 7 shared sprites; export tests check arrow hotspot, touch dot, glow and still-pointer tilt. Rust/TS tilt vectors identical. Per-style macOS click durations approximated by 0.35 s. |
| Project | macOS cursor import | implemented | Style, click style, opacity, scale and tilt mapped; size multiplier converted to the Windows sprite box. |

Verification: 28 frontend test scripts, core 62 tests, media 19 tests including real FFmpeg renders, Tauri library 45 tests. `recorder_panel::tests::real_hwnd_stays_borderless_after_tao_style_rewrites_without_any_region` failed once in three runs in this RDP session; the file is unchanged in this release. Native installer, packaged window behaviour and physical hardware for these features still need manual acceptance.

## Editing performance pass (2026-10-11)

- Scope and measurements are recorded in [PERF-PLAN.md](PERF-PLAN.md) (执行记录). Seeking no longer encodes a JPEG per frame; project edits share pointer recordings by reference instead of cloning them; the editor's large panels are memoized against playback frames; thumbnail strips render only the visible cells; autosave does not return an unchanged project; export reuses the verified hardware encoder with a software retry.
- Verified: `tsc`, 29 frontend test scripts (one new `visibleFilm` check), `dogsc-core` 21 tests, `dogsc-media` 32 tests with real FFmpeg renders, Tauri library 52 of 53 (the failing `real_hwnd_capture_is_thread_owned_and_all_nine_gestures_change_actual_bounds` reports access denied in this RDP session and belongs to the capture work in progress). Browser production build: scrubbing 2 s went from 16–25 JPEG encodes and 6–7 frames over 16 ms to 0 and 0.
- Not yet accepted natively: export with a hardware encoder on real GPUs (nvenc/qsv/amf argument sets are untested beyond the probe), the keyboard-trim native reconciliation, and the session journal cache across app restarts.

## Native acceptance of the performance pass (2026-10-12)

Run on the release build in the real Tauri window (WebView2 driven over the DevTools protocol), RTX 5090 + AMD iGPU machine.

- Keyboard trim: holding ArrowLeft for 30 steps trims exactly 30 frames; the native result 300 ms after the key rests matches the local one; the whole hold is one undo step (undo → original, redo → trimmed); an edit made inside the 300 ms window (padding) survives the reconciliation.
- Session journal: a normal restart and a forced process kill one second after an edit both reopen the project with the edit.
- Hardware export (`export_acceptance`, opt-in test, 8 s 4K): libx264 6.9 s / SSIM 0.9996 / 33 MB; AMF 7.5 s / SSIM 0.9997 / 49 MB. NVENC needs NVIDIA driver 610+ with the bundled FFmpeg 9 (this machine has API 13.0); QSV needs an Intel GPU. AMF tags BT.709 while x264 leaves colour untagged; pixels match.
- Before/after (0.1.31 vs current, 2 runs each): playback, playhead dragging and trims are smooth in both on a real 4.3k-event project. On a 10-minute project with 36k cursor events one edit took 61–74 ms (max 110 ms) before and 6–8 ms after; holding a trim stalled 5–7 frames before and 0–1 after.
- Found and fixed during acceptance (pre-existing, not from this pass): dropping or importing a video into a new empty project left the project without primary media, so every autosave failed with "Source media". `appendSources` now adopts the first source, and `autosave_project` repairs such projects.
