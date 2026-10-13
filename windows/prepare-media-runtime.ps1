param(
    [string]$ArchivePath,
    [string]$CacheDirectory = (Join-Path $PSScriptRoot 'work/media-runtime')
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'media-runtime.json') -Raw | ConvertFrom-Json
$runtime = Join-Path $PSScriptRoot 'src-tauri/resources/runtime'
$manifestPath = Join-Path $runtime 'runtime-manifest.json'
function Write-BundleConfig {
    @{ bundle = @{ resources = @{ 'resources/runtime/' = 'runtime/' } } } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'src-tauri/runtime-bundle.json') -Encoding utf8
}

# Do not replace the smaller runtime with whichever full build happens to be on PATH.
if (Test-Path -LiteralPath $manifestPath) {
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    $valid = $manifest.archiveSha256 -eq $config.sha256 -and $manifest.profile -eq $config.profile
    foreach ($name in @('ffmpeg', 'ffprobe')) {
        $file = Join-Path $runtime "$name.exe"
        if (-not (Test-Path -LiteralPath $file) -or -not $manifest.$name) { $valid = $false; break }
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $manifest.$name) { $valid = $false; break }
    }
    # Shared builds run only with their exact libraries next to the executables.
    if ($manifest.libraries) {
        foreach ($library in $manifest.libraries.PSObject.Properties) {
            $file = Join-Path $runtime $library.Name
            if (-not (Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $library.Value) { $valid = $false; break }
        }
    }
    $headers = Join-Path $CacheDirectory 'include/libavcodec/avcodec.h'
    if ($valid -and (Test-Path -LiteralPath (Join-Path $runtime 'FFmpeg-LICENSE.txt')) -and (Test-Path -LiteralPath $headers)) {
        & (Join-Path $PSScriptRoot 'test-media-runtime.ps1') -RuntimeDirectory $runtime
        Write-BundleConfig
        Write-Host "Using verified $($config.profile) $($config.version)."
        return
    }
}

New-Item -ItemType Directory -Path $CacheDirectory -Force | Out-Null
if (-not $ArchivePath) {
    $ArchivePath = Join-Path $CacheDirectory $config.archive
    if (-not (Test-Path -LiteralPath $ArchivePath)) {
        $partial = "$ArchivePath.partial"
        Invoke-WebRequest -Uri $config.url -OutFile $partial
        if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $config.sha256) {
            throw 'Downloaded media runtime checksum does not match media-runtime.json.'
        }
        Move-Item -LiteralPath $partial -Destination $ArchivePath
    }
}
if ((Get-FileHash -LiteralPath $ArchivePath -Algorithm SHA256).Hash -ne $config.sha256) {
    throw 'Media runtime checksum mismatch. Refusing to extract or bundle it.'
}
$extractor = Get-Command 7z.exe -ErrorAction SilentlyContinue
$sevenZip = if ($extractor) { $extractor.Source } else { Join-Path $env:ProgramFiles '7-Zip/7z.exe' }
if (-not (Test-Path -LiteralPath $sevenZip)) { throw '7-Zip is required to prepare the compact media runtime.' }
$stage = Join-Path $CacheDirectory ([guid]::NewGuid().ToString('N'))
& $sevenZip x $ArchivePath "-o$stage" -y -bso0
if ($LASTEXITCODE -ne 0) { throw 'Media runtime extraction failed.' }
$distribution = Join-Path $stage $config.directory
$bin = Join-Path $distribution 'bin'
& (Join-Path $PSScriptRoot 'test-media-runtime.ps1') -RuntimeDirectory $bin
# Gyan ships LICENSE, BtbN ships LICENSE.txt.
$license = @('LICENSE', 'LICENSE.txt') | ForEach-Object { Join-Path $distribution $_ } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $license) { throw 'Media runtime license is missing.' }

# Keep the previous local runtime for diagnosis/rollback; do not recursively delete it.
if (Test-Path -LiteralPath $runtime) {
    $runtimeFull = [IO.Path]::GetFullPath($runtime)
    $resourcesFull = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'src-tauri/resources')) + [IO.Path]::DirectorySeparatorChar
    if (-not $runtimeFull.StartsWith($resourcesFull, [StringComparison]::OrdinalIgnoreCase)) { throw 'Runtime path escaped resources directory.' }
    $backup = Join-Path $CacheDirectory ('previous-runtime-' + [guid]::NewGuid().ToString('N'))
    $backupFull = [IO.Path]::GetFullPath($backup)
    $cacheFull = [IO.Path]::GetFullPath($CacheDirectory) + [IO.Path]::DirectorySeparatorChar
    if (-not $backupFull.StartsWith($cacheFull, [StringComparison]::OrdinalIgnoreCase)) { throw 'Backup path escaped runtime cache.' }
    Move-Item -LiteralPath $runtimeFull -Destination $backupFull
}
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
foreach ($name in @('ffmpeg.exe', 'ffprobe.exe')) { Copy-Item -LiteralPath (Join-Path $bin $name) -Destination $runtime }
$libraries = [ordered]@{}
foreach ($library in Get-ChildItem -LiteralPath $bin -Filter '*.dll') {
    Copy-Item -LiteralPath $library.FullName -Destination $runtime
    $libraries[$library.Name] = (Get-FileHash -LiteralPath (Join-Path $runtime $library.Name) -Algorithm SHA256).Hash
}
& (Join-Path $PSScriptRoot 'test-media-runtime.ps1') -RuntimeDirectory $runtime
Copy-Item -LiteralPath $license -Destination (Join-Path $runtime 'FFmpeg-LICENSE.txt')
# The GPU exporter (crates/dogsc-gpu) compiles against the headers of this exact build.
$headers = Join-Path $distribution 'include'
if (Test-Path -LiteralPath $headers) {
    $include = Join-Path $CacheDirectory 'include'
    if (Test-Path -LiteralPath $include) { Remove-Item -LiteralPath $include -Recurse -Force }
    Copy-Item -LiteralPath $headers -Destination $include -Recurse
}
if (Test-Path -LiteralPath (Join-Path $distribution 'README.txt')) { Copy-Item -LiteralPath (Join-Path $distribution 'README.txt') -Destination $runtime }
$version = (& (Join-Path $runtime 'ffmpeg.exe') -version | Select-Object -First 1)
$manifest = [ordered]@{
    profile = $config.profile
    version = $version
    archiveUrl = $config.url
    archiveSha256 = $config.sha256
    ffmpeg = (Get-FileHash -LiteralPath (Join-Path $runtime 'ffmpeg.exe') -Algorithm SHA256).Hash
    ffprobe = (Get-FileHash -LiteralPath (Join-Path $runtime 'ffprobe.exe') -Algorithm SHA256).Hash
    libraries = $libraries
    upstream = $config.upstream
    source = $config.source
    note = 'Pinned upstream build (see media-runtime.json), not a custom DogSC FFmpeg compilation. Public distribution requires corresponding source and third-party notices for this exact build.'
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $manifestPath -Encoding utf8
Write-BundleConfig
Write-Host "Prepared $($config.profile) $($config.version) without FFplay or development files."
