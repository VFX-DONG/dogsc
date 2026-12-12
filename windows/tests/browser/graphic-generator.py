"""Exercise the real library UI with a deterministic local IPC double. Rust tests cover WinHTTP."""
from pathlib import Path
import json
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = """
import React from 'react';
import {createRoot} from 'react-dom/client';
import Library from './src/EffectsLibrary';
import {newProject} from './src/model';
import {publicStylePrompt} from './src/graphicStyle';
const project=newProject("PRIVATE PROJECT","private-source.mp4",10,1920,1080);
const prompt=publicStylePrompt();
const preset=JSON.parse(prompt.slice(prompt.indexOf('{\\n  "version"')));
window.project=project;window.calls=[];window.mode="ok";
window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
  calls.push({cmd,args});
  if(cmd==="cancel_graphic_ai")return;
  if(cmd!=="generate_graphic_ai")throw Error(cmd);
  if(mode==="slow")await new Promise(resolve=>window.finish=resolve);
  if(mode==="error")throw "auth";
  if(mode==="echo")return JSON.stringify({...preset,text:"fake-key"}).replace("fake-key","fake"+String.fromCharCode(92)+"u002dkey");
  if(mode==="invalid")return JSON.stringify({...preset,script:"bad"});
  return JSON.stringify({...preset,name:"Created "+mode});
}};
createRoot(document.getElementById("root")).render(<Library project={project} getTime={()=>1}
  edit={fn=>fn(project)} onSelect={()=>{}} onPreview={p=>window.trial=p}/>);
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "library.js"
    subprocess.run(["node", root/"node_modules/esbuild/bin/esbuild", "--bundle", "--loader=tsx",
                    "--jsx=automatic", "--define:import.meta.env={}", "--outfile="+str(js)],
                   input=fixture.encode(), cwd=root, check=True)
    browser = pw.chromium.launch(channel="chrome", headless=True)
    p = browser.new_page(locale="zh-CN")
    p.set_default_timeout(4000)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.route("**/*", lambda r: r.fulfill(body='<meta charset="utf-8"><div id="root" style="width:310px"></div>',content_type="text/html") if r.request.url.endswith("/") else r.abort())
    p.goto("http://localhost/")
    p.add_style_tag(path=js.with_suffix(".css"))
    p.add_script_tag(path=js)
    loc=p.locator
    def button(name): return p.get_by_role("button",name=name,exact=True)
    button("图文特效库").click()
    loc(".fx-library details summary").first.click()
    loc(".fx-generator summary").click()
    inputs=loc(".fx-generator input")
    inputs.nth(0).fill("http://example.org/chat/completions")
    inputs.nth(1).fill("local-test")
    loc(".fx-generator textarea").first.fill("深色代码上的章节卡")
    review=button("核对发送内容")
    assert review.is_disabled()
    inputs.nth(0).fill("http://127.0.0.1:8888/v1/chat/completions")
    inputs.nth(2).fill("fake-key")
    review.click()
    payload=loc(".fx-generator textarea[readonly]").input_value()
    assert all(v not in payload for v in ("PRIVATE PROJECT","private-source","fake-key"))
    assert p.evaluate("calls.length")==0
    send=button("同意并发送这一次")
    send.click()
    draft=loc('textarea[aria-label="样式 JSON"]')
    loc(".fx-candidate").wait_for()
    original=draft.input_value()
    assert json.loads(original)["name"]=="Created ok"
    assert p.evaluate("calls[0].args.request.consent && !JSON.stringify(localStorage).includes('fake-key')")
    for mode in ["error","invalid","echo","slow"]:
        p.evaluate("m=>window.mode=m",mode)
        review.click()
        send.click()
        if mode=="slow":
            button("取消").click()
            p.evaluate("finish()")
            assert p.evaluate("calls.at(-1).cmd")== "cancel_graphic_ai"
        review.wait_for()
        assert draft.input_value()==original
    inputs.last.check()
    p.evaluate("window.mode='revised'")
    review.click()
    assert "Created ok" in loc(".fx-generator textarea[readonly]").input_value()
    send.click()
    loc(".fx-candidate textarea").fill("编辑后的中英文字\nSave")
    button("按住试装，松开恢复").hover()
    p.mouse.down()
    assert p.evaluate("trial.overlays.length===1 && !project.overlays?.length")
    p.mouse.up()
    assert p.evaluate("trial===null")
    button("导入").click()
    loc(".fx-thumb").first.click()
    assert p.evaluate("project.overlays.length===1 && project.overlays[0].text.endsWith('Save')")
    button("撤销入库").click()
    assert p.evaluate("!JSON.parse(localStorage.getItem('dogsc.graphics.v1')).mine.length && project.overlays[0].graphic.component.revision===1")
    assert not errors,errors
    print("PASS consent, privacy, failure/cancellation, revision, preview, import undo, instance isolation")
    browser.close()
