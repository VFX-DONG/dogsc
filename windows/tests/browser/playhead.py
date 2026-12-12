"""Chrome integration. Synthetic editor and an isolated display-clock probe."""
from pathlib import Path
import io, subprocess, tempfile
from PIL import Image
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = """
import './tests/browser/tracks-fixture';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {createPlaybackClock} from './src/playbackClock';
import {PlaybackHead} from './src/PlaybackPosition';
window.probe=async()=>{
  const rail=document.createElement('div');
  rail.style.cssText='position:fixed;left:0;top:0;width:100%;height:50px';
  document.body.append(rail);
  const root=createRoot(rail),clock=createPlaybackClock(),pps=64;
  root.render(<PlaybackHead className="playhead" clock={clock} pps={pps} duration={12}/>);
  await new Promise(requestAnimationFrame);
  const session=clock.start(0,12),start=performance.now();
  const frames=[];
  for(let i=0;i<90;i++){
    const stamp=await new Promise(requestAnimationFrame);
    const t=(stamp-start)/1000;
    if(i%3===0)clock.update({session,time:t,playing:true,anchor:{ms:performance.timeOrigin+stamp,time:t,rate:1}});
    const cap=rail.querySelector('.playhead > span').getBoundingClientRect();
    const stem=rail.querySelector('.playhead-stem').getBoundingClientRect();
    frames.push([t,clock.getSnapshot(),cap.x+cap.width/2,stem.x+stem.width/2]);
  }
  clock.stop();root.unmount();rail.remove();
  return frames;
};
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "editor.js"
    subprocess.run(["node", root / "node_modules/esbuild/bin/esbuild", "--bundle", "--loader=tsx",
                    "--jsx=automatic", "--define:import.meta.env={}", "--external:/fonts/*",
                    "--external:/images/*", "--external:/assets/*", "--loader:.svg=dataurl",
                    "--loader:.png=dataurl", "--outfile="+str(js)], cwd=root, input=fixture.encode(), check=True)
    browser = pw.chromium.launch(channel="chrome", headless=True)
    for dpi in [1, 1.5]:
        p = browser.new_page(viewport={"width":1550,"height":960}, device_scale_factor=dpi, locale="zh-CN")
        p.set_default_timeout(5000)
        errors = []
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.route("**/*", lambda r: r.fulfill(body='<html data-theme="dark"><meta charset="utf-8"><body><div id="root"></div></body></html>',content_type="text/html") if r.request.url.endswith("/") else r.abort())
        p.goto("http://localhost/#tracks")
        p.evaluate("localStorage.setItem('dogsc-hover-preview','true')")
        p.add_style_tag(path=js.with_suffix(".css"))
        p.add_script_tag(path=js)
        loc = p.locator
        cap, ruler = loc('.playhead > span'), loc('.ruler')
        cap.wait_for()
        box = ruler.bounding_box()
        top = box['y']
        x = box['x']+350
        p.mouse.move(x,top+15)
        badge = loc('.timeline-hover-guide > span')
        badge.wait_for()
        scroll = loc('.timeline-scroll')
        scroll.evaluate('e=>e.scrollTop=130')
        p.wait_for_timeout(120)
        assert scroll.evaluate('e=>e.scrollTop')>0
        assert abs(badge.bounding_box()['y']-top-4)<1
        c = cap.bounding_box()
        assert abs(c['y']-top-5)<1
        p.mouse.move(c['x']+c['width']/2,c['y']+5)
        badge.wait_for(state='detached')
        p.mouse.down()
        p.mouse.move(x,top+15,steps=8)
        assert loc('.playhead.dragging').count()==1
        assert not badge.count()
        p.mouse.up()
        # Programmatic focus during scrub can match :focus-visible in WebView.
        # In either modality the full-height hit area must stay unoutlined.
        assert loc('.playhead').evaluate('''e => getComputedStyle(e).outlineStyle === 'none' &&
            getComputedStyle(e.firstElementChild).outlineStyle ===
                (e.matches(':focus-visible') ? 'solid' : 'none') ''')
        assert abs(float(loc('.playhead').get_attribute('aria-valuenow'))*64-350)<1
        p.mouse.move(x+100,top+18)
        badge.wait_for()
        p.mouse.move(5,5)
        badge.wait_for(state='detached')
        # Compare the same strip of the pinned video row before and after a
        # seek. The previous blue line must disappear and the new one appear.
        def blue_line(image, center):
            def blue(px):
                r,g,b = px[:3]
                return b>145 and b-r>18 and g>r
            return any(all(blue(image.getpixel((col,int((top+j)*dpi)))) for j in range(44,56))
                       for col in range(round(center*dpi)-3,round(center*dpi)+4))
        shot = Image.open(io.BytesIO(p.screenshot()))
        assert blue_line(shot,x)
        loc('.playhead').press('ArrowRight')
        assert loc('.playhead').evaluate('''e => e.matches(':focus-visible') &&
            getComputedStyle(e).outlineStyle === 'none' &&
            getComputedStyle(e.firstElementChild).outlineStyle === 'solid' ''')
        assert float(loc('.playhead').get_attribute('aria-valuenow'))>350/64
        p.evaluate("document.documentElement.dataset.theme='light'")
        assert loc('.playhead').evaluate('''e => getComputedStyle(e).outlineStyle === 'none' &&
            getComputedStyle(e.firstElementChild).outlineStyle === 'solid' ''')
        p.evaluate("document.documentElement.dataset.theme='dark'")
        p.mouse.click(x+110,top+15)
        p.mouse.move(5,5)
        shot = Image.open(io.BytesIO(p.screenshot()))
        assert blue_line(shot,x+110) and not blue_line(shot,x)
        loc('.playhead').press('Home')
        assert p.evaluate("""()=>{const grip=document.querySelector('.trim-handle.start');
          const r=grip.getBoundingClientRect();
          return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('.trim-handle');
        }""")
        print('PASS sticky cap, hover label, scrub and leave',dpi,flush=True)
        frames = p.evaluate('probe()')[2:]
        assert all(abs(cap-stem)<.01 for _,_,cap,stem in frames)
        assert all(abs(cap-t*64)<.1 for _,t,cap,_ in frames)
        assert all(a[1]<=b[1] for a,b in zip(frames,frames[1:]))
        assert len(set(f[2] for f in frames))>70
        assert not errors,errors
        print('PASS fractional cap and line positions',dpi,len(frames),'frames',flush=True)
        p.close()
    browser.close()
