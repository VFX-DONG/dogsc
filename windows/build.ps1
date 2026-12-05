param(
    [switch]$SkipInstall,
    [switch]$SkipTests,
    [switch]$WithoutMediaRuntime
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Invoke-Checked([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "Build step failed with exit code $LASTEXITCODE" }
}

if (-not $SkipInstall) { Invoke-Checked { npm ci } }
if (-not (Test-Path 'src-tauri/icons/icon.ico')) {
    Invoke-Checked { npm run tauri -- icon ../Resources/AppIconMaster.png --output src-tauri/icons }
}
if (-not $WithoutMediaRuntime) {
    & (Join-Path $PSScriptRoot 'prepare-media-runtime.ps1')
    $env:DOGSC_FFMPEG = Join-Path $PSScriptRoot 'src-tauri/resources/runtime/ffmpeg.exe'
    $env:DOGSC_FFPROBE = Join-Path $PSScriptRoot 'src-tauri/resources/runtime/ffprobe.exe'
}
if (-not $SkipTests) {
    if (-not $WithoutMediaRuntime) { Invoke-Checked { node tests/runtime-formats.mjs } }
    Invoke-Checked { cargo test --locked --manifest-path crates/dogsc-core/Cargo.toml }
    Invoke-Checked { cargo test --locked --manifest-path crates/dogsc-gpu/Cargo.toml }
    Invoke-Checked { cargo test --locked --manifest-path crates/dogsc-media/Cargo.toml }
    Invoke-Checked { cargo test --locked --manifest-path src-tauri/Cargo.toml --lib }
    Invoke-Checked { node tests/scene-parity.mjs }
    Invoke-Checked { node tests/recorder-components.mjs }
    Invoke-Checked { node tests/recorder-interactions.mjs }
    Invoke-Checked { node tests/project-sources.mjs }
    Invoke-Checked { node tests/material-library.mjs }
    Invoke-Checked { node tests/library-identity.mjs }
    Invoke-Checked { node tests/library-drop.mjs }
    Invoke-Checked { node tests/timeline-geometry.mjs }
    Invoke-Checked { node tests/timeline-gaps.mjs }
    Invoke-Checked { node tests/timeline-selection.mjs }
    Invoke-Checked { node tests/timeline-interactions.mjs }
    Invoke-Checked { node tests/decoration-geometry.mjs }
    Invoke-Checked { node tests/clip-placement-ui.mjs }
    Invoke-Checked { node tests/effect-selection.mjs }
    Invoke-Checked { node tests/effect-preview-curve.mjs }
    Invoke-Checked { node tests/graphite-interactions.mjs }
    Invoke-Checked { node tests/timeline-objects.mjs }
    Invoke-Checked { node tests/timeline-workflow.mjs }
    Invoke-Checked { node tests/video-transitions.mjs }
    Invoke-Checked { node tests/unused-materials.mjs }
    Invoke-Checked { node tests/media-editing.mjs }
    Invoke-Checked { node tests/gpu-preview.mjs }
    Invoke-Checked { node tests/monitor-sizing.mjs }
    Invoke-Checked { node tests/effect-clipboard.mjs }
    Invoke-Checked { node tests/canvas-ratio.mjs }
    Invoke-Checked { node tests/timeline-assist.mjs }
    Invoke-Checked { node tests/clip-reorder.mjs }
    Invoke-Checked { node tests/effect-inspector-sources.mjs }
    Invoke-Checked { node tests/project-transactions.mjs }
    Invoke-Checked { node tests/capture-configuration.mjs }
    Invoke-Checked { node tests/capture-frame.mjs }
    Invoke-Checked { node tests/workspace-race-check.mjs }
    Invoke-Checked { node tests/screen-group.mjs }
    Invoke-Checked { node tests/focus-picker.mjs }
    Invoke-Checked { node tests/export-target.mjs }
    Invoke-Checked { node tests/export-status.mjs }
    Invoke-Checked { node tests/export-history.mjs }
    Invoke-Checked { node tests/i18n-coverage.mjs }
}

$bundleArguments = @('run', 'tauri', '--', 'build', '--bundles', 'nsis')
if (-not $WithoutMediaRuntime) {
    $bundleArguments += @('--config', (Join-Path $PSScriptRoot 'src-tauri/runtime-bundle.json'))
}
& npm @bundleArguments
if ($LASTEXITCODE -ne 0) { throw "Tauri build failed with exit code $LASTEXITCODE" }
Write-Host 'Installer: windows/src-tauri/target/release/bundle/nsis'
