"""Chrome smoke test of the editor with a synthetic recorded shortcut, no desktop IPC."""
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = """
import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './src/App';
import {newProject} from './src/model';
import {writeSession,readSession} from './src/editorSession';
import {installFocusRelease} from './src/ui/focusRelease';
import './src/styles/index';
installFocusRelease();
window.read=()=>readSession().project;
localStorage.setItem('dogsc-onboarding-v1','done');
const project=newProject('Demo','fixture.mp4',60,1920,1080);
project.pointerEvents=[{kind:'key',label:'Ctrl + S',shortcut:true,x:0,y:0,time:1.8}];
project.subtitles=[{id:'s',start:0,duration:4,text:'保存当前工程',transition:0}];
project.canvas.background='#17191e';
writeSession({project,projectPath:null,time:2,savedAt:Date.now()});
createRoot(document.getElementById('root')).render(<React.StrictMode><App startup={{kind:'resume'}}/></React.StrictMode>);
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "editor.js"
    subprocess.run(["node", root/"node_modules/esbuild/bin/esbuild", "--bundle", "--loader=tsx",
                    "--jsx=automatic", "--define:import.meta.env={}", "--external:/fonts/*",
                    "--external:/images/*", "--external:/assets/*", "--loader:.svg=dataurl",
                    "--loader:.png=dataurl", "--outfile="+str(js)], input=fixture.encode(), cwd=root, check=True)
    browser=pw.chromium.launch(channel="chrome",headless=True)
    p=browser.new_page(viewport={"width":1550,"height":960},locale="zh-CN")
    errors=[]
    p.on("pageerror",lambda e:errors.append(str(e)))
    p.route("**/*",lambda r:r.fulfill(body='<html data-theme="dark"><meta charset="utf-8"><body><div id="root"></div></body></html>',content_type="text/html") if r.request.url.endswith("/") else r.abort())
    p.goto("http://localhost/")
    p.add_style_tag(path=js.with_suffix(".css"))
    p.add_script_tag(path=js)
    p.set_default_timeout(5000)
    loc=p.locator
    def pixels():
        p.wait_for_timeout(200)
        return loc("canvas.subtitle-layer").first.evaluate("c=>c.toDataURL()")
    loc("#tab-media").focus()
    p.keyboard.press("ArrowRight")
    assert loc("#tab-effects").get_attribute("aria-selected")=="true"
    assert loc(".fx-card-main").count()>0
    p.get_by_role("button",name="图文特效库",exact=True).click()
    assert loc(".fx-thumb").count()>=25
    # The first paused frame briefly primes the accelerated canvas. Wait
    # through its 250 ms timer and 12 frames before comparing exact pixels.
    p.wait_for_timeout(300)
    p.evaluate("()=>new Promise(done=>{let n=15;function frame(){if(--n)requestAnimationFrame(frame);else done()}requestAnimationFrame(frame)})")
    before=pixels()
    loc('[title*="松开恢复"]').first.hover()
    p.mouse.down()
    assert pixels()!=before
    p.mouse.up()
    assert pixels()==before
    loc(".fx-thumb").nth(1).click()
    added=pixels()
    assert added!=before
    p.keyboard.press("Control+z")
    assert pixels()==before
    p.keyboard.press("Control+y")
    assert pixels()==added
    p.keyboard.press("m")
    p.keyboard.press("Escape")
    loc(".insp-panel-switch button").filter(has_text="按键").click()
    inspector=loc(".inspector")
    assert "没有录制事件" not in inspector.inner_text()
    assert not inspector.locator(".submgr-row,.keys-inline").count()
    switch=inspector.get_by_role("switch").first
    before=pixels()
    switch.click()
    assert pixels()!=before
    switch.click()
    assert pixels()==before
    # Drop another guide into a different location and alter its content.
    def drag(source, x, y):
        source.scroll_into_view_if_needed()
        box=source.bounding_box()
        p.mouse.move(box["x"]+box["width"]/2,box["y"]+box["height"]/2)
        p.mouse.down()
        p.mouse.move(x,y,steps=12)
        p.mouse.up()
    canvas=loc(".video-canvas").bounding_box()
    drag(loc(".fx-thumb").nth(1),canvas["x"]+.34*canvas["width"],canvas["y"]+.3*canvas["height"])
    copy=loc(".inspector textarea.graphic-copy")
    copy.fill("第一步 · Save changes and continue\n确认后再进入下一步")
    copy.blur()
    target=loc(".callout-handle.is-target").last
    pos=target.bounding_box()
    drag(target,pos["x"]+32,pos["y"]+23)
    def items():
        p.wait_for_timeout(950)
        return p.evaluate("read().overlays")
    old=items()
    assert len(old)==2 and abs(old[-1]["x"]-.34)<.01
    hit=loc('[data-overlay-id="'+old[-1]["id"]+'"]').first.bounding_box()
    p.keyboard.down("Alt")
    drag(loc(".fx-thumb").nth(2),hit["x"]+hit["width"]/2,hit["y"]+hit["height"]/2)
    p.keyboard.up("Alt")
    updated=items()
    assert len(updated)==2 and updated[-1]["graphic"]["family"]!=old[-1]["graphic"]["family"]
    for field in ("text","x","y","targetX","targetY","duration","id"):
        assert updated[-1][field]==old[-1][field],field
    loc(".fx-tools [aria-label^='仅应用动画']").first.click()
    animated=items()[-1]
    assert animated["graphic"]["motion"]=="still" and animated["graphic"]["family"]==updated[-1]["graphic"]["family"]
    loc(".fx-tools [aria-label^='收藏']").first.click()
    assert p.evaluate("JSON.parse(localStorage['dogsc.graphics.v1']).stars.length===1 && JSON.parse(localStorage['dogsc.graphics.v1']).recent.length>0")
    print("PASS F01/F03 drop, bilingual content, target drag, Alt replacement, animation only, stars and recent")
    assert not errors,errors
    print("PASS paused trial, insertion, undo/redo, recorded key visibility and removal")
    browser.close()
