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
const project=newProject('Demo','fixture.mp4',60,1920,1080);
const original=project.segments[0];
project.segments=['a','b','c'].map((id,i)=>({...original,id,start:[0,6,15][i],sourceStart:6*i,sourceDuration:6,
 placement:{mode:'fit',scale:1+i*.2,positionX:.5,positionY:.5,rotation:i*5}}));
project.segments[0].transition={nextId:'b',duration:1,kind:'dissolve',direction:'left',easing:'linear'};
writeSession({project,projectPath:null,time:2,savedAt:Date.now()});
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
    clip.click()
    flip=p.get_by_role('switch',name='水平翻转')
    flip.click()
    p.wait_for_function('read().segments[0].mediaStyle?.flipX===true')
    clip.click(button='right')
    p.get_by_text('复制到叠加轨',exact=True).click()
    p.get_by_text('确认媒体调整',exact=True).wait_for()
    key('Escape')
    assert not p.evaluate('read().stickers?.length')
    clip.click(button='right')
    p.get_by_text('复制到叠加轨',exact=True).click()
    p.get_by_role('button',name='应用',exact=True).click()
    p.wait_for_function('read().stickers?.length===1')
    assert p.evaluate('read().stickers[0].mediaMuted && read().stickers[0].flipX')
    assert flip.is_checked()
    lane=loc('[data-track-kind="stickers"]:visible').last
    lane.scroll_into_view_if_needed()
    a,bounds=clip.bounding_box(),lane.bounding_box()
    x=a['x']+min(65,a['width']/2)
    p.keyboard.down('Alt')
    p.mouse.move(x,a['y']+a['height']/2)
    p.mouse.down()
    p.mouse.move(x+4,bounds['y']+bounds['height']/2,steps=10)
    p.mouse.up()
    p.keyboard.up('Alt')
    p.get_by_text('副本默认静音。',exact=False).wait_for()
    p.get_by_role('button',name='应用',exact=True).click()
    p.wait_for_function('read().stickers?.length===2 && read().segments.length===3')
    key('Control+z')
    p.wait_for_function('read().stickers?.length===1')
    key('Control+z')
    p.wait_for_function('!read().stickers?.length')
    assert p.evaluate('read().segments[0].mediaStyle.flipX')
    assert not errors,errors
    print('PASS paused main edit, cancel, copy, muted overlay, shared style inspector and undo')
    b.close()
