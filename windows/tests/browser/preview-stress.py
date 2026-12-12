"""Windows QA only. Pass an isolated integration binary and the fixture directory
from verify-export-overlays.py. All workspaces use synthetic media and fresh profiles.
Example: python tests/browser/preview-stress.py EXE FIXTURE OUTPUT --case multi
"""
import argparse, ctypes as ct, json, os, socket, statistics, struct, subprocess, tempfile, time, urllib.request, uuid
from pathlib import Path
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
runtime=root/'src-tauri/resources/runtime'
arg=argparse.ArgumentParser()
arg.add_argument('exe',type=Path)
arg.add_argument('fixture',type=Path)
arg.add_argument('output',type=Path)
arg.add_argument('--case',choices=['hd','uhd','multi'],default='hd')
arg.add_argument('--single',action='store_true')
arg.add_argument('--prepare',action='store_true')
arg.add_argument('--no-audio',action='store_true')
arg.add_argument('--export',action='store_true')
a=arg.parse_args()
exe=a.exe.resolve()
assert exe.name in ('dogsc-integration.exe','dogsc-before.exe'), 'Use the QA build only'
out=a.output.resolve()
out.mkdir(exist_ok=True,parents=True)
tmp=Path(tempfile.mkdtemp(prefix=a.case+'-',dir=out))
print('RESULT',tmp,flush=True)
env=dict(os.environ,DOGSC_FFMPEG=str(runtime/'ffmpeg.exe'),DOGSC_FFPROBE=str(runtime/'ffprobe.exe'),
         PATH=str(runtime)+os.pathsep+os.environ['PATH'],WEBVIEW2_USER_DATA_FOLDER=str(tmp/'profile'))
def video(w,h,variant):
    file=out/f'motion-{w}-{variant}.mp4'
    if not file.exists():
        subprocess.run([env['DOGSC_FFMPEG'],'-v','error','-f','lavfi','-i','testsrc2=size=960x540:rate=60:duration=10',
            '-f','lavfi','-i','anullsrc=r=48000:cl=stereo:d=10','-vf',f'hue=h={variant*80},scale={w}:{h}',
            '-c:v','h264_nvenc','-preset','p3','-b:v','18M','-g','60','-pix_fmt','yuv420p','-c:a','aac',file],check=True)
    return str(file)
w,h=(1920,1080) if a.case=='hd' else (3840,2160)
p=json.loads((a.fixture/'full/project.json').read_text(encoding='utf8'))
p.pop('exportSubtitleTrack',None)
p.update(name='Stress-'+uuid.uuid4().hex[:9],width=w,height=h,fps=60,duration=10,sourcePath=video(w,h,0),hasAudio=True)
p['canvas']['format']=dict(width=w,height=h,fps=60)
p['segments'][0].update(sourceDuration=10,mediaMuted=a.no_audio)
p['chapterBar'].update(packId='doodle')
n=60 if a.case=='multi' else 10
p['markers']=[dict(id=f'm{i}',name=f'Step {i}',number=i+1,sourceTime=i*10/n,outputTime=i*10/n) for i in range(n)]
p['subtitles']=[dict(id=f's{i}',text=f'操作演示  /  Step {i}',start=i*.5,duration=.5,transition=0) for i in range(20)]
p['pointerEvents']=[dict(p['pointerEvents'][0],time=i+.3) for i in range(10)]
p['overlays']=[dict(id=f't{i}',kind='titleCard',layout='swiss',theme='auto',packId='marker',title=f'Demo {i}',
                    start=i*2,duration=1.8,enterDuration=.24,exitDuration=.24,curve='swift',accentColor='#ffab33') for i in range(5)]
card=p['stickers'][0]
p['stickers']=[]
p['sources']=[]
if a.case=='multi':
    for i in [1,2]:
        path=video(1920,1080,i)
        p['sources'].append(dict(id=str(i),name=f'Video {i}',sourcePath=path,width=1920,height=1080,duration=10,fps=60,hasAudio=True,pointerEvents=[]))
        p['stickers'].append(dict(card,id=f'video{i}',sourcePath=path,mediaSourceId=str(i),mediaSourceStart=0,mediaRate=1,mediaMuted=True,
                                  start=0,duration=10,x=.22+.55*(i-1),y=.29,width=.36,layer=i,holdMotion='push'))
