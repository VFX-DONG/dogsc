# Windows media backend

`dogsc-media` provides synchronous services for the Tauri host. Run blocking operations with `spawn_blocking`; serialize access to the recording `MediaEngine`. Exports may use a separate engine and an `Arc<AtomicBool>` cancellation token.

## Runtime

- `MediaEngine::new(ffmpeg, ffprobe)` takes explicit executable paths. `Default` reads `DOGSC_FFMPEG` / `DOGSC_FFPROBE`, then falls back to PATH.
- The tested runtime is FFmpeg 9.0. Export uses FFmpeg's `-/filter_complex` file-option syntax. Distribute the tested FFmpeg/FFprobe pair and its applicable notices with the application.
- All subprocesses use argument arrays, never a shell. Windows encoders run without a console window. Capture/export child processes are assigned to kill-on-close Windows jobs.

## Public API

| Method | Result / behavior |
| --- | --- |
| `capabilities()` | Runtime availability and backend limitations |
| `list_sources()` | Display/window IDs, names and client-area geometry |
| `list_devices()` | Available DirectShow microphone/camera IDs |
| `probe(path)` | Duration, dimensions, codecs and sidecar paths |
| `thumbnail(path, time, output, width)` | A decoded source-video PNG |
| `waveform(path, bins)` | Per-bin normalized audio peaks |
| `playback_proxy(source, output)` | Seekable H.264/AAC MP4, at most 1920 px wide; refuses overwrite |
| `start_monitor(options)` / `monitor_status()` | Shared WGC source and loopback-only, token-protected MJPEG URL |
| `stop_monitor()` | Releases an idle/paused capture; during recording defers release until stop |
| `start_recording(options)` | Starts display/window/region capture |
| `pause_recording()` / `resume_recording()` | Finalizes/restarts a recording fragment; excludes paused time |
| `update_recording_options(options)` | While paused, switches source/region/devices; refuses FPS/output-path changes |
| `recording_status()` | State and elapsed time |
| `stop_recording()` | Final media metadata and independent sidecars |
| `read_pointer_events(path)` | Core-compatible mouse samples and clicks |
| `export_project(project, options, cancel, progress)` | Full authored timeline as MP4 or audio-only M4A |
| `render_project_frame(project, time, output, width, height)` | PNG from the same composition graph as export |
| `list_recoverable_recordings()` | Interrupted sessions found in the temporary recording directory |
| `recover_recording(directory, output)` | Validated fragments recovered to a new path; retains recovery data |

JSON structs use camelCase. `RecordingOptions.microphone` and `.camera` are nullable DirectShow device names, not booleans. `systemAudio` enables native WASAPI loopback of the default render endpoint. The Tauri adapter resolves UI choices before calling these methods.

## Recording data

Screen video and system sound are saved to the selected MP4. Optional tracks are saved independently:

- `<recording>.camera.mp4`
- `<recording>.microphone.m4a`
- `<recording>.pointer.json`
- `<recording>.tracks.json`: `{ "version": 1, "cameraActiveRanges": [{ "start": 0, "end": 2.5 }] }`, using the screen source clock; the host assigns this to `Camera.active_ranges`.

Assign `MediaInfo.camera_path` to `project.camera.source_path`, `microphone_path` to `project.audio.microphone_path`, and `read_pointer_events` to `project.pointer_events` when creating the project. WGC excludes the OS cursor; the project renderer draws the editable arrow/click effect. Pointer events outside a captured region are marked `hidden`.

WGC owns one D3D11 capture session. A bounded latest-frame slot supplies both the recording feeder and preview; recording does not start a second screen grab. CPU readback is explicit. Native HTTP serves JPEG images at at most 960 pixels wide and approximately 30 fps, with no JavaScript/base64 frame transport. No connected preview means no JPEG encoding. The browser should use an `<img>` and permit `http://127.0.0.1:*` in its image CSP. URLs are random per monitor session and bind only to loopback; invalid tokens return 404. Source errors appear in `MonitorStatus.error`/`state`.

`start_recording` reuses a matching monitor. Paused source changes retain the first screen output dimensions and letterbox differing source shapes. System audio always has a continuous AAC timeline; microphone gaps are silence, camera gaps are black frames hidden by `cameraActiveRanges`. Camera tracks are normalized to 640×480. Paused time is excluded. When stopping without preview clients, or after `stop_monitor` was requested during recording, WGC is released. Paused `stop_monitor` releases immediately and resume recreates capture. Encoder availability is tested with real frames and cached per engine (NVENC, QSV, AMF, then libx264).

Finalization stream-copies H.264, corrects packet clocks to the fixed recording FPS, and publishes sidecars before the main video. Single prepared fragments use a same-volume hard link where available; cross-volume copies go to a hidden destination staging file before atomic publication. Multi-part recordings remux directly to destination staging, avoiding the previous double full-file copy. Stop failures retain the session for retry.

