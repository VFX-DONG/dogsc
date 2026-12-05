// Run from windows/: node tests/export-target.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({ stdin: { contents: "export * from './src/exportTarget'; export * from './src/exportModes';", resolveDir: process.cwd(), loader: "ts" }, bundle: true, platform: "node", format: "esm", write: false });
const m = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
const store = () => { const map = new Map(); return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) }; };
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`PASS ${name}`); };

test("batch defaults to the library name and keeps naming and encoding independent",()=>{
  const previous=globalThis.localStorage;
  globalThis.localStorage=store();
  try {
    const current=m.loadMode("current");
    m.saveMode("current",{...current,videoFormat:"mov",suffix:{date:true}});
    const batch=m.loadMode("batch");
    const facts={width:1280,height:720,fps:30,qualityLabel:"画面均衡",audioOnly:false,date:new Date(2026,11,4,15,30)};
    assert.equal(m.batchFileName("项目","轨道",batch,facts),"轨道");
    m.saveMode("batch",{...batch,projectPrefix:true,exportScale:.5,suffix:{resolution:true,fps:true,quality:true,date:true}});
    const saved=m.loadMode("batch");
    assert.equal(m.batchFileName("项目","轨道",saved,facts),"项目_轨道_1280x720_30fps_画面均衡_20261204-1530");
    assert.equal(m.batchFileName("项目","改名后",saved,{...facts,audioOnly:true}),"项目_改名后_20261204-1530");
    assert.equal(saved.exportScale,.5);
    assert.equal(m.loadMode("current").exportScale,1);
    assert.equal(m.loadMode("current").videoFormat,"mov");
    assert.deepEqual(m.loadMode("current").suffix,{date:true});
  } finally {globalThis.localStorage=previous;}
});

test("a typed name and folder are remembered per project", () => {
  const s = store();
  assert.deepEqual(m.loadExportMemory("p1", s), {});
  m.saveExportMemory("p1", "演示", { name: "演示-终版", folder: "D:\\成片" }, s);
  assert.deepEqual(m.loadExportMemory("p1", s), { name: "演示-终版", folder: "D:\\成片" });
  assert.deepEqual(m.loadExportMemory("p2", s), {}, "other projects are unaffected");
});

test("defaults are not stored, so a renamed project suggests its new name", () => {
  const s = store();
  m.saveExportMemory("p1", "演示", { name: "演示-终版" }, s);
  m.saveExportMemory("p1", "演示", { name: " 演示 ", folder: "" }, s);
  assert.equal(s.map.size, 0);
  s.setItem("dogsc.export.p1", "{broken");
  assert.deepEqual(m.loadExportMemory("p1", s), {});
});

test("the default folder is 渲染输出 in the project folder", () => {
  assert.equal(m.projectFolder("D:\\视频\\DogSC-临时录制-1", "D:\\x\\Main.dogscproject"), "D:\\视频\\DogSC-临时录制-1");
  assert.equal(m.projectFolder("", "D:\\项目\\演示.dogscproject\\"), "D:\\项目");
  assert.equal(m.exportFolderLabel(undefined, "D:\\项目\\"), "D:\\项目\\渲染输出");
  assert.equal(m.exportFolderLabel("E:\\成片", "D:\\项目"), "E:\\成片");
  assert.equal(m.fileNameOf("D:\\项目\\渲染输出\\演示_v02.mp4"), "演示_v02.mp4");
  assert.equal(m.parentFolder("D:\\项目\\渲染输出\\演示_v02.mp4"), "D:\\项目\\渲染输出");
});
console.log(`${passed} export target checks passed.`);
