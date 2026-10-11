param(
    [Parameter(Mandatory = $true)][string]$RuntimeDirectory
)
$ErrorActionPreference = 'Stop'
$ffmpegPath = Join-Path $RuntimeDirectory 'ffmpeg.exe'
$ffprobePath = Join-Path $RuntimeDirectory 'ffprobe.exe'
if (-not (Test-Path -LiteralPath $ffmpegPath) -or -not (Test-Path -LiteralPath $ffprobePath)) {
    throw 'Both ffmpeg.exe and ffprobe.exe are required.'
}
function Read-Components([string]$Option) {
    $lines = & $ffmpegPath -hide_banner $Option 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Cannot inspect FFmpeg $Option" }
    $names = @{}
    foreach ($line in $lines) {
        if ([string]$line -match '^\s*[A-Z.]{1,6}\s+([a-zA-Z0-9_,.-]+)(?:\s|$)') {
            foreach ($name in ($Matches[1] -split ',')) { $names[$name] = $true }
        } elseif ($Option -eq '-protocols' -and [string]$line -match '^\s*([a-z0-9_]+)\s*$') {
            $names[$Matches[1]] = $true
        }
    }
    return $names
}
# Keep the executable contract next to packaging, including internal transparent
# intermediate codecs. A compact runtime must pass this before it can be bundled.
$required = [ordered]@{
    '-encoders' = @('libx264','aac','qtrle','ffv1','png','mjpeg','pcm_s16le','pcm_f32le','rawvideo','h264_nvenc','h264_qsv','h264_amf')
    '-decoders' = @('h264','hevc','mpeg4','vp8','vp9','mjpeg','png','qtrle','ffv1','aac','mp3float','opus','vorbis','flac','pcm_s16le','pcm_f32le','rawvideo')
    '-demuxers' = @('mov','matroska','avi','wav','image2','rawvideo','concat','f32le','s16le')
    '-muxers' = @('mp4','mov','matroska','image2','rawvideo','f32le','wav','null')
    '-devices' = @('dshow','lavfi')
    '-protocols' = @('file','pipe')
    '-filters' = @('trim','setpts','fps','format','scale','crop','pad','setsar','settb','atrim','asetpts','atempo','aresample','aformat','apad','anullsrc','concat','volume','adelay','amix','anull','sendcmd','overlay','split','gblur','eq','alphamerge','alphaextract','zoompan','geq','color','lutrgb','colorchannelmixer','perspective','drawbox','fade','tpad','hflip','rotate','testsrc2','sine','null')
}
$total = 0
foreach ($option in $required.Keys) {
    $available = Read-Components $option
    foreach ($name in $required[$option]) {
        if (-not $available.ContainsKey($name)) { throw "Media runtime is missing $option component: $name" }
        $total++
    }
    if ($option -eq '-decoders' -and -not ($available.ContainsKey('libaom-av1') -or $available.ContainsKey('libdav1d'))) {
        throw 'Media runtime must retain software AV1 decoding.'
    }
}
$probeVersion = & $ffprobePath -version 2>&1
if ($LASTEXITCODE -ne 0) { throw 'FFprobe failed to start.' }
Write-Host "PASS: $total required media components and software AV1 decoding; FFprobe starts."
Write-Host 'Hardware encoder presence is checked; actual GPU availability is tested by the recorder at runtime.'
