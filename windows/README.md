# DogSC for Windows

## Windows 0.2.0

本版沿用正式版标识 `com.vfxdong.dogsc.windows`。预览版使用独立的应用标识。旧项目建议先另存副本，特别是需要在 0.1.85 中继续编辑的工程。

- 时间轴支持主轨和叠加轨之间移动与复制媒体、可复用序列、定格帧、锁轨和工作区导出。锁定的轨道不参与全选删除。
- 在“特效库 → 图文”中可试装、收藏、拖放或导入图文组件。AI 生成入口位于“AI 生成、保存与导入”，核对发送内容并确认后才会发出请求。
- 在剪辑点按 F 会定格下一段的首帧。定格期间不重放鼠标点击或嵌套序列音频。关联音乐与叠加视频从切分处继续。
- GIF 起止时间以完整时间轴为准。工作区导出按实际输出时长记录，封面定位按导出范围换算。

早期预览版的验收样例和安装包摘要仅对应各自的构建。复测当前版本时先运行 `./prepare-media-runtime.ps1`，再在 Windows PowerShell 中执行以下命令。

```powershell
$env:DOGSC_FFMPEG = (Resolve-Path src-tauri/resources/runtime/ffmpeg.exe).Path
$env:DOGSC_FFPROBE = (Resolve-Path src-tauri/resources/runtime/ffprobe.exe).Path
node scripts/verify.mjs --with-media --include-runtime
# Browser checks require Python Playwright and Chrome.
python tests/browser/selection.py
python tests/browser/editor-smoke.py
python tests/browser/graphic-generator.py
```

## 产品设计与开发验收

Windows 产品设计基线 1.0（2026-12-07）

1. [产品设计规范](docs/product-spec.zh-CN.md)定义产品定位、对象、轨道、面板和扩展边界。
2. [编辑交互规则](docs/interaction-rules.zh-CN.md)规定选择、编辑、快捷键及跨窗口行为。
3. [分阶段实施与验收清单](docs/implementation-plan.zh-CN.md)列出任务、依赖、测试场景和证据要求。

设计探索 · [特效库创意提案与视觉样张](docs/effects-concept.zh-CN.md)（待评审）

[历史功能快照](docs/product-design.zh-CN.md)记录当时实现。[平台验收矩阵](ACCEPTANCE.md)继续跟踪移植与原生验证。

Rust + Tauri 2 + React implementation alongside the original macOS source. The reference is upstream DogSC 0.1.3 (`5d88791`). This directory is an active port; a successful build does not establish feature parity. See [ACCEPTANCE.md](ACCEPTANCE.md) for the verification matrix.

## Layout

- `src/`: React editor, recorder controls, inspectors, timeline and dialogs.
- `src-tauri/`: desktop windows, scoped local media access, native commands, preferences, global recording marker shortcut and installer configuration.
- `crates/dogsc-core/`: project models, editing commands, source/output time conversion, animation evaluation and project package persistence.
- `crates/dogsc-media/`: Windows Graphics Capture, FFmpeg encoding/export, WASAPI loopback, thumbnails, waveforms and recording finalization.

## Development

Prerequisites: Windows x64, MSVC C++ build tools and Windows SDK, Rust stable, Node.js 24, WebView2 Runtime, FFmpeg and FFprobe on PATH. `DOGSC_FFMPEG` and `DOGSC_FFPROBE` can point at explicitly supplied binaries when launching the app. Bundled media binaries take precedence when present.

```powershell
cd windows
npm ci
npm run tauri -- dev
```

`npm run dev` serves the presentation in a browser. Browser preview can open a local video for editing demonstrations, but it cannot validate native recording, project packages, or export.

## Build

```powershell
cd windows
./build.ps1
```

The build script prepares the pinned BtbN shared FFmpeg runtime from `media-runtime.json`, verifies its archive SHA-256 and required media components, and runs tests against that exact runtime before building an NSIS installer. 7-Zip is required for the first preparation. Downloads and the previous runtime are cached under `work/media-runtime/`. It never silently copies a larger FFmpeg from PATH. The package includes the runtime libraries and distribution license. Headers remain in the local build cache. Generated assets/runtime executables are not committed. Output is under `src-tauri/target/release/bundle/nsis/`. The installer is a local unsigned acceptance build. Windows signing and an update feed require separate publisher configuration.

`./build.ps1 -WithoutMediaRuntime` builds a smaller package that requires FFmpeg/FFprobe on PATH. This is useful for CI, and is not a standalone end-user release.

