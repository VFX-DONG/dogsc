"""Reproducible Chrome UI acceptance. Synthetic recording, no desktop IPC."""
from pathlib import Path
import tempfile, subprocess
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
def text_cases(p):
    ev=p.evaluate;loc=p.locator;k=p.keyboard
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    k.press('m');p.wait_for_timeout(150)
    assert not ev('document.activeElement.matches("input,textarea")')
    loc('.text-compact-row.is-selected .text-compact-input').click()
    k.insert_text('新书签');k.press('m');k.press('t');k.press('Backspace');k.press('Backspace');k.press('Enter')
    p.get_by_role('button',name='添加书签 M').last.click()
    assert loc('.text-compact-row').count()==5
    assert ev('document.activeElement.value')==''
    k.insert_text('同位置');k.press('Escape')
    r=loc('.text-compact-row');inputs=loc('.text-compact-input')
    inputs.nth(0).click();inputs.nth(1).click(modifiers=['Control']);inputs.nth(3).click(modifiers=['Control','Shift'])
    assert loc('.text-compact-row.is-selected').count()==4,loc('.text-compact-row.is-selected').count()
    inputs.nth(1).click(button='right')
    menu=loc('.text-object-menu')
    assert menu.get_by_text('批量修改名称').count()
    menu.locator('.text-marker-palette button').nth(1).click()
    assert loc('.text-compact-row.is-selected').count()==4
    inputs.nth(1).click(button='right')
    menu.get_by_text('批量修改名称').click();menu.locator('input').fill('演示')
    menu.get_by_text('应用',exact=True).click()
    assert inputs.nth(0).input_value()=='演示 1'
    assert inputs.nth(3).input_value()=='演示 4'
    k.press('Control+z');p.wait_for_timeout(120)
    assert inputs.nth(1).input_value()=='新书签'
    inputs.nth(0).click();inputs.nth(1).click(modifiers=['Control']);inputs.nth(1).click(button='right')
    dialogs=[]
    def dialog(d):
     dialogs.append(d.message)
     if len(dialogs)==1:d.dismiss()
     else:d.accept()
    p.on('dialog',dialog)
    menu.get_by_text('删除书签 (2)').click()
    assert r.count()==5 and len(dialogs)==1
    inputs.nth(1).click(button='right');menu.get_by_text('删除书签 (2)').click()
    assert r.count()==3 and len(dialogs)==2
    k.press('Control+z');assert r.count()==5
    k.press('Control+y');assert r.count()==3
    ruler=loc('.ruler').first
    ruler.click(position={'x':170,'y':8},button='right')
    assert menu.locator('input').count()==1
    assert ev('document.activeElement.tagName')=='INPUT'
    menu.get_by_text('始终显示书签名称').click()
    assert loc('.ruler-marker.show-name').count()==4
    k.press('Escape')
    inputs.first.click(button='right')
    menu.get_by_text('删除空书签 (1)').click()
    assert r.count()==3 and len(dialogs)==2
    k.press('t');p.wait_for_timeout(100)
    assert ev('document.activeElement.tagName')=='TEXTAREA'
    k.insert_text('插入');k.press('Escape')
    inputs.first.click();inputs.nth(1).click(modifiers=['Control']);inputs.first.click(button='right')
    menu.get_by_text('批量编辑样式').click()
    assert '已选 2 条' in loc('.inspector').inner_text()
    assert not errors,errors


    field=loc('.inspector .insp-color-hex').first
    field.fill('#FF5500');field.press('Enter');p.wait_for_timeout(1100)
    assert ev('read().project.subtitles.filter(s=>s.style?.color?.toLowerCase()==="#ff5500").length')==2
    loc('.inspector button').first.click()
    assert loc('.text-compact-row.is-selected').count()==2
    inputs.first.click(button='right');menu.get_by_text('删除空字幕 (1)').click()
    assert r.count()==4 and len(dialogs)==2
    loc('.toast button').first.click()
    assert r.count()==5
    loc('.text-compact-meta').first.click()
    k.press('Control+a')
    assert loc('.text-compact-row.is-selected').count()==5
    k.press('Delete')
    assert len(dialogs)==3 and r.count()==0
    k.press('Control+z');assert r.count()==5
    k.press('m');k.press('Enter');k.press('m');k.press('Enter')
    marks=loc('.ruler-marker')
    stack=loc('.ruler-marker').evaluate_all('a=>a.filter(m=>m.title.includes("\\n")).map(m=>m.getBoundingClientRect().x)')
    assert len(stack)>=2
    idx=marks.evaluate_all('a=>a.map((m,i)=>m.title.includes("\\n")?i:-1).filter(i=>i>=0).at(-1)')
    marks.nth(idx).click(button='right',force=True)
    assert menu.locator('select option').count()>=2
    menu.locator('select').select_option(index=0)
    menu.locator('input').fill('堆叠编辑');k.press('Enter')
    assert '堆叠编辑' in inputs.evaluate_all('a=>a.map(m=>m.value)')
    assert not errors,errors
    # Color and preference persist across all creation paths.
    inputs.first.click(button='right')
    menu.locator('.text-marker-palette button').nth(4).click()
    p.get_by_role('button',name='添加书签 M').first.click()
    assert ev('document.activeElement.matches(".text-compact-input")')
    created=loc('.text-compact-row.is-selected .text-marker-dot')
    assert created.evaluate('e=>e.style.background')=='rgb(142, 78, 198)'
    k.press('Escape')
    # An empty cleanup is scoped to all visible timeline objects even under search.
    search=loc('.text-panel-search input')
    search.fill('堆叠编辑')
    assert r.count()==1
    inputs.first.click(button='right')
    menu.locator('button').filter(has_text='删除空书签').click()
    assert len(dialogs)==3
    search.fill('')
    assert all(name.strip() for name in inputs.evaluate_all('els=>els.map(e=>e.value)'))
    loc('.insp-panel-switch button').first.click()
    inputs.first.click(button='right');menu.locator('summary').click()
    dur=menu.locator('input[type=number]').last
    dur.fill('1.625');dur.press('Enter');k.press('Escape')
    p.wait_for_timeout(1000)
    assert ev('read().project.subtitles[0].duration')==1.625
    inputs.first.click();k.press('Control+a');k.press('Backspace')
    assert len(dialogs)==3 and r.count()==5
    assert not errors,errors
    print("PASS text input, batch names/colors, cleanup, confirmations, undo, coincident markers")