Sessions use `%TEMP%/dogsc-recording-<pid>-<nonce>/`. `options.json`, `recovery.json`, pointer journals, one-second flushed fragmented MP4s and WASAPI WAV files permit recovery. An interrupted recording can lose the last unfinished fragment or pointer buffer. Recovery remuxes valid fragments, restores available system audio and sidecars, and validates every manifest media path stays inside its session directory. The recovery directory remains available after recovery.

## Composition implemented

- Multiple recording assets (`Project.sources`, `Segment.sourceId`) with local source clocks, trim, split/reorder results, rate changes, audio tempo and output-clock concatenation. Legacy segments without a source ID still use `Project.sourcePath`.
- Crop, position, scale, logical-pixel padding, rounded corners, shadow, inside stroke and window/browser/device chrome.
- Solid `#RRGGBB`, two-color `linear-gradient(<angle>deg, #RRGGBB, #RRGGBB)`, or `image:<absolute path>` backgrounds.
- Smooth zoom/focus movement, perspective screen motion and intro animation using `dogsc-core` scene expressions.
- Independent camera source timing, mirror, roundness, opacity, zoom size and authored camera motion.
- Timed image/video stickers with layer ordering, opacity, rotation, fade/pop/slide animation.
- Timed blur, mosaic/pixelate or solid redaction rectangles.
- Radial/linear focus blur and dimming; a 320-pixel-wide antialiased mask is generated from `PreparedScene` and scaled to the cropped source.
- Editable arrow, click ring, idle hiding, time calibration and pointer smoothing from `PreparedScene`.
- Independent system/microphone gain, mute and microphone offset.
- Export progress, cancellation and atomic replacement of a completed destination. A cancelled export leaves the previous destination intact.

Canvas and cursor sizes use the agreed 1080-pixel logical-height convention. Camera/sticker geometry is normalized. Unknown frame/background/effect style values return an error instead of inserting filter text.

Appending a recording is a core metadata operation: existing recordings are never transcoded. At export, input paths are deduplicated, each screen segment is trimmed and normalized to the fixed project dimensions with centered black letterboxing, and all segments are concatenated in one final encoding. Frame rate, pixel format, sample aspect ratio, audio sample rate and channel layout are normalized before concatenation. Missing system/microphone tracks produce silence at the correct timeline position. Each asset supplies its own camera path, timing and visibility ranges, microphone path/offset, and pointer samples; layout and audio gains remain global project styles. Actual camera EOF is hidden rather than frozen over a later segment. Output paths may not overwrite any referenced recording or its independent tracks. `render_project_frame` uses this same multi-input graph; thumbnail/waveform APIs accept the chosen asset's path directly.

## Verified behavior

`cargo test` runs real FFmpeg integration tests when FFmpeg is available:

1. Generate a 3-second video with sound; reorder, trim and accelerate segments into a 1.4-second output.
2. Export combined crop, browser chrome, gradient, zoom, perspective/intro, camera motion, focus mask, sticker and redaction layers.
3. Check MP4/M4A duration, audio, dimensions, non-black gradient pixels, visible cursor pixels, thumbnails and waveform.
4. Compare a composed PNG with the corresponding encoded-video frame; average RGB-channel difference must stay below 8/255.
5. Verify cancellation preserves an existing output byte-for-byte.
6. Generate FFV1/PCM MKV, convert it to H.264/AAC MP4 and verify duration/codecs and overwrite protection.
7. Verify a three-part microphone track has audible/silent/audible regions without shifting later audio, and camera gap concatenation remains 60 fps with the expected duration.
8. Verify native HTTP preview returns a JPEG for a valid token, rejects an invalid token, and releases a disconnected client even when the screen remains static.
9. Append landscape 30-fps and portrait 24-fps recordings with distinct 440/660-Hz audio, split/reorder and speed up clips into a 3.5-second 30-fps export. Verify source file bytes remain unchanged, image colors/letterboxing, source-specific camera pixels and 880-Hz microphone presence/silence, secondary camera offsets and active ranges, and PNG/export pixel agreement. Repeat with one screen audio track absent and reject overwriting a secondary source. Run independently with `cargo test --test multi_source -- --nocapture`.

`cargo run --example capture_check -- --record` was also run on Windows: region capture at 640×360/15 fps, native system sound, pause/resume, MP4 finalization and pointer data succeeded. `--recover` forcibly drops an active session and validates recovery of playable H.264/AAC and pointer data. The recovery test exposed buffered fragments that were initially not flushed; the recorder now explicitly flushes one-second fragments.

`cargo run --example shared_capture_check -- --record` performs opt-in real WGC/HTTP/hardware acceptance. On 2026-10-11 this machine selected AMD `h264_amf`; 30/60 fps recordings both retained their exact encoded frame rate after pausing, changing 640×360 to 480×320, and enabling system audio. Two one-second waits produced 2.133/2.117-second recordings (startup capture is included), excluding the 500-ms paused wait. HTTP request-to-first-complete-JPEG measured 44/50 ms; this is not an end-to-end motion latency measurement. Stop took approximately 573 ms for these short recordings. Sustained CPU utilization was not benchmarked.