if a.prepare:quit()
timing=ct.create_string_buffer(292)
struct.pack_into('I',timing,0,len(timing))
hz=None
if ct.windll.dwmapi.DwmGetCompositionTimingInfo(None,timing)==0:
    num,den=struct.unpack_from('<II',timing,20)
    if den:hz=num/den
result=dict(case=a.case,single=a.single,remote=bool(ct.windll.user32.GetSystemMetrics(4096)),desktopHz=hz)
def resources(ids):
    cpu=rss=0
    k=ct.windll.kernel32
    k.OpenProcess.restype=ct.c_void_p
    for pid in set(ids):
        h=ct.c_void_p(k.OpenProcess(0x410,False,pid))
        if not h:continue
        try:
            times=[ct.c_ulonglong() for _ in range(4)]
            if k.GetProcessTimes(h,*map(ct.byref,times)):cpu+=sum(x.value for x in times[2:])/1e7
            counters=ct.create_string_buffer(80)
            if ct.windll.psapi.GetProcessMemoryInfo(h,counters,80):rss+=struct.unpack_from('<Q',counters,16)[0]
        finally:k.CloseHandle(h)
    return cpu,round(rss/1048576,1)
def summary(x):
    x=sorted(x)
    return [round(v,2) for v in (statistics.median(x),x[int(.95*(len(x)-1))],max(x))] if x else []
def cadence(times):
    return summary([b-a for a,b in zip(times,times[1:])])
