# Synthetic ten-minute project. Run after building the play_bench and export_bench release examples.
param([Parameter(Mandatory)][string]$Fixture)
$ErrorActionPreference='Stop'
$base=Split-Path $PSScriptRoot
$runtime=Join-Path $base 'src-tauri/resources/runtime'
$env:DOGSC_FFMPEG=Join-Path $runtime 'ffmpeg.exe'
$env:DOGSC_FFPROBE=Join-Path $runtime 'ffprobe.exe'
$env:PATH="$runtime;$env:PATH"
$bin=Join-Path $base 'crates/dogsc-media/target/release/examples'
$out=New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("dogsc-bench-"+[guid]::NewGuid()))
Write-Output $out.FullName
$source=Join-Path $out 'dark.mp4'
& $env:DOGSC_FFMPEG -loglevel error -f lavfi -i 'testsrc2=size=3840x2160:rate=30:duration=12' -vf 'eq=brightness=-0.27:saturation=0.35' -c:v h264_nvenc -preset p2 $source
if($LASTEXITCODE){throw 'fixture encode failed'}
$p=Get-Content (Join-Path $Fixture 'full/project.json') -Raw -Encoding UTF8|ConvertFrom-Json
$p.sourcePath=$source
$p.width=3840
$p.height=2160
$p.fps=30
$p.duration=12
$p.PSObject.Properties.Remove('exportSubtitleTrack')
$p.PSObject.Properties.Remove('overlays')
$p.PSObject.Properties.Remove('stickers')
$p.segments=@(1..50|ForEach-Object {@{id=[guid]::NewGuid().ToString();sourceStart=0;sourceDuration=12;playbackRate=1}})
$file=Join-Path $out 'project.json'
$p|ConvertTo-Json -Depth 32|Set-Content $file -Encoding utf8NoBOM
foreach($width in 1920,960,480){
  $log=Join-Path $out "$width.txt"
  $height=[int]($width*9/16)
  $job=Start-Process (Join-Path $bin 'play_bench.exe') -ArgumentList @($out.FullName,295,305,$width,$height) -PassThru -WindowStyle Hidden -RedirectStandardOutput $log
  $peak=0
  $working=0
  while(!$job.HasExited){
    $job.Refresh()
    $working=[Math]::Max([long]$working,[long]$job.PeakWorkingSet64)
    $gpu=Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -Filter "Name LIKE 'pid_$($job.Id)[_]%'"|Measure-Object DedicatedUsage -Sum
    $peak=[Math]::Max([double]$peak,[double]$gpu.Sum)
    Start-Sleep -Milliseconds 400
  }
  if($job.ExitCode){throw "Playback failed $width"}
  Write-Output "$width x $height peak working set $working bytes, sampled dedicated GPU $peak bytes"
  Get-Content $log -Tail 3
}
$p.segments=@($p.segments[0])
$p|ConvertTo-Json -Depth 32|Set-Content $file -Encoding utf8NoBOM
& (Join-Path $bin 'export_bench.exe') $out.FullName (Join-Path $out 'export.mp4') 1920 1080
if($LASTEXITCODE){throw 'export failed'}
