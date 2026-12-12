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
import {makeRedaction,makeCameraMotion,makeScreenMotion} from './src/effectFactory';
import {defaults} from './src/model';
import {screenGeometry} from './src/scene';
import {cameraGeometry} from './src/camera';
import {ZoomTrack} from './src/autoZoom';
project.camera={...defaults.camera,enabled:true,sourcePath:'camera.mp4'};
project.zooms=[{id:'z',start:1,duration:4,scale:1.6,x:.42,y:.57,transition:.2,exitDuration:.2,origin:'automatic'}];
project.redactions=[{...makeRedaction(1,60),duration:4,x:.28,y:.25,width:.21,height:.24,shape:'ellipse',target:'pointer'}];
project.screenMotions=[makeScreenMotion(1,60)];
project.cameraMotions=[makeCameraMotion(1,60,project.camera)];
window.geometry=(time)=>{
 const p=window.read();
 return [screenGeometry(p,time,1920,1080,new ZoomTrack(p)).quad,cameraGeometry(p,time,1920,1080,1,16/9)];
};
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
    def select(kind):
        loc('[data-effect-kind="'+kind+'"]').click()
    def snapshot():
        return p.evaluate('Object.fromEntries(["zooms","redactions","screenMotions","cameraMotions"].map(k=>[k,read()[k]]))')
    def changed(before):
        p.wait_for_function('before=>Object.keys(before).some(k=>JSON.stringify(read()[k])!==JSON.stringify(before[k]))',arg=before)
        return snapshot()
    def undo(before):
        key('Control+z')
        p.wait_for_function('before=>Object.keys(before).every(k=>JSON.stringify(read()[k])===JSON.stringify(before[k]))',arg=before)
    def preset(group,label):
        loc('[aria-label="'+group+'"]').get_by_text(label,exact=True).click()
    select("redactions")
    original=snapshot()
    for style,label in zip(["spotlight","magnifier","mosaic","solid","blur"],["聚光灯","局部放大镜","隐私马赛克","纯色遮挡","景深虚化"]):
        before=snapshot()
        preset("遮罩与强调预设",label)
        after=changed(before)
        before["redactions"][0]["style"]=style
        assert after==before,(style,after,before)
    undo({**original,"redactions":[{**original["redactions"][0],"style":"solid"}]})
    print("PASS five area presets retain geometry, pointer target, time and undo")
    select("zooms")
    before=snapshot()
    loc('button.insp-number-display[aria-label="目标放大倍数数值"]').click()
    loc('input[aria-label="目标放大倍数数值"]').fill("2")
    key("Enter")
    after=changed(before)
    assert after["zooms"][0]["scale"]==2,after
    undo(before)
    print("PASS local focus adjustment and undo")
    for kind,group,label,field,value in [
        ("screenMotions","3D 运镜预设","左侧展示","rotationY",20),
        ("cameraMotions","摄像头镜头预设","讲师全屏","size",1),
    ]:
        select(kind)
        before=snapshot()
        preset(group,label)
        after=changed(before)
        assert after[kind][0][field]==value
        for f in ["id","start","duration","transition","returnDuration"]:
            assert before[kind][0][f]==after[kind][0][f]
        assert all(before[k]==after[k] for k in before if k!=kind)
        undo(before)
        select(kind)
        preset(group,label)
        assert changed(before)==after
    start,active,end=p.evaluate("[0,2,8].map(geometry)")
    assert all(a!=b for a,b in zip(start,active))
    assert start==end,(start,end)
    assert not errors,errors
    print("PASS simultaneous focus, 3D and camera, preset switches, time, undo and restored geometry")
    b.close()