probe="""async main=>{
 const api=window.__TAURI_INTERNALS__,now=()=>performance.timeOrigin+performance.now();
 const d=window.perf={raf:[],native:[],stats:[],long:[],head:[],draw:[],errors:[],click:0};
 const on=(event,fn)=>api.invoke('plugin:event|listen',{event,target:{kind:'Any'},handler:api.transformCallback(e=>fn(e.payload))});
 await Promise.all([on('gpu-preview-time',v=>d.native.push([now(),v.time,v.anchor?.ms,v.playing])),
   on('gpu-preview-stats',v=>d.stats.push(v)),on('gpu-preview-error',v=>d.errors.push(v)),on('gpu-preview-error-sound',v=>d.errors.push(v))]);
 if(PerformanceObserver.supportedEntryTypes.includes('long-animation-frame'))
   new PerformanceObserver(l=>d.long.push(...l.getEntries().map(e=>[performance.timeOrigin+e.startTime,e.duration,e.blockingDuration,e.scripts.map(s=>[s.invoker,s.duration])]))).observe({type:'long-animation-frame'});
 const proto=CanvasRenderingContext2D.prototype,rect=proto.rect;
 proto.rect=function(x,y,w,h){
   if(x===0&&y===0&&h===this.canvas.height&&this.canvas.classList.contains('subtitle-layer')) d.draw.push([now(),w]);
   return rect.call(this,x,y,w,h)
 };
 const head=document.querySelector('.playhead');
 function tick(t){if(d.done)return;d.raf.push(performance.timeOrigin+t);if(main&&head)d.head.push([now(),Number(head.getAttribute('aria-valuenow'))]);requestAnimationFrame(tick)}
 requestAnimationFrame(tick);
 if(main)document.addEventListener('click',()=>{if(!d.click)d.click=now()},true)
}"""
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
env['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']=f'--remote-debugging-port={port} --remote-debugging-address=127.0.0.1'
proc=subprocess.Popen([exe],env=env,cwd=exe.parent)
url=f'http://127.0.0.1:{port}'
print('QA',proc.pid,url,flush=True)
gpu=None
try:
    with sync_playwright() as pw:
        for _ in range(150):
            try:urllib.request.urlopen(url+'/json/version',timeout=.4).close();break
            except OSError:time.sleep(.2)
        browser=pw.chromium.connect_over_cdp(url)
        cdp=browser.new_browser_cdp_session()
        ctx=browser.contexts[0]
        page=ctx.pages[0]
        page.wait_for_url('http://tauri.localhost/**')
        page.evaluate("localStorage.setItem('dogsc-onboarding-v1','done')")
        project=page.evaluate("a=>window.__TAURI_INTERNALS__.invoke('create_workspace_project',a)",dict(name=p['name'],directory=str(tmp),format=None))
        folder=Path(project['directory']).resolve()
        assert tmp.resolve() in folder.parents
        main=folder/'main.dogscproject'
        main.mkdir(exist_ok=True)
        (main/'project.json').write_text(json.dumps(p,ensure_ascii=False),encoding='utf8')
        page.reload()
        page.get_by_text(p['name'],exact=True).first.dblclick()
        page.locator('.video-canvas.gpu-active').wait_for(timeout=30000)
        views=[page]
        if not a.single:
            page.keyboard.press('Control+u')
            for _ in range(80):
                matches=[q for q in ctx.pages if 'view=monitor' in q.url]
                if matches:break
                page.wait_for_timeout(100)
            views.append(matches[0])
        for v in views:v.locator('canvas.subtitle-layer').wait_for()
        page.wait_for_timeout(1800)
        result['viewer']=page.locator('.video-canvas').bounding_box()
        ids=[proc.pid]+[i['id'] for i in cdp.send('SystemInfo.getProcessInfo')['processInfo']]
        try:
            gpu=subprocess.Popen(['nvidia-smi','--query-gpu=utilization.gpu,memory.used','--format=csv,noheader,nounits','-lms','400'],
                                 stdout=(tmp/'gpu.csv').open('w'),creationflags=subprocess.CREATE_NO_WINDOW)
        except OSError:pass
        for v in views:v.evaluate(probe,v==page)
        page.wait_for_timeout(1050)
        start=time.perf_counter();cpu,rss=resources(ids);memory=[rss]
        page.locator('[aria-label="播放 Space"]').click()
        while time.perf_counter()-start<8.2:
            page.wait_for_timeout(300);memory.append(resources(ids)[1])
        page.locator('[aria-label="暂停 Space"]').click(timeout=3000)
        result.update(cpuPct=round(100*(resources(ids)[0]-cpu)/(time.perf_counter()-start)/os.cpu_count(),2),peakWorkingSetMiB=max(memory))
        page.wait_for_timeout(450)
        for i,v in enumerate(views):
            data=v.evaluate('()=>{perf.done=true;return perf}')
            (tmp/f'trace{i}.json').write_text(json.dumps(data))
            if not i:click=data['click']
            native=[t for t,_,_,playing in data['native'] if playing]
            assert native and not data['errors'],data['errors']
            first,last=native[0],native[-1]
            if not i:
                stats=[s for s in data['stats'] if s.get('playing') and s['seconds']>=.5 and s['frames']>0]
                if stats:
                    result['submittedFPS']=round(sum(s['frames'] for s in stats)/sum(s['seconds'] for s in stats),2)
                    result['nativeMs']={k:summary([s[k] for s in stats if s.get(k) is not None]) for k in
                        ['renderAverageMs','presentAverageMs','intervalP95Ms','intervalMaxMs','firstPresentMs','audioClockMs']}
                    result['exactFrames']=[sum(s.get('exactFrames',0) for s in stats),sum(s['frames'] for s in stats)]
                    if stats[0].get('desktopHz') and hz:assert abs(stats[0]['desktopHz']-hz)<.1
            draws=[t for t,w in data['draw'] if first<=t<=last]
            assert len(draws)>30,len(draws)
            changes=[t for j,(t,x) in enumerate(data['head']) if j and data['head'][j-1][1]!=x and first<=t<=last]
            result[f'view{i}']=dict(idleRAF=cadence([t for t in data['raf'] if t<click]),raf=cadence([t for t in data['raf'] if first<=t<=last]),
                native=cadence(native),head=cadence(changes),draw=cadence(draws),warmDraw=cadence([t for t in draws if t>first+500]),
                drawsPerSec=round(1000*(len(draws)-1)/(draws[-1]-draws[0]),2),firstNativeMs=round(first-click,1),firstDrawMs=round(draws[0]-click,1),
                longFrames=[round(e[1]) for e in data['long'] if first<=e[0]<=last])
        if gpu:
            gpu.terminate();gpu.wait();gpu=None
            rows=[list(map(int,r.split(','))) for r in (tmp/'gpu.csv').read_text().splitlines() if r.replace(',','').replace(' ','').isdigit()]
            if rows:result.update(deviceBusyPct=summary([r[0] for r in rows]),deviceMiB=summary([r[1] for r in rows]))
        if len(views)>1:
            # Same paused output time must restore the same transparent foreground.
            digest="""async c=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
                c.getContext('2d').getImageData(0,0,c.width,c.height).data))).join('.')"""
            for _ in range(30):
                if len({v.locator('canvas.subtitle-layer').evaluate(digest) for v in views})==1:break
                page.wait_for_timeout(100)
            else:raise AssertionError('Paused foreground mismatch')
            result['pausedMatch']=True
            page.keyboard.press('Control+u');page.wait_for_timeout(400)
        (tmp/'result.json').write_text(json.dumps(result,indent=2))
        if a.export:
            # Exercise the real manifest builder and native export command on
            # the synthetic project. No user export path or dialog is touched.
            js=tmp/'prepare.js'
            subprocess.run(['node',root/'node_modules/esbuild/bin/esbuild','src/exportOverlays.ts',
                '--bundle','--global-name=stressExport','--define:import.meta.env={}','--outfile='+str(js)],cwd=root,check=True)
            movie=tmp/'stress.mp4'
            code=js.read_text(encoding='utf8')
            stamp=time.perf_counter()
            result['export']=page.evaluate("""async input=>{const {project,path}=input;"""+code+"""
                const t=performance.now(),{width,height,fps}=project;
                const prepared=await stressExport.withSubtitleTrack(project,width,height);
                const ready=performance.now();
                await window.__TAURI_INTERNALS__.invoke('export_project',{project:prepared,
                  jobId:crypto.randomUUID(),options:{outputPath:path,width,height,fps,audioOnly:false,quality:'balanced'}});
                return {prepareMs:ready-t,encodeMs:performance.now()-ready,track:prepared.exportSubtitleTrack};
            }""",dict(project=p,path=str(movie)))
            result['export']['seconds']=round(time.perf_counter()-stamp,3)
            prepared=tmp/'prepared'
            prepared.mkdir()
            (prepared/'project.json').write_text(json.dumps(dict(p,exportSubtitleTrack=result['export']['track'])),encoding='utf8')
            streams=json.loads(subprocess.check_output([env['DOGSC_FFPROBE'],'-v','error','-show_entries',
                'stream=codec_name,width,height,nb_frames,avg_frame_rate,duration','-of','json',movie]))['streams']
            result['export']['streams']=streams
            assert any(s.get('width')==w and s.get('height')==h and s.get('nb_frames')=='600' and s.get('avg_frame_rate')=='60/1' for s in streams)
            assert any(s.get('codec_name')=='aac' for s in streams)
            # Synthetic testsrc2 moves on every frame. Check the whole decoded
            # movie, independently of container metadata and encoder timing.
            hashes=subprocess.check_output([env['DOGSC_FFMPEG'],'-v','error','-i',movie,'-an',
                '-vf','scale=320:180','-f','framemd5','-'],text=True)
            frames=[s.split(',')[-1].strip() for s in hashes.splitlines() if not s.startswith('#')]
            result['export']['decoded']=len(frames)
            result['export']['repeated']=sum(x==y for x,y in zip(frames,frames[1:]))
            assert len(frames)==600 and not result['export']['repeated']
        (tmp/'result.json').write_text(json.dumps(result,indent=2))
        print(json.dumps(result),flush=True)
finally:
    if gpu:gpu.terminate();gpu.wait()
    if proc.poll() is None:
        subprocess.run(['powershell.exe','-NoProfile','-Command',f'(Get-Process -Id {proc.pid}).CloseMainWindow()'])
        proc.wait(timeout=15)