## Native commands

The UI sends structured data over Tauri IPC. Heavy file and media operations execute in Rust worker tasks. Raw video frames are not transferred as JSON/base64 over IPC; WebView2 plays authorized local media through Tauri's asset protocol. Only explicitly opened media and generated thumbnails are added to the protocol scope.

Recording, encoding and preview have separate lifetimes. `export-progress` reports actual FFmpeg timestamps. `recording-state` describes recording/paused/stopped, and `recording-complete` carries the resulting project. `Ctrl+Alt+M` adds a recording marker globally when the shortcut is available.

## Project compatibility

Windows packages contain a `project.json` manifest and copied media. The core importer recognizes original Swift schemas 23–27. On Save As, an imported macOS package keeps its original `project.json` and assets; Windows changes go into `windows-project.json`. This avoids silently rewriting unimplemented macOS fields. It does **not** mean that every original effect is rendered identically or that macOS sees Windows edits. Import warnings identify known differences.

## Media runtime distribution

The Windows build uses the BtbN GPL shared distribution pinned in `media-runtime.json`. The installer includes FFmpeg, FFprobe and their matching DLLs. The manifest records the exact archive and executable hashes and source revision. `test-media-runtime.ps1` checks the required component inventory; the media crate tests validate actual processing. Hardware support still depends on the installed GPU, drivers and devices. To use an already downloaded pinned archive, run `./prepare-media-runtime.ps1 -ArchivePath <archive.zip>`. Before public distribution, supply the corresponding source and notices for the exact FFmpeg build and its enabled dependencies. Do not substitute unrelated source versions. See [FFmpeg](https://ffmpeg.org/) and the [BtbN builds](https://github.com/BtbN/FFmpeg-Builds).

NSIS uses a 64 MiB LZMA dictionary (`src-tauri/installer-hooks.nsh`). This changes download size, not installed files, and requires approximately 64 MiB for the decompression dictionary during installation. The application does not allocate this dictionary. AV1 software decoding remains available through libaom; Full's optional libdav1d decoder is not included, so high-resolution AV1 performance is not assumed equivalent. `node tests/runtime-formats.mjs` verifies real H.264, HEVC, VP9, AV1 and MPEG-4 imports and H.264/AAC proxy generation; set `DOGSC_REFERENCE_FFMPEG` to use another build for fixture generation.

## Verification

```powershell
cargo test --manifest-path crates/dogsc-core/Cargo.toml
cargo test --manifest-path crates/dogsc-media/Cargo.toml
node tests/scene-parity.mjs
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
```

Hardware-dependent recording and export smoke tests are separately documented by the media crate. Keep test recordings local, and use generated fixtures for reproducible codec, timeline and audio checks.

The scene parity test compares Rust and TypeScript evaluation across cuts, speed changes, transitions and cursor events. This verifies animation values, not pixel-identical rendering: WebView2/CSS preview and FFmpeg composition use different rasterizers.

## Current platform differences

- Display/window capture uses Windows Graphics Capture shared between recording and live monitoring. CPU readback feeds a bounded latest-frame buffer, a local token-protected MJPEG stream and hardware-preferred FFmpeg encoding. It is not GPU zero-copy. DirectShow supplies camera/microphone; WASAPI supplies system sound. High-resolution/high-FPS sustained load, HDR and protected/minimized sources need separate acceptance.
- Recorder and memo windows use Windows content protection. This can exclude them from other recording applications as well; macOS's own-process-only exclusion behavior is not reproduced.
- A Windows system cannot directly reuse the macOS connected-iPhone capture API. The mobile-device capture entry is explicitly unavailable.
- Camera and microphone paths are separate from screen/system audio; project packages carry the auxiliary files. Tests with generated camera/microphone media do not substitute for tests on physical devices.
- The installer bundles the media runtime, but WebView2 may need to be installed by its bootstrapper. The unsigned package has not undergone a clean-machine, signing or auto-update validation.

## 0.1.4 recording workflow

The editor manages named workspaces, recent workspaces and explicitly chosen temporary workspaces. The default root is the Windows Videos known folder plus `DogSC`; Settings can change it. Each workspace persists its descriptor and independent recording packages. Temporary workspaces are retained. Clicking Record first asks for a workspace when none is active, then opens the one 432×76 control bar (420×64 capsule). The gear expands that same native window to 608×470. Hover opens the submenu to the right; choosing an option keeps both menus open, and leaving their combined region closes them. It contains source/device selections, FPS and memo access. Capture source, region, microphone, system sound, camera and FPS are locked for the entire take, including pauses. End the take before changing them. First-use defaults select available devices and the primary display; subsequent settings are remembered.

Live monitoring and timeline playback share the main preview area. An empty editor enters live monitoring on Record. An existing edit keeps its view; timeline/material operations return to playback. Completed recordings append to the current timeline, preserving existing clips and effects; the main window is restored and seeks to the new take. The material library retains each independent source and can add another instance without duplicating the source. The workspace edit saves to main.dogscproject, while the original takes stay independent. Cross-source playback, thumbnails, pointers, camera/microphone clocks and export follow segment source IDs. Adding a take does not re-encode existing media. Recording does not hide the main window automatically; recursive screen capture is accepted. The playhead has a 3-pixel visible line and a 24-pixel drag target, with pointer capture, edge scroll and keyboard frame stepping.

## 0.1.5 timeline and material library

Timeline scale is fixed at 64 pixels per second at 1× zoom. Append, trim, delete, viewport resizing and collapsing the library do not rescale existing clips. Filmstrip cells stay 96 pixels wide and preserve source aspect ratio. Clips have persistent trim grips, source-time feedback and frame-step keyboard controls. Pointer reordering shows a floating clip, insertion slot and shifted neighbors, with edge autoscroll; Alt+Left/Right reorders from the keyboard. Canceled or unrelated pointer gestures do not commit a move.

The collapsible material library and tool rail span the left edge beside both preview and timeline. Library assets can be renamed, appended or removed. Removing a timeline clip retains its asset; removing a library asset removes all referencing clips and ripples effect tracks. Native workspace take packages move into `.trash` with a `restore.json` record. Original recording files and main-project media copies are retained; this is not a disk-space cleanup command. External imported files are never deleted. Before a take is moved, undo snapshots are relocated to the saved main project's media copies. Recovery from `.trash` is manual; no recovery browser is implemented yet.

An empty timeline is valid, persists across reloads and defaults to live monitoring. On first desktop launch the editor initializes the available default capture source, without requiring the recorder window first. Undo/redo restores valid clip selection and switches to timeline playback when clips return. Browser preview uses a desktop-required placeholder for live capture.

Additional regression commands: `node tests/timeline-geometry.mjs`, `node tests/clip-reorder.mjs`, `node tests/material-library.mjs`, and `node tests/project-sources.mjs`.

## 0.1.6 capture bounds

Opening the recorder shows a persistent, capture-excluded border around the chosen source. Before recording, move its label or resize any edge/corner. Bounds within 8 logical pixels of a display or visible window automatically select that source; other bounds become an even-pixel region within one monitor. Custom regions spanning monitors are rejected. Window bounds include the title bar and exclude invisible DWM resize margins. The border follows a captured window's position, stays visible during recording and pause, and becomes click-through while locked. Closing the idle recorder removes the border. Native command guards also enforce the lock during encoder startup and project finalization.

Regression commands: `node tests/capture-frame.mjs`, `node tests/capture-configuration.mjs`, and `node tests/recorder-interactions.mjs`. Native overlay, DPI, click-through and hardware capture require desktop acceptance in addition to unit tests.

## 0.1.6 compact material browser

The material browser occupies only the upper workspace. The timeline spans the area to the right of the fixed left tool rail regardless of whether the library is open. Preview mode uses clock/media icon buttons in the lower-left corner of the preview area.

Library thumbnails default to a small grid and can be resized with a slider. Sorting by import order, name or duration, direction and thumbnail size are remembered locally. Cards show a preview, name and duration; a numeric upper-right badge is shown only when the timeline usage count is positive. F2 or the context menu renames, and the context menu also adds, removes and displays actual media properties. Unknown metadata remains unknown. Native properties require an already authorized media path and read the file metadata/FFprobe off the UI thread.

Dragging a library item onto the timeline inserts it at a clip boundary with insertion feedback and edge scrolling. The new segments are inserted together, preserving source clocks and synchronizing effect tracks. Existing clips never rescale from the insertion. Effects crossing the insertion boundary are split; since the project schema has no animation-phase offset, those split fragments recalculate their easing. Undo restores the complete previous project. Empty timelines accept library items.

Regression commands: `node tests/material-library.mjs`, `node tests/library-drop.mjs`, and `node tests/project-sources.mjs`.

## 0.1.11 editor frame, localization and libraries

The editor is divided into six regions: menu bar, material library, viewer, parameters (tool rail plus inspector), timeline and status bar. Their placement is described in `src/layout/layoutConfig.ts`; `src/layout/AppShell.tsx` renders the grid and each region carries a stable `data-region` attribute. The View menu shows or hides the library, parameters, timeline and status bar, and Reset Layout restores the defaults. The parameter panel width is adjustable with a splitter. This supersedes the 0.1.6 note about the fixed left tool rail: the tool rail now belongs to the parameter region.

The menu bar (File, Edit, View, Recording, Help) reaches the existing commands, scene presets, appearance, language, the guide, update checks and About. The status bar shows recording state, save state, the selected clip, selection hints, project format, media engine state and the version. Clip speed and in/out fields stay in a clip bar at the bottom of the timeline.

Settings has General, Editor, Shortcuts and About tabs. About shows the version, checks GitHub Releases of this fork for a newer Windows installer (automatically at most once a day, or on demand) and opens the release page. The package is unsigned, so DogSC never downloads or replaces itself. The voluntary support sheet shows the original author's appreciation code.

The first launch plays a short intro, then a spotlight tour over the record button, library, tool rail, inspector, timeline, export button and menu bar. Windows needs no screen-recording permission, so the macOS permission pages become a welcome card. Help › First-Use Guide or Settings › General replays it. Steps whose region is hidden are skipped.

The interface is available in Simplified Chinese and English (follow system by default; View › Language or Settings › Editor). Chinese source text is the lookup key (`src/i18n`), so untranslated text falls back to Chinese. Native error messages are matched against templated dictionary entries. `node tests/i18n-coverage.mjs` fails when a Chinese string has no English entry; `node scripts/i18n-remaining.mjs` lists text not passed through `t()`. The recorder, memo and editor windows switch language together.

The background tab lists Windows wallpapers (current desktop picture, the Windows and theme sets, the 4K set preferring landscape variants, and lock-screen pictures) with cached thumbnails. Choosing one sets an image background; the project package copies it on save. Image backgrounds have a blur slider (0–80 px at a 1080-pixel short edge), rendered identically by enlarging the background, blurring and cropping in both the preview and FFmpeg. macOS dynamic/video wallpapers and procedural pattern backgrounds are not ported.

The cursor library offers white and black arrows, pointing hand, crosshair, I-beam, touch dot, spotlight ring and Always Hide. Sprites are defined once in `shared/cursor-styles.json`; the preview draws them as SVG and export rasterizes the same shapes with the hotspot on the pointer. Click feedback can be ripple (unchanged), glow, rings or flash, with alpha and size controls. Tilt while moving follows the macOS equations at 200–400%. The macOS per-style click durations are approximated by one 0.35 s window. Imported macOS projects map the cursor style, click style, opacity, scale and tilt; the macOS size multiplier is now converted to the Windows sprite size.

Regression commands: `node tests/editor-frame.mjs`, `node tests/i18n-coverage.mjs`, `cargo test --manifest-path crates/dogsc-media/Cargo.toml --test cursor_background`, and `cargo test --manifest-path src-tauri/Cargo.toml --lib wallpapers`.

## 0.1.12 dynamic capture snapping

Moving the capture frame by its label now snaps live by pointer position. Touching a display's top edge (8 logical pixels) snaps to that whole display. Resting on the title bar of the topmost window under the pointer (40 logical pixels, at most a third of the window height) snaps to that window; title bars hidden under another window are ignored. Leaving a snap returns to a free region; a frame that started as a whole display or window shrinks to three quarters around the grab point so it fits on one display. Releasing commits the snapped source exactly. Edge resizing keeps the previous behaviour. The capture frame and region selector no longer show the WebView context menu.

Regression: `cargo test --manifest-path src-tauri/Cargo.toml --lib capture_frame` and `node tests/editor-frame.mjs`. Real multi-monitor, mixed-DPI and custom title-bar applications need desktop acceptance.

## 0.1.13 layout, live source and dark theme

The parameters and timeline sit flush in the window like the library, separated by lines instead of rounded cards. The toolbar above the viewer was removed: Layout and Canvas Settings duplicated the Canvas panel, so the canvas ratio now lives at the top of Canvas › Layout (inline, no popover) and Add Zoom at Playhead moved to the Edit menu. Clip speed and in/out points replaced the frames/waveform switch in the timeline toolbar; the switch moved to the context menu of clips and of empty timeline space.

The live monitor header is a display switcher; a window or custom region is shown by name and size. On launch the editor resets a remembered custom region, or a window that no longer exists, to the whole display; the recorder keeps whatever is being adjusted.

Capture exclusion is re-applied after the capture frame and memo WebViews load. On Windows 10 the capture frame was blacked out in screen captures instead of excluded when protection was set only at window creation; the recorder bar, which re-applies it on resize, was excluded correctly. Wallpaper paths are canonicalized before authorization because the asset protocol compares canonical, case-sensitive paths; thumbnails fall back to the original image and then to the name.

The dark theme uses neutral greys with Blender's blue accent (`src/theme-dark.css`). The playhead is a 1.5-pixel line with a small head and no outline.

## 0.1.14 project size and sharper live view

The project plane (where clips are fitted before canvas ratio, padding and export resolution) no longer stays locked to the first recording. By default it follows the first clip on the timeline; Canvas › Layout › Project Size can instead follow a chosen source or use a custom even size (16–8192). The rule is a pure function of the project, applied after every change without an undo entry, so undo and redo stay consistent. A legacy single-source project is promoted into the source list before resizing so its media keeps its own size. Previously a portrait first take letterboxed every later landscape take.

The live monitor stream is area-averaged instead of nearest-neighbour sampled, up to a 1600-pixel longest edge (was 960 wide) at JPEG quality 82 (was 72), and paced at ~30 fps including encode time. Worst-case synthetic noise costs about 23 ms per frame in release builds; screen content is cheaper.

## 0.1.15 – 0.1.16 project manager, formats, music and subtitles

- Project format (resolution + fps, default 2560×1440 at 30 fps) replaces canvas ratio, project size and export resolution. Old projects get a format matching their previous output; export offers a 100/50/25% scale. Recording fps follows the project.
- The project manager opens first as a floating window: recent and default-directory projects merged, covers with hover playback and scrubbing, rename, show in Explorer, remove from recent, move to Recycle Bin. Autosave replaces the save button.
- Canvas panel: format above the Layout / Background / Frame tabs; clips can fit, fill or keep original size. Numeric controls accept typing, label scrubbing and reset to default.
- Timeline: "+" on every track, frames/waveform toggle on the video track, hover-only trim handles, narrow clips simplify. Ctrl+F fullscreen viewer; Ctrl+U floating monitor (a copy of the viewer: click plays, drag moves, double-click toggles fullscreen).
- Drop files on the library (library only), a folder, the timeline (placed at the drop point) or the viewer. Files are copied into the project's `media/` folder once. Library folders are logical groups; files never move on disk.
- Music track: clips with volume, fades, source in-point and mute; previewed in the editor and mixed on export.
- Subtitle track (T): type on the canvas, drag to place, style per track or per subtitle, SRT import/export. Preview and export use the same canvas renderer; export overlays a pre-rendered image sequence (`exportSubtitleTrack`).

## Editable timeline objects

The library includes built-in **屏幕录制** (Screen recordings) and **时间轨道** (Timelines) folders. New recordings enter Screen recordings; custom folders and manual moves remain available.

Use **保存为时间轨道** above the timeline to name and save the current edit, including audio and effects. Double-click the object's thumbnail or choose **编辑时间轨道** to reopen its internal clips. Dragging the object onto a timeline inserts one linked video clip. **保存并更新引用**, Ctrl+S, or **返回主时间轴** saves edits and refreshes every affected parent in dependency order. Rendering can take time; cancellation leaves the previous published references intact. Circular references are rejected.

Authored timeline contents and the main timeline are stored in the project, sharing the source catalog. Rendered videos are replaceable caches. Full-length references follow duration changes; trimmed references stay within the new source bounds. Saved objects and the media they reference are protected from unused-media cleanup.

The export dialog supports an individual saved timeline or **批量导出轨道** with checkboxes. Each selected timeline uses its own format and exports as `项目名称_轨道名称.mp4` (or `.m4a` for audio-only); existing files receive the next version. Cancel or an error stops the remaining queue while keeping completed outputs.

Regression checks: `node tests/timeline-objects.mjs`, `node tests/graphite-interactions.mjs`, the core `editable_timeline_media_survives_save_as_and_reopen` test, and the native project-resource tests. Native GPU recording/export acceptance remains a desktop check.