def run():
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        js=Path(tmp)/"editor.js"
        subprocess.run(["node",root/"node_modules/esbuild/bin/esbuild","tests/browser/tracks-fixture.tsx","--bundle",
            "--jsx=automatic","--define:import.meta.env={}","--external:/fonts/*","--external:/images/*",
            "--external:/assets/*","--loader:.svg=dataurl","--loader:.png=dataurl","--outfile="+str(js)],cwd=root,check=True)
        browser=pw.chromium.launch(channel="chrome",headless=True)
        for fn,mode,width,dpi in cases:
            p=browser.new_page(viewport={"width":width,"height":960 if width>1400 else 800},device_scale_factor=dpi,locale="zh-CN",permissions=["clipboard-read","clipboard-write"])
            p.set_default_timeout(4500)
            errors=[]
            p.on("pageerror",lambda e:errors.append(str(e)))
            p.route("**/*",lambda r:r.fulfill(body='<html data-theme="dark"><meta charset="utf-8"><body><div id="root"></div></body></html>',content_type="text/html") if r.request.url.endswith("/") else r.abort())
            p.goto("http://localhost/#"+mode)
            p.add_style_tag(path=js.with_suffix(".css"));p.add_script_tag(path=js)
            p.locator("#rail-test" if mode=="rail" else ".timeline-body").wait_for()
            if fn==follow_cases:
                def reopen():
                    p.goto("about:blank");p.goto("http://localhost/#reopen")
                    p.add_style_tag(path=js.with_suffix(".css"));p.add_script_tag(path=js)
                    p.locator(".timeline-body").wait_for()
                follow_cases(p,reopen)
            else:fn(p)
            assert not errors,errors
            p.close()
        browser.close()

def conversion_tail_cases(p):
    loc=p.locator
    p.get_by_title("文本",exact=True).first.click()
    loc(".insp-panel-switch button").filter(has_text="字幕").click()
    rows=loc(".text-compact-input")
    rows.first.click()
    rows.last.click(modifiers=["Shift"])
    rows.last.click(button="right")
    loc(".text-object-menu").get_by_text("转为书签并移除字幕",exact=True).click()
    assert loc(".text-compact-row.is-selected").count()==4
    p.wait_for_function("!read().project.subtitles.length && read().project.markers.length===4")
    assert p.evaluate("read().project.markers.map(m=>m.outputTime)")==[0,5,10,15]
    p.keyboard.press("Control+z")
    p.wait_for_function("read().project.subtitles.length===4 && !read().project.markers.length")
    print("PASS last bookmark still visible after moving all captions without main clips")

