# Exercise the recorder menu without changing desktop topology or starting capture.
import subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = '''
import React from "react";
import {createRoot} from "react-dom/client";
import "./src/styles/index";
import RecorderPanel from "./src/RecorderPanel";
const root=createRoot(document.getElementById("root"));
const d=(n,x,y,width=1920,height=1080)=>({id:"display:"+(n-1),name:"Display "+n+(n===1?" (Primary)":""),kind:"display",x,y,width,height});
let config={sourceKind:"display",sourceId:"display:0",fps:60};
let sources=[d(1,0,0),d(2,-1920,0)];
window.render=(mode,recording=false)=>{
 if(mode==="vertical") sources=[d(1,0,0),d(2,0,-1920,1080,1920)];
 if(mode==="mirror") sources=[1,2,3,4,5].map(n=>d(n,0,0));
 root.render(<RecorderPanel sources={[...sources,{kind:"window",name:"Editor",id:"w"}]}
 config={config} devices={[]} recording={recording} elapsed={0}
 onConfigChange={next=>{window.config=config=next;render()}}
 onRegionSelect={id=>window.region=id}/>);
};
render();
'''
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / 'fixture.js'
    subprocess.run(['node',root/'node_modules/esbuild/bin/esbuild','--bundle','--loader=tsx','--jsx=automatic',
                    '--define:import.meta.env={}','--external:/fonts/*','--external:/images/*','--external:/assets/*',
                    '--loader:.svg=dataurl','--loader:.png=dataurl','--outfile='+str(js)],cwd=root,input=fixture.encode(),check=True)
    browser = pw.chromium.launch(channel='chrome')
    for theme in ['dark','light']:
        p = browser.new_page(viewport=dict(width=640,height=500))
        p.set_default_timeout(3000)
        p.route('**/*',lambda r:r.fulfill(body=f'<html data-theme="{theme}"><body><div id="root"></div></body></html>',content_type='text/html'))
        p.goto('http://localhost/')
        p.add_style_tag(path=js.with_suffix('.css'))
        p.add_script_tag(path=js)
        p.locator('.recorder-bar [aria-expanded]').click()
        def menu(name):
            p.locator('[data-menu-page='+name+']').click()
        menu('display')
        tiles=p.locator('.display-tile')
        a,b=tiles.first,tiles.last
        assert b.bounding_box()['x'] < a.bounding_box()['x']
        assert a.get_attribute('aria-checked')=='true'
        b.press('Enter')
        p.wait_for_function("window.config?.sourceId==='display:1'")
        extra=p.locator('.recorder-screen-group button')
        extra.first.click()
        p.wait_for_function("window.config.screens?.[0]==='display:0'")
        menu('region')
        a.click()
        assert p.evaluate('window.region')=='display:0'
        menu('window')
        p.get_by_text('Editor',exact=True).click()
        p.wait_for_function("window.config.sourceKind==='window' && !window.config.screens")
        menu('display')
        a.click()
        p.evaluate("render('vertical')")
        p.wait_for_function("document.querySelectorAll('.display-tile')[1].getBoundingClientRect().top < document.querySelector('.display-tile').getBoundingClientRect().top")
        assert b.bounding_box()['height']>b.bounding_box()['width']
        p.evaluate("render('mirror')")
        p.locator('.display-grid').wait_for()
        for i in range(3): extra.nth(i).click()
        assert extra.last.is_disabled()
        p.evaluate('render(null,true)')
        p.wait_for_function("document.querySelector('.display-tile').disabled")
        assert extra.first.is_disabled()
        print('PASS',theme)
        p.close()
    browser.close()
