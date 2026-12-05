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
    Invoke-Checked { node scripts/verify.mjs --tests-only }
}

$bundleArguments = @('run', 'tauri', '--', 'build', '--bundles', 'nsis')
if (-not $WithoutMediaRuntime) {
    $bundleArguments += @('--config', (Join-Path $PSScriptRoot 'src-tauri/runtime-bundle.json'))
}
& npm @bundleArguments
if ($LASTEXITCODE -ne 0) { throw "Tauri build failed with exit code $LASTEXITCODE" }
Write-Host 'Installer: windows/src-tauri/target/release/bundle/nsis'
