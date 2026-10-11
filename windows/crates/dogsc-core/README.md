# DogSC portable core

`Project` is Windows schema version 1, **not** the macOS `RecorderProject`
schema 23–27. All public JSON uses camelCase. Unknown fields survive native
round trips through flattened maps. Imported macOS JSON survives in
`legacyDocument` without dropping unknown fields.

## Clock and coordinate contracts

- `duration` is original source duration. Output duration is the sum of each
  `sourceDuration / playbackRate` in the ordered `segments` array.
- Source-clock data: pointer events, recording markers, camera and microphone
  synchronization. Output-clock data: zooms, screen motion, stickers, redactions.
- The source mapping is half-open at cuts; an exact cut selects the next clip.
- Normalized camera/sticker positions identify their center on the canvas.
  Redaction coordinates identify a top-left rectangle on the original screen.
- Camera source time = `(sourceTime - startOffset) * timeScale + sourceStartTime`.
- Canvas padding, corner radius, shadow and border use pixels at 1080 output
  height; `canvas_layout` scales them by `outputHeight / 1080`.
  `canvas.shadow` defaults to 24. Imported Swift `shadowStrength` is
  mapped using a factor of 80.

`apply_edit` accepts tagged actions `split`, `delete`, `trim`, `reorder`, `rate`,
`restore`, `duplicateEffect`, and `autoZoom`. Mutating a clip also transforms authored effect ranges along
with retained material. Marker and camera clocks are unchanged. `History`
provides validated atomic snapshot edits, bounded undo and redo.

## Rendering

`scene_at` returns source mapping, the zoom transform, cursor sample and an
`EffectsScene` containing camera time/position, projected screen corners,
intro opacity, sticker animation, redaction rectangles, click animation and
audio gains, plus screen/zoom focus masks. `PreparedScene` sorts and indexes
recorded pointer movement once, so exports query it in logarithmic time.
Static 60 Hz mouse samples do not reset the idle visibility timer.
`ffmpeg_screen_expressions[_for_bounds]` lowers the same screen
motion and projection equations to FFmpeg expressions (`in / fps`).
`ffmpeg_camera_expressions` lowers camera motion and zoom-following size to
FFmpeg expressions in output seconds (`t`).

Corners are clockwise TL/TR/BR/BL. FFmpeg's perspective filter instead expects
TL/TR/BL/BR, so callers must swap the last two. Padded bounds may extend outside
the unit square. Clipping or rescaling the projection is the renderer's job.

## Project packages

`load_project_package(path, probe)` loads either a package directory or manifest.
The supplied media probe is only required for original macOS manifests, whose
JSON does not contain source duration and dimensions.

`save_project_package(project, destination)` creates a portable package,
including the primary recording, independent camera and microphone recordings,
sticker images, and `image:` canvas backgrounds. It stores package-relative paths and returns absolute paths
for playback. Save As on imported packages preserves every original asset and
the original `project.json`; current edits go in `windows-project.json`.
Conflicting assets, traversal paths, and escaping links are rejected. Manifests
are written via a synchronized temporary file and replacement rename.

## Remaining differences from macOS

This is a functioning foundation, not a claim of pixel-identical restoration.
Current differences requiring further porting and comparison recordings:

- Zoom uses smoothstep; Swift spring dynamics, custom Beziers, asymmetric enter/
  exit progress offsets and connected automatic zoom envelopes are not exact.
- Screen 3D supports Euler rotations, perspective and linear/radial focus;
  original rect-space anchors, chrome geometry and complex chaining differ.
- Camera style, synchronization and motion clips are supported. Piecewise
  synchronization anchors, camera source crop and original shape aspect-ratio
  transitions are not yet ported; roundness and size interpolate continuously.
- Cursor interpolation avoids anticipating idle gaps, but original spring
  smoothing, cursor asset bitmaps, modifier icons and motion tilt differ.
- Sticker basic fade/pop/cardinal slides and layers work. Diagonal/complementary
  exits, independent enter/exit curves, borders, backdrop blur, screen/camera
  suppression and original material geometry remain to be ported.
- Redaction rectangles and blur/spotlight scene values exist; original rounded
  masking, spotlight feathering and easing need renderer-level comparison.
- Intro uses a shared smoothstep envelope; original element staggering and
  element-specific motion curves differ.
- Original dynamic backgrounds, frame chrome and pattern assets are preserved
  in the legacy manifest but do not yet have complete Windows equivalents.

`export_swift_project` is a conservative manifest adapter for imported projects,
not an asset converter. It merges supported cuts/canvas/zoom/markers into the
original JSON and returns warnings for unsupported synchronization. Windows
native sidecar save/load preserves all current Windows effects.

## Checks

```powershell
cargo test --manifest-path windows/crates/dogsc-core/Cargo.toml
cargo clippy --manifest-path windows/crates/dogsc-core/Cargo.toml --all-targets -- -D warnings
cd windows
node tests/scene-parity.mjs
```

The parity check runs the Rust fixture generator and compares both regular and
indexed TypeScript evaluators. Fixtures include cuts, speed changes, crop/layout,
screen/camera animation, focus effects, cursor timing and overlay boundaries.