def conversion_cases(p):
    loc=p.locator
    selected=loc(".text-compact-row.is-selected .text-compact-input")
    rows=loc(".text-compact-input")
    menu=loc(".text-object-menu")
    def convert(index,label):
        rows.nth(index).click(button="right")
        menu.get_by_text(label,exact=True).click()
    def values():
        return selected.evaluate_all("els=>els.map(e=>e.value)")
    def undo():
        p.keyboard.press("Control+z")
        p.wait_for_function("JSON.stringify([read().project.markers,read().project.subtitles])===baseline")
    def tab(name):
        loc(".insp-panel-switch button").filter(has_text=name).click()
    p.wait_for_function("read().project.markers.every(m=>Number.isFinite(m.outputTime))")
    p.evaluate("window.baseline=JSON.stringify([read().project.markers,read().project.subtitles])")
    p.get_by_title("文本",exact=True).first.click()
    tab("书签")
    loc(".text-panel-search input").fill("书签0")
    tab("字幕")
    convert(1,"转为书签并保留字幕")
    assert values()==["字幕1"]
    p.wait_for_function("read().project.markers.length===4 && read().project.subtitles.length===4")
    assert p.evaluate("read().project.markers.at(-1).outputTime")==5
    # Coincident bookmarks append to the existing cue in stable list order.
    rows.nth(1).click(modifiers=["Control"])
    convert(1,"转为字幕并保留书签")
    assert values()==["字幕1\n书签1\n字幕1"],values()
    p.wait_for_function("read().project.subtitles[1].text.includes('书签1') && read().project.markers.length===4")
    p.keyboard.press("Control+z")
    p.wait_for_function("read().project.subtitles[1].text==='字幕1'")
    undo()
    tab("字幕")
    rows.first.click()
    rows.nth(2).click(modifiers=["Control"])
    convert(2,"转为书签并移除字幕")
    assert values()==["字幕0","字幕2"]
    p.wait_for_function("read().project.markers.length===5 && read().project.subtitles.length===2")
    undo()
    tab("书签")
    rows.first.click()
    rows.nth(1).click(modifiers=["Control"])
    convert(0,"转为字幕并移除书签")
    assert values()==["书签0","字幕1\n书签1"]
    p.wait_for_function("read().project.markers.length===1 && read().project.subtitles.length===5")
    assert p.evaluate("read().project.subtitles.map(s=>[s.start,s.duration])")==[[0,1],[5,3],[10,3],[15,3],[1,4]]
    undo()
    print("PASS both text conversions, keep/remove, collisions, selection, search reset and atomic undo")

def output_cases(p):
    k=p.keyboard;loc=p.locator;ev=p.evaluate
    p.get_by_title("文本",exact=True).first.click()
    loc(".insp-panel-switch button").filter(has_text="书签").click()
    p.get_by_role("button",name="复制章节目录").first.click()
    result=ev("outputs()")
    # Windows normalizes clipboard newlines to CRLF. Compare the exact lines.
    p.wait_for_function("async text=>(await navigator.clipboard.readText()).replaceAll('\\r\\n','\\n')===text",arg=result["directory"])
    assert result["texts"]==["字幕0","字幕1","字幕2"]
    assert "书签1" in result["directory"] and "独立图文" not in result["directory"]
    assert "书签" not in result["srt"] and "独立图文" not in result["srt"]
    loc(".insp-panel-switch button").filter(has_text="字幕").click()
    time=loc(".text-compact-meta").first
    block=loc('[data-effect-id=s0]').first
    old=block.evaluate("e=>e.style.width")
    time.hover();p.mouse.wheel(0,-100);p.wait_for_timeout(400)
    assert block.evaluate("e=>e.style.width")!=old
    box=time.bounding_box()
    p.mouse.move(box["x"]+10,box["y"]+10);p.mouse.down()
    k.down("Shift");p.mouse.move(box["x"]+45,box["y"]+10,steps=10);k.up("Shift");p.mouse.up()
    assert block.evaluate("e=>parseFloat(e.style.left)")>0
    time.dblclick();precise=loc(".text-precise-time")
    precise.fill("00:01.25");precise.press("Enter")
    assert abs(block.evaluate("e=>parseFloat(e.style.left)")-80)<1
    search=loc(".text-panel-search input");search.fill("字幕1")
    loc(".text-compact-input").first.click(button="right")
    loc(".text-object-menu").get_by_text("编辑字幕样式").click()
    loc(".inspector button").first.click()
    assert search.input_value()=="字幕1"
    search.fill("")
    loc(".text-compact-meta").nth(1).click()
    k.press("t")
    assert loc(".text-compact-row").count()==3
    assert ev("document.activeElement.value")=="字幕1"
    print("PASS chapter clipboard, SRT round trip, time gestures, detail return and same-start reuse")

