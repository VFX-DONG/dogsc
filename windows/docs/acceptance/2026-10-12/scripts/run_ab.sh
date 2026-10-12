#!/usr/bin/env bash
# Run the editor performance scenarios against one DogSC build and one test project.
# Usage: run_ab.sh <exe> <project-card-name> <pristine-key A|B> <project-dir> <out.json>
set -u
EXE="$1"; NAME="$2"; KEY="$3"; PROJ="$4"; OUT="$5"
S=/d/PRJ/ShenFanLaoGou/work/scripts
P=/d/PRJ/ShenFanLaoGou/work/accept/pristine/$KEY
cd "$S"
powershell.exe -NoProfile -Command "Stop-Process -Name dogsc-windows -Force -ErrorAction SilentlyContinue" ; sleep 2
NEUTRAL='D:/PRJ/ShenFanLaoGou/work/accept/DogSC-DogSC验收-e537a163'
OTHER='D:/PRJ/ShenFanLaoGou/work/accept/A/DogSC-real-copy'
[ "$KEY" = A ] && OTHER='D:/PRJ/ShenFanLaoGou/work/accept/B/DogSC-验收-长录制-de87156c'
# openVia(activeDir, cardName): make activeDir the backend's current project, then open cardName from the hub (loads from disk).
openVia() {
node cdp.mjs eval "(async () => { await window.__TAURI_INTERNALS__.invoke('open_workspace_project', {directory: '$1'}); if (!document.querySelector('.project-card')) document.querySelector('[aria-label=项目管理]')?.click(); await new Promise(r => setTimeout(r, 1200)); const card = [...document.querySelectorAll('.project-card')].find(e => e.innerText.includes('$2')); if (!card) return 'no card $2'; card.click(); await new Promise(r => setTimeout(r, 300)); card.dispatchEvent(new MouseEvent('dblclick', {bubbles: true})); await new Promise(r => setTimeout(r, 5000)); return document.querySelector('.topbar')?.innerText.replace(/\n/g, ' | ').slice(0, 60); })()"
}
(cd "$(dirname "$EXE")" && WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 "./$(basename "$EXE")" > /dev/null 2>&1 &)
sleep 9
openVia "$OTHER" "DogSC验收" > /tmp/ab_open.txt
sleep 2
cp "$P/project.json" "$PROJ/main.dogscproject/project.json"
cp "$P/ws.json" "$PROJ/.dogsc-workspace.json"
openVia "$NEUTRAL" "$NAME" >> /tmp/ab_open.txt
node cdp.mjs eval "$(cat react-state.js)" > /dev/null
INFO=$(node cdp.mjs eval "(() => { const p = window.__dogsc.project; return {project: p.name, sources: p.sources.length, segments: p.segments.length, pointerEvents: p.sources.reduce((n, s) => n + (s.pointerEvents?.length || 0), 0), version: document.querySelector('[aria-label=状态栏]')?.innerText.split('\n').pop()}; })()")
sleep 3
node cdp.mjs eval "$(cat perf-harness.js)" > /dev/null
# 1. playback
node cdp.mjs eval "(() => { document.activeElement?.blur(); return window.__perf.start(); })()" > /dev/null
node cdp.mjs keys Space 1; sleep 6; node cdp.mjs keys Space 1
PLAY=$(node cdp.mjs eval "window.__perf.stop()")
sleep 1
# 2. scrub along the ruler
RECT=$(node cdp.mjs eval "(() => { const r = document.querySelector('.ruler').getBoundingClientRect(); return [Math.round(r.left + 40), Math.round(r.top + r.height / 2)].join(' '); })()" | tr -d '"')
set -- $RECT
node cdp.mjs eval "window.__perf.start()" > /dev/null
node cdp.mjs drag "$1" "$2" "$(( $1 + 800 ))" "$2" 60 33
SCRUB=$(node cdp.mjs eval "window.__perf.stop()")
sleep 1
# 3. hold a keyboard trim for 30 steps
node cdp.mjs eval "(() => { document.querySelector('.trim-handle.end').focus(); return window.__perf.start(); })()" > /dev/null
node cdp.mjs keys ArrowLeft 30 33; sleep 1.5
TRIM=$(node cdp.mjs eval "window.__perf.stop()")
node cdp.mjs eval "document.activeElement?.blur()" > /dev/null
sleep 1
# 4. five separate edits: input -> painted frame
EDIT=$(node cdp.mjs eval "window.__perf.editLatency(5)")
# Leave the neutral project open so the next launch does not restore a test project.
openVia "$OTHER" "DogSC验收" >> /tmp/ab_open.txt
sleep 2
printf '{"info": %s, "playback": %s, "scrub": %s, "trim": %s, "edit": %s}\n' "$INFO" "$PLAY" "$SCRUB" "$TRIM" "$EDIT" > "$OUT"
powershell.exe -NoProfile -Command "Stop-Process -Name dogsc-windows -Force -ErrorAction SilentlyContinue"
cat /tmp/ab_open.txt
echo "wrote $OUT"
