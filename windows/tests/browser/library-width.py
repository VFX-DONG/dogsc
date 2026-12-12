"""Exercise the real editor with a non-default saved sidebar width."""
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
key = "dogsc.material-library.width.v1"
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "editor.js"
    subprocess.run(["node", root / "node_modules/esbuild/bin/esbuild",
                    "tests/browser/tracks-fixture.tsx", "--bundle", "--jsx=automatic",
                    "--define:import.meta.env={}", "--external:/fonts/*", "--external:/images/*",
                    "--external:/assets/*", "--loader:.svg=dataurl", "--loader:.png=dataurl",
                    "--outfile=" + str(js)], cwd=root, check=True)
    browser = pw.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width": 1550, "height": 960})
    page.set_default_timeout(5000)
    page.route("**/*", lambda r: r.fulfill(body='<div id="root"></div>', content_type="text/html"))
    page.goto("http://localhost/")
    page.evaluate("key=>localStorage.setItem(key,'480')", key)

    def open_editor(expected):
        page.reload()
        page.add_style_tag(path=js.with_suffix(".css"))
        page.evaluate("""()=>{
          window.widths=[];
          new MutationObserver(()=>{
            const el=document.querySelector('.material-sidebar');
            if(el && widths.length<20 && widths.at(-1)!==el.style.width) widths.push(el.style.width);
          }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style']});
        }""")
        page.add_script_tag(path=js)
        page.locator(".material-sidebar").wait_for()
        page.wait_for_timeout(400)
        widths = page.evaluate("widths")
        print("Startup widths", widths, flush=True)
        assert widths == [f"{expected}px"]

    open_editor(480)
    handle = page.locator("#library-media .material-library-resizer")
    box = handle.bounding_box()
    x, y = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x-40,y,steps=5)
    page.mouse.up()
    open_editor(440)
    page.locator("#tab-effects").click()
    for _ in range(3):
        page.locator("#library-effects [role=separator]").press("ArrowRight")
    page.locator("#tab-media").click()
    assert page.locator(".material-sidebar").bounding_box()["width"] == 500
    open_editor(500)
    for viewport, expected in [(1200,300),(1550,500)]:
        page.set_viewport_size({"width": viewport,"height":960})
        page.wait_for_timeout(200)
        assert page.locator(".material-sidebar").bounding_box()["width"] == expected
        assert page.evaluate("key=>localStorage.getItem(key)",key) == "500"
    page.evaluate("key=>localStorage.removeItem(key)",key)
    open_editor(320)
    browser.close()
