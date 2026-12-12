"""WebView2 integration on a separate DogSC QA app identifier, using synthetic media only.
Build dogsc-integration.exe with identifier com.vfxdong.dogsc.qa.integration.
Pass the output folder of scripts/verify-export-overlays.py as argv[1].
"""
from pathlib import Path
import json,os,sys,tempfile,time,subprocess,socket,uuid,urllib.request
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
exe=root/'src-tauri/target/release/dogsc-integration.exe'
runtime=root/'src-tauri/resources/runtime'
fixture=Path(sys.argv[1]).resolve()
doc=json.loads((fixture/'full/project.json').read_text(encoding='utf8'))
doc.pop('exportSubtitleTrack',None)
if '--pack' in sys.argv[2:]:
    doc['chapterBar']['packId']=sys.argv[sys.argv.index('--pack')+1]
gap_test='--gap' in sys.argv[2:]
if gap_test:
    segment=doc['segments'][0]
    doc['segments']=[dict(segment,sourceDuration=.4),
                     dict(segment,id=str(uuid.uuid4()),start=3.4,sourceStart=1.4,sourceDuration=.6)]
    for marker in doc['markers']:
        marker['outputTime']=marker['sourceTime']
if '--titles' in sys.argv[2:]:
    doc['overlays']=[dict(id='title'+str(i),kind='titleCard',layout='swiss',theme='auto',
        title='Title '+str(i),markerId='m'+str(i),start=i*2,duration=2,enterDuration=.2,
        exitDuration=.2,curve='swift',accentColor=color) for i,color in enumerate(['#ff0000','#00ff00'])]
tmp=Path(tempfile.mkdtemp(prefix='dogsc-native-qa-'))
name='Integration-'+uuid.uuid4().hex[:8]
doc['name']=name
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
env=dict(os.environ,WEBVIEW2_USER_DATA_FOLDER=str(tmp/'webview'),
         WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f'--remote-debugging-port={port} --remote-debugging-address=127.0.0.1',
         DOGSC_FFMPEG=str(runtime/'ffmpeg.exe'),DOGSC_FFPROBE=str(runtime/'ffprobe.exe'))
