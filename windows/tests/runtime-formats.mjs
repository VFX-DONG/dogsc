// Real import/proxy compatibility checks for the exact packaged FFmpeg.
// DOGSC_REFERENCE_FFMPEG optionally supplies an independent fixture encoder.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync} from 'node:fs';
import {resolve, join} from 'node:path';
const ffmpeg = process.env.DOGSC_FFMPEG || resolve('src-tauri/resources/runtime/ffmpeg.exe');
const ffprobe = process.env.DOGSC_FFPROBE || resolve('src-tauri/resources/runtime/ffprobe.exe');
const reference = process.env.DOGSC_REFERENCE_FFMPEG || ffmpeg;
mkdirSync('work', {recursive:true});
const directory = mkdtempSync(resolve('work/runtime-formats-'));
function run(binary,args) {
  const result = spawnSync(binary,args,{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:4*1024*1024});
  assert.equal(result.status,0,`${binary}: ${result.error || result.stderr}`);
  return result.stdout;
}
const cases = [
  {name:'H264-AAC',extension:'mp4',video:'h264',audio:'aac',args:['-c:v','libx264','-preset','ultrafast','-c:a','aac']},
  {name:'HEVC-AAC',extension:'mp4',video:'hevc',audio:'aac',args:['-c:v','libx265','-preset','ultrafast','-x265-params','pools=1:frame-threads=1:log-level=error','-c:a','aac']},
  {name:'VP9-Opus',extension:'webm',video:'vp9',audio:'opus',args:['-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-c:a','libopus']},
  {name:'AV1-Opus',extension:'mkv',video:'av1',audio:'opus',args:['-c:v','libaom-av1','-cpu-used','8','-threads','2','-c:a','libopus']},
  {name:'MPEG4-MP3',extension:'avi',video:'mpeg4',audio:'mp3',args:['-c:v','mpeg4','-c:a','libmp3lame']},
];
for(const entry of cases) {
  const input=join(directory,`${entry.name}.${entry.extension}`), output=join(directory,`${entry.name}-proxy.mp4`);
  run(reference,['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','testsrc2=s=160x90:r=10','-f','lavfi','-i','sine=frequency=500:sample_rate=48000','-t','0.4',...entry.args,input]);
  const info=JSON.parse(run(ffprobe,['-v','error','-show_streams','-show_format','-of','json',input]));
  assert.equal(info.streams.find(s=>s.codec_type==='video').codec_name,entry.video);
  assert.equal(info.streams.find(s=>s.codec_type==='audio').codec_name,entry.audio);
  assert.ok(Number(info.format.duration)>0);
  run(ffmpeg,['-hide_banner','-loglevel','error','-y','-i',input,'-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac',output]);
  const proxy=JSON.parse(run(ffprobe,['-v','error','-show_streams','-of','json',output]));
  assert.equal(proxy.streams.find(s=>s.codec_type==='video').codec_name,'h264');
  assert.equal(proxy.streams.find(s=>s.codec_type==='audio').codec_name,'aac');
  console.log(`PASS ${entry.name}: probe, decode and H264/AAC proxy`);
}
console.log(`${cases.length} format checks passed. Local fixtures: ${directory}`);
