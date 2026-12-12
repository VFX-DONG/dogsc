"""Run with Python Playwright and Chrome after installing Windows frontend dependencies."""
import base64
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "fixture.js"
    subprocess.run(["node", root / "node_modules/esbuild/bin/esbuild", "tests/browser/graphic-parity.tsx",
                    "--bundle", "--jsx=automatic", "--define:import.meta.env={}", "--outfile=" + str(js)],
                   cwd=root, check=True)
    browser = pw.chromium.launch(channel="chrome", headless=True)
    for width in (1920, 608):
        page = browser.new_page()
        page.route("**/*", lambda r: r.fulfill(body='<div id="root"></div>', content_type="text/html"))
        page.goto("http://localhost/")
        page.add_script_tag(path=js)
        if width == 1920:
            print(page.evaluate("checkPaused()"))
        result = page.evaluate("w=>checkGraphics(w)", width)
        print(width, result["count"], "matching preview/export RGBA frames")
        if width == 1920:
            Path("dark-guides.png").write_bytes(base64.b64decode(result["board"].split(",")[1]))
        page.close()
    browser.close()