env['PATH']=str(runtime)+os.pathsep+env['PATH']
proc=subprocess.Popen([exe],env=env,cwd=exe.parent)
url=f'http://127.0.0.1:{port}'
print('QA',tmp,proc.pid,url,flush=True)
with sync_playwright() as pw:
    for _ in range(120):
        try:
            urllib.request.urlopen(url+'/json/version',timeout=.5).close()
            break
        except OSError:time.sleep(.25)
    browser=pw.chromium.connect_over_cdp(url)
    try:
        features=browser.new_browser_cdp_session().send('SystemInfo.getInfo')['gpu']['featureStatus']
        print('WebView2 GPU features', {k:features.get(k) for k in ['2d_canvas','gpu_compositing','rasterization']},flush=True)
    except Exception as error:
        print('GPU feature report unavailable',error,flush=True)
    ctx=browser.contexts[0]
    p=ctx.pages[0]
    p.set_default_timeout(12000)
    p.wait_for_url("http://tauri.localhost/**",timeout=20000)
    p.wait_for_load_state()
    p.evaluate("localStorage.setItem('dogsc-onboarding-v1','done')")
    created=p.evaluate("a=>window.__TAURI_INTERNALS__.invoke('create_workspace_project',a)",dict(name=name,directory=str(tmp),format=None))
    folder=Path(created['directory']).resolve()
    assert any(tmp.samefile(x) for x in folder.parents),folder
    main=folder/'main.dogscproject'
    main.mkdir(exist_ok=True)
    (main/'project.json').write_text(json.dumps(doc),encoding='utf8')
    p.reload()
    p.get_by_text(name,exact=True).first.dblclick()
    p.locator('.video-canvas').wait_for()
    p.wait_for_timeout(1800)
    print('editor',p.locator('body').inner_text()[:280],flush=True)
    p.keyboard.press('Control+u')
    for _ in range(50):
        mirrors=[page for page in ctx.pages if 'view=monitor' in page.url]
        if mirrors:break
        p.wait_for_timeout(200)
    assert mirrors,[page.url for page in ctx.pages]
    monitor=mirrors[0]
    monitor.locator('canvas.subtitle-layer').wait_for(timeout=10000)
    def digest(page):
        return page.locator('canvas.subtitle-layer').evaluate("""async c=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',c.getContext('2d').getImageData(0,0,c.width,c.height).data))).join('.')""")
    def synced():
        for _ in range(40):
            a=digest(p)
            if a==digest(monitor):return a
            p.wait_for_timeout(100)
        raise AssertionError('Different overlay pixels')
    a=synced()
    print('PASS real WebView2 monitor initial pixels',a[:20],flush=True)
    if doc['chapterBar'].get('packId')=='doodle':
        # Simulate a late font completion while paused, without a project edit
        # or seek that could independently rebuild the cached chapter artwork.
        p.evaluate("""()=>{
          const proto=CanvasRenderingContext2D.prototype, original=proto.fillText;
          window.railRepainted=false;
          proto.fillText=function(text,...args){
            if(String(text).includes('Prepare')) window.railRepainted=true;
            return original.call(this,text,...args);
          };
          window.restoreText=()=>{proto.fillText=original};
          document.fonts.dispatchEvent(new Event('loadingdone'));
        }""")
        try:
            for _ in range(40):
                if p.evaluate('window.railRepainted'):break
                p.wait_for_timeout(50)
            assert p.evaluate('window.railRepainted'), 'paused chapter retained stale glyphs'
            assert synced()==a
        finally:
            p.evaluate('window.restoreText()')
        print('PASS paused chapter font invalidation',flush=True)

    p.locator('.video-canvas.gpu-active').wait_for()
    p.get_by_text('文本',exact=True).first.click()
    ruler=p.locator('.ruler').first
    def seek(seconds):
        ruler.click(position={'x':round(seconds*64)+1,'y':22})
        p.wait_for_timeout(220)
    if '--transport' in sys.argv[2:]:
        # Native events catch even a transient start/stop between the two
        # clicks, which checking only the final paused button would miss.
        for view in [p,monitor]:
            view.evaluate("""async ()=>{
              window.transportSamples=[];
              const api=window.__TAURI_INTERNALS__;
              await api.invoke('plugin:event|listen',{event:'gpu-preview-time',
                target:{kind:'Any'},handler:api.transformCallback(e=>window.transportSamples.push(e.payload))});
            }""")
        delay=monitor.evaluate("window.__TAURI_INTERNALS__.invoke('monitor_double_click_ms')")
        area=monitor.locator('.monitor-app')
        point={'x':200,'y':130}
        head=p.locator('.playhead').first
        seek(.25)
        before=head.get_attribute('aria-valuenow')
        for fullscreen in [True,False]:
            area.dblclick(position=point,delay=min(60,delay//6))
            monitor.wait_for_timeout(delay+250)
            assert ('is-fullscreen' in area.get_attribute('class'))==fullscreen
            assert head.get_attribute('aria-valuenow')==before
            assert not p.evaluate('window.transportSamples.some(e=>e.playing)')
        print('PASS paused double-click enters and exits fullscreen without transport events',delay,flush=True)
        area.click(position=point)
        p.locator('[aria-label="暂停 Space"]').wait_for(timeout=delay+3000)
        p.wait_for_timeout(340)
        assert float(head.get_attribute('aria-valuenow'))>float(before)
        monitor.keyboard.press('Space')
        p.locator('[aria-label="播放 Space"]').wait_for(timeout=3000)
        p.wait_for_timeout(250)
        paired=[view.evaluate('window.transportSamples.filter(e=>e.playing)') for view in [p,monitor]]
        assert len(paired[0])>=2 and paired[0]==paired[1]
        assert all(e['anchor']['time']==e['time'] and .92<=e['anchor']['rate']<=1.08 for e in paired[0])
        assert all(a['anchor']['ms']<=b['anchor']['ms'] for a,b in zip(paired[0],paired[0][1:]))
        synced()
        print('PASS single-click play, Space pause, identical native anchors',len(paired[0]),flush=True)
    seek(1)
    base=synced()
    text=p.locator('.text-compact-input').first
    original=text.input_value()
    text.fill('暂停编辑 / paused update')
    assert text.evaluate('e=>document.activeElement===e')
    assert synced()!=base
    samples=[]
    for i in range(12):
        start=time.perf_counter()
        text.fill(f'暂停同步 {i}')
        updated=synced()
        assert updated!=base and (not i or updated!=previous)
        previous=updated
        samples.append(round((time.perf_counter()-start)*1000))
    print('Edit through both pixel reads, ms',sorted(samples),flush=True)
    text.fill(original)
    assert synced()==base
    text.press('Escape')
    print('PASS live unblurred edit and restoration',flush=True)
    for quality in ['1/2','1/4','原画']:
        p.locator('[aria-label="预览画质"]').click()
        p.get_by_text(quality,exact=True).last.click()
        seen=set()
        for at in [0,.5,1,1.42,1.47,1.96]:
            seek(at)
            seen.add(synced())
        assert len(seen)>=3
        print('PASS quality',quality,'six paused seeks',flush=True)
    seek(.25)
    head=p.locator('.playhead').first
    start=head.bounding_box()['x']
    p.locator('[aria-label="播放 Space"]').click()
    p.wait_for_timeout(350)
    p.locator('[aria-label="暂停 Space"]').click()
    p.locator('[aria-label="播放 Space"]').wait_for()
    assert head.bounding_box()['x']>start
    p.wait_for_timeout(500)
    synced()
    p.keyboard.press('Control+u')
    for _ in range(60):
        if monitor.is_closed():break
        p.wait_for_timeout(100)
    p.keyboard.press('Control+u')
    for _ in range(80):
        matches=[x for x in ctx.pages if 'view=monitor' in x.url and not x.is_closed()]
        if matches:break
        p.wait_for_timeout(100)
    monitor=matches[0]
    monitor.locator('canvas.subtitle-layer').wait_for(timeout=15000)
    seek(1)
    assert synced()==base
    print('PASS play, pause and reopen',flush=True)
    def expect_pixels(changed):
        for _ in range(35):
            a=digest(p)
            if (a!=base)==changed and a==digest(monitor):return
            p.wait_for_timeout(80)
        raise AssertionError(f'Expected matching changed={changed} pixels')
    clip=p.locator('[data-effect-kind=subtitles]').first
    clip.click(position={'x':26,'y':18})
    seek(1)
    p.locator('.inspector .insp-number-display').first.click()
    number=p.locator('.inspector .insp-number-input').first
    number.fill('79')
    expect_pixels(True)
    number.press('Escape')
    expect_pixels(False)
    color=p.locator('.inspector .insp-color-hex').first
    color.fill('#FF5500')
    expect_pixels(True)
    color.press('Enter')
    p.keyboard.press('Control+z')
    expect_pixels(False)
    print('PASS numeric cancellation and color undo',flush=True)
    box=p.locator('.subtitle-handle').bounding_box()
    x,y=box['x']+box['width']/2,box['y']+box['height']/2
    p.mouse.move(x,y)
    p.mouse.down()
    p.mouse.move(x+18,y-36,steps=6)
    expect_pixels(True)
    p.mouse.up()
    p.keyboard.press('Control+z')
    expect_pixels(False)
    clip.click(position={'x':26,'y':18})
    seek(1)
    p.keyboard.press('Delete')
    expect_pixels(True)
    p.keyboard.press('Control+z')
    expect_pixels(False)
    p.keyboard.press('Control+y')
    expect_pixels(True)
    p.keyboard.press('Control+z')
    expect_pixels(False)
    print('PASS live drag, delete, undo and redo',flush=True)
    if '--titles' in sys.argv[2:]:
        p.locator('[data-effect-id=title0]').click(position={'x':26,'y':18})
        p.locator('[data-effect-id=title1]').click(modifiers=['Control'],position={'x':26,'y':18})
        seek(1)
        base=synced()
        field=p.locator('.inspector .insp-color-hex')
        assert field.get_attribute('placeholder')=='—'
        field.fill('#0099FF')
        expect_pixels(True)
        field.press('Escape')
        expect_pixels(False)
        p.locator('.inspector .pack-pill').nth(1).click()
        expect_pixels(True)
        p.keyboard.press('Control+z')
        expect_pixels(False)
        print('PASS paused batch title color, cancel, pack and undo in both windows',flush=True)
    if gap_test:
        seek(.1)
        # Observe the shared half-open progress clip on both overlay canvases.
        for page in [p,monitor]:
            page.evaluate("""()=>{
              window.samples=[];
              const proto=CanvasRenderingContext2D.prototype,rect=proto.rect;
              proto.rect=function(x,y,w,h){
                if(x===0 && y===0 && h===this.canvas.height && this.canvas.classList.contains('subtitle-layer')) samples.push([performance.timeOrigin+performance.now(),w,this.getContextAttributes().willReadFrequently]);
                return rect.call(this,x,y,w,h);
              };
            }""")
        p.locator('[aria-label="播放 Space"]').click()
        def wait_head(at):
            deadline=time.monotonic()+12
            while float(head.get_attribute('aria-valuenow'))<at:
                assert time.monotonic()<deadline,at
                p.wait_for_timeout(20)
        if '--steady' in sys.argv:
            # Record a separate uninterrupted pass, then repeat while inserting
            # markers. The clip hook samples draw calls, not physical scanout.
            wait_head(3.5)
            p.locator('[aria-label="暂停 Space"]').click()
            for view in [p,monitor]:
                trace=[(t,w) for t,w,cpu in view.evaluate('samples') if not cpu]
                intervals=sorted(b[0]-a[0] for a,b in zip(trace,trace[1:]))
                assert len(trace)>25 and all(b[1]>=a[1] for a,b in zip(trace,trace[1:]))
                print('Steady draw intervals ms, median/p95/max', [round(intervals[int((len(intervals)-1)*q)],2) for q in [.5,.95,1]],flush=True)
                view.evaluate('window.samples=[]')
            seek(.1)
            p.locator('[aria-label="播放 Space"]').click()
        for at in [.8,1.8,2.8]:
            wait_head(at)
            p.keyboard.press('m')
            assert not p.evaluate('document.activeElement.matches("input,textarea")')
        wait_head(3.5)
        p.locator('[aria-label="暂停 Space"]').click()
        assert p.locator('.text-compact-row').count()==5
        for page in [p,monitor]:
            trace=page.evaluate('samples')
            widths=[w for _,w,_ in trace]
            playback=[(t,w) for t,w,cpu in trace if not cpu]
            assert len(playback)>25
            assert all(b[1]>=a[1] for a,b in zip(playback,playback[1:])), 'progress moved backwards'
            intervals=sorted(b[0]-a[0] for a,b in zip(playback,playback[1:]))
            print('Playback draw intervals ms, median/p95/max', [round(intervals[int((len(intervals)-1)*q)],2) for q in [.5,.95,1]],flush=True)
            assert len(set(widths))>25 and max(widths)-min(widths)>700,widths[:12]
            print('PASS continuous chapter fill across empty main track',len(set(widths)),flush=True)
        seek(1)
        synced()
    p.keyboard.press('Control+u')
    p.wait_for_timeout(800)

# Close only this isolated app via the standard Windows close request.
subprocess.run(['powershell.exe','-NoProfile','-Command',
                f'(Get-Process -Id {proc.pid}).CloseMainWindow()'],check=True)
proc.wait(timeout=15)
