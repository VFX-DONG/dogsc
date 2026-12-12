"""Real editor in Chrome. No native IPC or personal project files."""
from pathlib import Path
import subprocess, tempfile
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
fixture="""
import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './src/App';
import {newProject} from './src/model';
import {writeSession,readSession} from './src/editorSession';
import {installFocusRelease} from './src/ui/focusRelease';
import './src/styles/index';
installFocusRelease();
localStorage.setItem('dogsc-onboarding-v1','done');
import {nestCurrentTimeline} from './src/timelineObjects';
const project=nestCurrentTimeline(nestCurrentTimeline(newProject('Demo','fixture.mp4',60,1920,1080),'Inner'),'Outer');
project.objectColors=Object.fromEntries(project.timelineLibrary.objects.map(o=>[o.id,'#ff453a']));
window.session=readSession;
if(!readSession())writeSession({project,projectPath:null,time:2,savedAt:Date.now()});
window.read=()=>readSession().project;
createRoot(document.getElementById('root')).render(<React.StrictMode><App startup={{kind:'resume'}}/></React.StrictMode>);
"""
with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
    js=Path(tmp)/'app.js'
    subprocess.run(['node',root/'node_modules/esbuild/bin/esbuild','--bundle','--loader=tsx','--jsx=automatic',
        '--define:import.meta.env={}','--external:/fonts/*','--external:/images/*','--external:/assets/*',
        '--loader:.svg=dataurl','--loader:.png=dataurl','--outfile='+str(js)],cwd=root,input=fixture.encode(),check=True)
    b=pw.chromium.launch(channel='chrome',headless=True)
    p=b.new_page(viewport={'width':1550,'height':960},locale='zh-CN')
    p.set_default_timeout(4500)
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.route('**/*',lambda r:r.fulfill(body='<html data-theme="dark"><meta charset="utf-8"><body><div id="root"></div></body></html>',content_type='text/html') if r.request.url.endswith('/') else r.abort())
    p.goto('http://localhost/')
    p.add_style_tag(path=js.with_suffix('.css'))
    p.add_script_tag(path=js)
    loc=p.locator
    key=p.keyboard.press
    clip=loc('[data-timeline-clip]').first
    scroll=loc('.timeline-scroll')
    bar=loc('.timeline-object-bar')
    def enter(name):
        box=clip.bounding_box()
        p.mouse.dblclick(scroll.bounding_box()['x']+140,box['y']+box['height']/2)
        bar.get_by_text(name,exact=True).wait_for()
    def check_view(time,left):
        p.wait_for_function('t=>Math.abs(session().time-t)<.001',arg=time,timeout=4000)
        assert scroll.evaluate('el=>el.scrollLeft')==left
    clip.wait_for()
    main_left=scroll.evaluate('el=>{el.scrollLeft=90;return el.scrollLeft}')
    enter('Outer')
    assert not loc('.timeline-back').count()
    # Seek only after the initial project snapshot is written. Otherwise
    # the project change can mask missing persistence for a paused seek.
    p.wait_for_function("session().project.timelineLibrary.activeId && session().time===0")
    outer_left=scroll.evaluate('el=>{el.scrollLeft=145;return el.scrollLeft}')
    loc('.ruler').click(position={'x':outer_left+190,'y':10})
    p.wait_for_function('session().project.timelineLibrary.activeId && session().time>0 && session().time!==2')
    outer_time=p.evaluate('session().time')
    # Saving an unchanged sequence also stores the current view. Reload from the
    # session to verify the paused editor restores its scroll and selection.
    loc('.timeline-update').click()
    p.wait_for_function('session().project.timelineLibrary.views?.some(v=>v.id===session().project.timelineLibrary.activeId && v.view.time>0)')
    p.reload()
    p.add_style_tag(path=js.with_suffix('.css'))
    p.add_script_tag(path=js)
    bar.get_by_text('Outer',exact=True).wait_for()
    check_view(outer_time,outer_left)
    enter('Inner')
    assert loc('.timeline-back').get_attribute('title')=='Outer'
    p.get_by_role('switch',name='水平翻转').click()
    loc('.timeline-back').click()
    p.get_by_role('button',name='取消',exact=True).last.click()
    bar.get_by_text('Inner',exact=True).wait_for()
    loc('.timeline-update').click()
    p.get_by_role('button',name='应用',exact=True).click()
    loc('.timeline-back').click()
    bar.get_by_text('Outer',exact=True).wait_for()
    check_view(outer_time,outer_left)
    enter('Inner')
    assert p.get_by_role('switch',name='水平翻转').is_checked()
    loc('.timeline-main').click()
    bar.wait_for(state='detached')
    check_view(2,main_left)
    loc('.material-library-folder[title="时间轨道"]').dblclick()
    loc('.material-library-card').filter(has_text='Inner').dblclick()
    bar.get_by_text('Inner',exact=True).wait_for()
    assert not loc('.timeline-back').count()
    loc('.material-library-card').filter(has_text='Outer').dblclick()
    bar.get_by_text('Outer',exact=True).wait_for()
    assert loc('.timeline-back').get_attribute('title')=='Inner'
    check_view(outer_time,outer_left)
    import os
    if os.environ.get('DOGSC_NAV_SNAPSHOT'):
        p.screenshot(path=os.environ['DOGSC_NAV_SNAPSHOT'])
    assert not errors,errors
    print('PASS nested return, save, cancel, direct main, library entry, restored time and scroll')
    b.close()