The native-resolution follow-up, `cargo run --release --example full_display_check -- --record`, exposed and fixed Windows sockets inheriting the listener's nonblocking mode: large raw frames and preview responses could previously terminate on temporary backpressure. Accepted sockets now explicitly use blocking writes. Recording uses wall-clock input timestamps, fixed-FPS frame duplication and EOF draining, so reduced input throughput does not compress elapsed time. Two regression tests exercise an 8-MiB frame against a slow reader and a 1.1-second, 12-frame input that must remain approximately 1.1 seconds at 60-fps output. Source enumeration and pointer sampling use a scoped physical-coordinate DPI context.

Final release-mode full-display results on the same machine, with continuous HTTP preview reading:

| Requested / encoded FPS | Native size | Active wall time | Encoded duration | WGC updates / second | Stop | Main-process working set | Main-process CPU, one-core basis |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 30 / 30.000 | 3840×2160 | 3.171 s | 3.067 s | 17.66 | 845 ms | 149.74 MiB | 56.67% |
| 60 / 60.000 | 3840×2160 | 3.162 s | 3.033 s | 22.77 | 754 ms | 183.05 MiB | 106.73% |

Each preview connection received 69 JPEGs including finalization time without disconnecting. These are short smoke tests on a mostly static desktop, not sustained-motion throughput benchmarks; 60-fps output can contain repeated source frames. CPU measurements exclude the separate FFmpeg process and are not percentages of the whole machine. Wall time includes command startup; output begins at the first delivered frame.

Set `DOGSC_KEEP_TEST_OUTPUT=1` to retain synthetic render artifacts for visual inspection. Use a separate `CARGO_TARGET_DIR` when testing alongside the Tauri build.

## Per-clip source placement

`Segment.placement` is optional and defaults to `{mode:"fit",scale:1,positionX:0.5,positionY:0.5}`. The project pixel plane is `Project.width × Project.height`: fit uses the smaller source-to-project ratio, while original uses one source pixel per project-plane pixel. Scale multiplies that base ratio; position is `(projectSize - placedSize) * position`, with oversized material cropped. Global canvas crop, padding, scale, border and final export resolution are applied afterward, so original mode does not bypass global decorations or promise one source pixel per final exported pixel at every resolution.

Inputs retain their native files and dimensions. Export normalizes each clip on an RGBA transparent plane; uncovered areas show the selected canvas background. Zoom and perspective explicitly transform separate alpha planes, and rounded masks multiply existing alpha. Cursor, pointer-follow focus and automatic zoom use the same per-clip geometry. Source clicks outside the visible project plane do not generate automatic zooms.

`cargo test --test placement -- --nocapture` renders differently sized portrait, small and oversized clips, checks fit versus original boundaries and position, and samples non-black background through zoom, rounded corners, focus, redaction and 3D in both video and composed PNG. Core placement tests cover defaults, serialization, repeated source placement, split/trim/undo and invalid values. Recording still uses the selected capture region's initial dimensions (rounded down to even dimensions for H.264), rather than the project plane; changing a captured window size during one recording keeps the encoder's initial output size.

## Remaining engineering limits

Click ripples use a single pixel radius and a centered, antialiased stroke for both axes; the preview uses the same source-height scaling and opacity as export. Canvas borders are outside the unchanged content rectangle, with corner radius extended by the stroke width. Shadows derive from the bordered silhouette. `cargo test --test decoration` verifies content edge pixels remain unchanged as the border grows, shadow reach follows the outer edge, and landscape/portrait ripple bounds stay circular with composed PNG and encoded MP4 agreement.

- Capture requires Windows Graphics Capture support and uses D3D11-to-CPU readback; it is not GPU zero-copy. Unavailable/minimized/protected sources produce an error rather than silently switching capture semantics. HDR, high-resolution sustained performance and long-session synchronization require additional hardware testing.
- DirectShow microphone/camera capture compiles and is wired to independent files, but the development machine exposed no such devices. Real-device compatibility and camera/microphone startup timing are not hardware-validated; project offsets allow manual calibration.
- WASAPI selects the default playback endpoint at each resumed segment; changing endpoints requires pause/resume.
- Editable cursor rendering currently draws an arrow, not every native Windows pointer shape. Imported videos with a burned-in pointer cannot have that pointer removed.
- Recording prefers verified hardware encoders with a software fallback. Timeline composition/export still uses software filters and libx264. First composed-frame previews can take longer for later timeline positions because preceding filter state must be evaluated; cache them in the host.
- CSS preview and FFmpeg output use the same project/scene values, but rasterizer, blur and mask-edge differences remain. The integration test establishes a shared export/PNG path; it does not establish pixel-identical parity with the original macOS renderer.

Official references: [windows-capture library](https://github.com/NiiightmareXD/windows-capture), [FFmpeg devices](https://ffmpeg.org/ffmpeg-devices.html), [FFmpeg filters](https://ffmpeg.org/ffmpeg-filters.html), [Microsoft WASAPI loopback](https://learn.microsoft.com/windows/win32/coreaudio/loopback-recording).
