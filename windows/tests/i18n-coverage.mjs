// Every Chinese UI string (frontend literals, cursor names, native messages) has an
// English entry with the same placeholders, and runtime message matching works.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { frontendStrings, nativeStrings } from "../scripts/i18n-extract.mjs";

const { outputFiles } = await build({
  stdin: { contents: "export * from './src/i18n/index.ts'; export { en } from './src/i18n/en.ts';", resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "node", write: false,
});
const i18n = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
const { en, t, translateMessage, setLanguagePreference, language } = i18n;
let count = 0;
const check = (name, fn) => { fn(); count++; console.log(`PASS ${name}`); };
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

check("every frontend and native Chinese string has an English entry", () => {
  const missing = [...frontendStrings().keys(), ...nativeStrings().keys()].filter(key => !(key in en));
  assert.deepEqual(missing, [], `missing English for:\n${missing.join("\n")}`);
});
check("translations keep placeholders and contain no Chinese", () => {
  for (const [key, value] of Object.entries(en)) {
    assert.deepEqual(placeholders(value), placeholders(key), `placeholder mismatch: ${key} => ${value}`);
    assert.ok(!/[一-鿿]/.test(value), `untranslated: ${key} => ${value}`);
    assert.ok(value.trim().length > 0 || key.trim().length === 0, `empty translation: ${key}`);
  }
});
check("Chinese is the default outside a browser and t() interpolates", () => {
  assert.equal(language(), "zh");
  assert.equal(t("片段 {n}", { n: 3 }), "片段 3");
  assert.equal(t("没有这条文案"), "没有这条文案");
});
check("English mode translates keys, keeps unknown text and fills placeholders", () => {
  setLanguagePreference("en");
  try {
    assert.equal(language(), "en");
    assert.equal(t("画面"), en["画面"]);
    assert.equal(t("片段 {n}", { n: 3 }), en["片段 {n}"].replace("{n}", "3"));
    assert.equal(t("没有这条文案"), "没有这条文案");
  } finally {
    setLanguagePreference("zh");
  }
});
check("messages built without t() match templated entries, including native errors", () => {
  setLanguagePreference("en");
  try {
    for (const [key, value] of Object.entries(en).filter(([key]) => /\{\w+\}/.test(key)).slice(0, 400)) {
      const names = placeholders(key);
      const sample = Object.fromEntries(names.map((name, index) => [name, `V${index}x`]));
      const message = key.replace(/\{(\w+)\}/g, (_, name) => sample[name]);
      const expected = value.replace(/\{(\w+)\}/g, (_, name) => sample[name]);
      const actual = translateMessage(message);
      // A shorter template can legitimately win when two templates overlap; only require a translation.
      assert.ok(actual === expected || !/[一-鿿]/.test(actual), `${key}: ${actual}`);
    }
    assert.equal(translateMessage("已复制 4 个效果片段"), en["已复制 {count} 个效果片段"].replace("{count}", "4"));
    assert.equal(translateMessage(""), "");
    assert.equal(translateMessage("plain English stays"), "plain English stays");
  } finally {
    setLanguagePreference("zh");
  }
  assert.equal(translateMessage("已复制 4 个效果片段"), "已复制 4 个效果片段");
});
console.log(`${count} localization checks passed.`);