def track_cases(p):
    loc=p.locator;ev=p.evaluate
    p.wait_for_timeout(350)
    assert loc(".effect-label").evaluate_all("a=>a.map(e=>e.dataset.trackKind)")==["subtitles","zooms","overlays"]
    label=loc('.effect-label[data-track-kind=overlays]')
    fold=label.locator(".track-fold")
    if fold.get_attribute("aria-expanded")=="false":fold.click()
    sticky=[".ruler",".ruler-label",".video-track",".video-track-label"]
    def tops():return [loc(q).bounding_box()["y"] for q in sticky]
    before=tops()
    scroll=loc(".timeline-scroll")
    for pos in [160,550,900,999999]:
        scroll.evaluate("(e,pos)=>e.scrollTop=pos",pos);p.wait_for_timeout(100)
        assert tops()==before
        assert scroll.evaluate("e=>e.scrollTop")==loc(".track-labels").evaluate("e=>e.scrollTop")
        assert abs(label.bounding_box()["y"]-loc(".track-overlay").bounding_box()["y"])<1
    assert 0<loc('[data-effect-kind=subtitles]').count()<100
    scroll.evaluate("e=>e.scrollLeft=e.scrollWidth");p.wait_for_timeout(200)
    assert loc('[data-effect-id=s599]').count()==1 and not loc('[data-effect-id=s0]').count()
    scroll.evaluate("e=>e.scrollLeft=0");p.wait_for_timeout(150)
    clip=loc('[data-effect-id=o39]')
    first=clip.bounding_box()
    p.mouse.move(first["x"]+first["width"]/2,first["y"]+15)
    p.mouse.down()
    p.mouse.move(first["x"]+first["width"]/2+350,first["y"]+15,steps=28)
    p.wait_for_timeout(150)
    moved=clip.bounding_box()
    assert abs(moved["y"]-first["y"])<1 and moved["x"]>first["x"]+300,(first,moved)
    p.mouse.up();p.wait_for_timeout(200)
    assert clip.evaluate("e=>parseFloat(e.style.top)")<40
    fold.evaluate("e=>e.click()")
    assert label.get_attribute("class").find("collapsed")>=0
    assert loc(".track-overlay .collapsed-effect").count()==40
    fold.evaluate("e=>e.click()")
    scroll.evaluate("e=>e.scrollTop=200");p.wait_for_timeout(100)
    assert tops()==before
    power=label.locator(".track-power")
    power.evaluate("e=>e.click()");assert power.get_attribute("aria-pressed")=="false"
    p.keyboard.press("Control+z");assert power.get_attribute("aria-pressed")=="true"
    old=clip.bounding_box()["width"]
    scroll.hover();p.keyboard.down("Control");p.mouse.wheel(0,-100);p.keyboard.up("Control");p.wait_for_timeout(220)
    assert clip.bounding_box()["width"]>old
    # The main track stays pinned after horizontal zoom.
    scroll.evaluate("e=>e.scrollTop=200");p.wait_for_timeout(100)
    assert tops()==before
    print("PASS 60 min, 600 captions, 40-way overlap, migrated order, sticky rows, live drag, release, fold, power/undo, zoom",p.viewport_size,ev("devicePixelRatio"))

def follow_cases(p,reopen):
    loc=p.locator;ev=p.evaluate
    for kind in ["redactions","overlays"]:
        fold=loc(f'.effect-label[data-track-kind={kind}] .track-fold')
        if fold.get_attribute("aria-expanded")=="false":fold.click()
    mask=loc('[data-effect-id="mask"]');guide=loc('[data-effect-id="guide"]')
    mask.click();guide.click(modifiers=["Control"])
    guide.click(button="right")
    p.get_by_role("menuitem",name="跟随主画面素材").click()
    p.wait_for_function("read().project.redactions[0].followPlane && read().project.overlays[0].followPlane")
    guide.click(button="right")
    p.get_by_role("menuitem",name="关联到起点所在视频").click()
    p.wait_for_function("read().project.clipLinks?.length===2")
    # Header order and visibility are independent of authored geometry.
    graphics=loc('.effect-label[data-track-kind=overlays]')
    areas=loc('.effect-label[data-track-kind=redactions]')
    a=graphics.bounding_box();b=areas.bounding_box()
    p.mouse.move(a['x']+52,a['y']+12);p.mouse.down()
    p.mouse.move(b['x']+52,b['y']+12,steps=12);p.mouse.up()
    p.wait_for_function("JSON.parse(localStorage.getItem('dogsc-track-order-v3')).indexOf('overlays')>JSON.parse(localStorage.getItem('dogsc-track-order-v3')).indexOf('redactions')")
    graphics.locator(".track-power").click()
    p.wait_for_function("read().project.disabledTracks.includes('overlays')")
    reopen()
    assert graphics.locator(".track-power").get_attribute("aria-pressed")=="false"
    assert graphics.bounding_box()["y"]>areas.bounding_box()["y"]
    assert ev("read().project.disabledTracks.includes('cameraMotions') && read().project.clipLinks.length===2")
    graphics.locator(".track-power").click()
    mask.click();guide.click(modifiers=["Control"]);guide.click(button="right")
    p.get_by_role("menuitem",name="解除素材跟随").click()
    p.wait_for_function("!read().project.redactions[0].followPlane && !read().project.overlays[0].attachToScreen")
    assert ev("read().project.clipLinks.length")==2
    guide.click(button="right");p.get_by_role("menuitem",name="解除关联",exact=True).click()
    p.wait_for_function("!read().project.clipLinks.length")
    p.keyboard.press("Control+z")
    p.wait_for_function("read().project.clipLinks.length===2")
    print("PASS batch follow, independent time links, track reorder, disable, reopen, detach, undo")

