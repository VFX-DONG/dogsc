"""Real editor in Chrome. No native IPC or personal project files."""
from pathlib import Path
import subprocess, tempfile
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
fixture="""
import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './src/App';
import {makeTitleCard} from './src/visualOverlays';
import {newProject} from './src/model';
import {writeSession,readSession} from './src/editorSession';
import {installFocusRelease} from './src/ui/focusRelease';
import './src/styles/index';
installFocusRelease();
localStorage.setItem('dogsc-onboarding-v1','done');
const project=newProject('Demo','fixture.mp4',60,1920,1080);
project.markers=[{id:'chapter',number:1,sourceTime:5,outputTime:5,name:'Bound'}];
project.overlays=[{...makeTitleCard(0,21),id:'first',title:'Alpha',accentColor:'#ff0000'},
 {...makeTitleCard(5,21,'card'),id:'second',title:'Beta',markerId:'chapter',isChapter:true,accentColor:'#00ff00',duration:2}];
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
    join=loc('.transition-select')
    clips=loc('[data-timeline-clip]')
    menu=loc('.clip-context-menu')
    gap=loc('.timeline-gap')
    for method in ['menu','keyboard','toolbar']:
        if method=='menu':
            join.click(button='right')
            menu.get_by_text('删除转场',exact=True).click()
        else:
            join.click()
            if method=='keyboard': key('Delete')
            else: loc('[aria-label="删除转场 Delete"]').click()
        assert join.count()==0 and clips.count()==3,method
        key('Control+z')
        join.wait_for()
    gap.click(button='right')
    menu.get_by_text('闭合空隙',exact=True).click()
    assert gap.count()==0 and clips.count()==3
    key('Control+z')
    gap.wait_for()
    print('PASS A02 transition via menu, key and toolbar, gap and undo')
    clips.first.click()
    clips.nth(1).click(modifiers=['Control'])
    assert loc('.segment.selected').count()==2
    clips.first.click(button='right')
    assert loc('.segment.selected').count()==2
    key('Escape')
    field=loc('.inspector button.insp-number-display[aria-label="缩放"]')
    assert field.inner_text()=='—'
    field.click()
    entry=loc('.inspector input[aria-label="缩放"]')
    entry.fill('140')
    key('Escape')
    assert field.inner_text()=='—'
    field.click()
    entry.fill('100')
    key('Enter')
    assert field.inner_text()=='100'
    p.wait_for_timeout(900)
    assert p.evaluate('read().segments.map(s=>[s.placement.scale,s.placement.rotation])')==[[1,0],[1,5],[1.4,10]]
    key('Control+z')
    assert field.inner_text()=='—'
    print('PASS D01 explicit value equal to first item, cancel, preserve unrelated fields and undo')
    clips.nth(2).click(button='right')
    assert loc('.segment.selected').count()==1
    key('Escape')
    clips.first.click(modifiers=['Shift'])
    assert loc('.segment.selected').count()==3
    for i in range(3):clips.nth(i).click(modifiers=['Control'])
    assert loc('.segment.selected').count()==0
    key('Delete')
    assert clips.count()==3
    print('PASS A03 context target, shift range and empty selection')
    clips.first.click()
    p.get_by_text('舞台',exact=True).first.click()
    loc('.ruler').first.click(position={'x':150,'y':20})
    assert loc('.segment.selected').count()==1
    p.get_by_text('文本',exact=True).first.click()
    key('Control+a')
    key('Delete')
    assert clips.count()==3
    print('PASS A01 seek retains selection, text shortcuts leave clips intact')
    first=loc('[data-effect-id=first]')
    second=loc('[data-effect-id=second]')
    first.click()
    second.click(modifiers=['Control'])
    loc('.ruler').click(position={'x':95,'y':19})
    color=loc('.inspector .insp-color-hex')
    assert color.get_attribute('placeholder')=='—'
    def pixels():return loc('canvas.subtitle-layer').evaluate('c=>c.toDataURL()')
    before=pixels()
    color.fill('#00AAFF')
    assert pixels()!=before
    color.press('Escape')
    assert pixels()==before
    color.fill('#FF0000')
    color.press('Enter')
    p.wait_for_function("read().overlays.every(o=>o.accentColor.toLowerCase()==='#ff0000')")
    key('Control+z')
    assert color.get_attribute('placeholder')=='—'
    loc('.inspector [aria-label="样式来源"]').click()
    p.get_by_role('option',name='1 · Alpha').click()
    p.wait_for_function("read().overlays[1].layout==='swiss'")
    assert p.evaluate("read().overlays.map(o=>[o.title,o.markerId,o.start,o.duration])")==[['Alpha',None,0,3.2],['Beta','chapter',5,2]]
    key('Control+z')
    p.wait_for_function("read().overlays[1].layout==='card'")
    loc('.inspector .pack-pill').nth(1).click()
    p.wait_for_function("read().overlays.every(o=>!!o.packId)")
    loc('.inspector .pack-pill').first.click()
    p.wait_for_function("read().overlays.every(o=>!o.packId)")
    print('PASS shared title controls, paused color, mixed cancel, reuse, independent bindings and undo')
    clips.first.click()
    loc('.video-track-label .track-lock').click()
    key('Control+a')
    assert loc('.segment.selected').count()==0
    key('Delete')
    key('Shift+Delete')
    assert clips.count()==3 and join.count()==1 and gap.count()==1
    loc('.video-track-label .track-lock').click()
    key('Control+a')
    assert loc('.segment.selected').count()==3
    print('PASS locked video excludes select-all, delete and ripple delete; unlock restores selection')
    key('End')
    for _ in range(5): key('Shift+ArrowLeft')
    key('i')
    loc('.export-button').click()
    fmt=loc('.export-format')
    fmt.select_option('gif')
    assert float(loc('[aria-label="GIF 开始时间"]').input_value())==16
    assert float(loc('[aria-label="GIF 结束时间"]').input_value())==21
    assert '00:05.00' in loc('.graphite-export-dialog dl').inner_text()
    fmt.select_option('audio')
    assert '00:05.00' in loc('.graphite-export-dialog dl').inner_text()
    p.get_by_text('全部时长',exact=True).click()
    assert '00:21.00' in loc('.graphite-export-dialog dl').inner_text()
    print('PASS GIF uses absolute in/out, audio can switch between work area and full duration')
    assert not errors,errors
    b.close()