def rail_cases(p):
    host=p.locator("#rail-test")
    p.evaluate("tick(20.5)")
    p.wait_for_function("document.querySelector('#rail-test').scrollTop>500")
    host.evaluate("e=>e.scrollTop=100")
    p.wait_for_timeout(100)
    p.evaluate("tick(31.2)")
    assert host.evaluate("e=>e.scrollTop")==100
    p.evaluate("showRail(1)")
    p.wait_for_function("document.querySelector('#rail-test').scrollTop>900")
    field=p.locator(".text-compact-row textarea").nth(31)
    field.focus();field.fill("中文 M T")
    old=host.evaluate("e=>e.scrollTop")
    p.evaluate("tick(40.2)")
    assert host.evaluate("e=>e.scrollTop")==old and field.evaluate("e=>document.activeElement===e")
    assert field.input_value()=="中文 M T"
    print("PASS playback clock follow, manual scroll pause, seek resume, focus retained")

def marker_cases(p):
    loc=p.locator
    k=p.keyboard
    loc('[aria-label="添加书签 M"]').first.click()
    field=loc('.text-compact-row.is-selected .text-compact-input')
    field.fill("仍在编辑")
    k.press("m")
    assert loc('.text-compact-row').count()==1
    head=loc('.playhead')
    box=head.bounding_box()
    ruler=loc('.ruler').bounding_box()
    y=ruler['y']+12
    p.mouse.move(box['x']+box['width']/2,y)
    p.mouse.down()
    stamps=[]
    for x in [180,280,280,390]:
        p.mouse.move(ruler['x']+x,y,steps=4)
        stamps.append(float(head.get_attribute('aria-valuenow')))
        k.down("m");k.down("m");k.up("m")
        assert 'dragging' in head.get_attribute('class')
        assert not p.evaluate('document.activeElement.matches("input,textarea")')
    p.mouse.up()
    assert stamps[0]<stamps[1]==stamps[2]<stamps[3]
    assert loc('.text-compact-row').count()==5
    p.wait_for_function("read().project.markers.length===5")
    actual=p.evaluate("read().project.markers.slice(1).map(m=>m.outputTime)")
    assert all(abs(a-b)<.001 for a,b in zip(stamps,actual)),(stamps,actual)
    k.press("Control+z")
    assert loc('.text-compact-row').count()==4
    print("PASS mark while dragging without main clips, repeated positions, focus, repeat suppression and undo")

def empty_cases(p):
    p.keyboard.press("m")
    p.keyboard.press("m")
    assert p.locator('.text-compact-row').count()==2
    p.wait_for_function("read().project.markers.length===2")
    assert p.evaluate("read().project.markers.every(m=>m.outputTime===0)")
    p.locator('.ruler').click(button='right',position={'x':192,'y':18})
    p.wait_for_function("read().project.markers.length===3")
    assert abs(p.evaluate("read().project.markers[2].outputTime")-3)<.05
    assert p.locator('.text-object-menu').is_visible()
    print("PASS zero-duration bookmarks")

cases=[(conversion_tail_cases,"markers-only",1550,1),(conversion_cases,"",1550,1),(marker_cases,"markers-only",1550,1),(empty_cases,"empty",1550,1),(rail_cases,"rail",1280,1),(follow_cases,"follow",1550,1),(track_cases,"tracks",1280,1.5),(track_cases,"tracks",1550,1),(output_cases,"outputs",1550,1),(text_cases,"",1550,1)]
run()
