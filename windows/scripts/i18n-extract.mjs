// Collects every Chinese UI string the app can show, for the English dictionary.
// - Frontend: parsed with the TypeScript compiler, so quotes inside templates and
//   JSX never confuse the scan. String literals and JSX text are exact keys;
//   templates with substitutions become patterns ({a}, {b}, ...) that must match
//   a templated dictionary entry at runtime.
// - Shared cursor names.
// - Native messages: Chinese literals in Rust sources, with format placeholders
//   rewritten to named {a}, {b}, ... so they can match at runtime.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const CJK = /[一-鿿]/;
const walk = (dir, pattern) => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return name === "target" || name === "tests" ? [] : walk(path, pattern);
  return pattern.test(name) ? [path] : [];
});
const add = (map, key, file) => (map.get(key) || map.set(key, new Set()).get(key)).add(file.replace(/\\/g, "/"));
const placeholder = index => `{${"abcdefghijklmnop"[index] || `p${index}`}}`;

/** Exact keys: string literals, expression-free templates and JSX text. */
export function frontendStrings(root = ".") {
  return scanFrontend(root).exact;
}
/** Templates with substitutions, as patterns such as "已复制 {a} 个效果片段". */
export function frontendTemplates(root = ".") {
  return scanFrontend(root).templates;
}

function scanFrontend(root) {
  const exact = new Map(), templates = new Map();
  for (const file of walk(join(root, "src"), /\.(ts|tsx)$/)) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = node => {
      if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && CJK.test(node.text)) {
        // Import paths and object keys are not UI text.
        if (!ts.isImportDeclaration(node.parent) && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) add(exact, node.text, file);
      } else if (ts.isJsxText(node)) {
        const text = node.text.replace(/\s+/g, " ").trim();
        if (CJK.test(text)) add(exact, text, file);
      } else if (ts.isTemplateExpression(node)) {
        const parts = [node.head.text, ...node.templateSpans.map(span => span.literal.text)];
        if (parts.some(part => CJK.test(part))) add(templates, parts.map((part, index) => index ? placeholder(index - 1) + part : part).join(""), file);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const cursor = JSON.parse(readFileSync(join(root, "shared", "cursor-styles.json"), "utf8"));
  for (const style of cursor.styles) add(exact, style.name, "shared/cursor-styles.json");
  return { exact, templates };
}

/** Window titles are matched by native code and must stay untranslated. */
const NATIVE_IDENTIFIERS = new Set(["DogSC · 录制", "DogSC · 选择录制区域", "DogSC · 备忘录", "DogSC · 录制范围"]);

export function nativeStrings(root = ".") {
  const found = new Map();
  const files = [
    ...walk(join(root, "src-tauri", "src"), /\.rs$/),
    ...walk(join(root, "crates", "dogsc-media", "src"), /\.rs$/),
    ...walk(join(root, "crates", "dogsc-core", "src"), /\.rs$/),
  ].filter(file => !/tests\.rs$|legacy\.rs$/.test(file));
  for (const file of files) {
    let text = readFileSync(file, "utf8");
    const testModule = text.search(/#\[cfg\(test\)\]/);
    if (testModule >= 0) text = text.slice(0, testModule);
    text = text.replace(/^\s*\/\/.*$/gm, "");
    for (const match of text.matchAll(/(?<![\w'])"((?:[^"\\]|\\.)*)"/g)) {
      const raw = match[1];
      if (!CJK.test(raw) || NATIVE_IDENTIFIERS.has(raw)) continue;
      let index = 0;
      const template = raw
        .replace(/\\"/g, "\"").replace(/\\n/g, "\n")
        .replace(/\{\{/g, "\u0001").replace(/\}\}/g, "\u0002")
        .replace(/\{[^{}]*\}/g, () => placeholder(index++))
        .replace(/\u0001/g, "{").replace(/\u0002/g, "}");
      add(found, template, file);
    }
  }
  return found;
}

if (process.argv[1] && process.argv[1].endsWith("i18n-extract.mjs")) {
  const { exact, templates } = scanFrontend(".");
  const native = nativeStrings();
  const json = map => Object.fromEntries([...map].map(([k, v]) => [k, [...v]]));
  console.log(JSON.stringify({ frontend: json(exact), templates: json(templates), native: json(native) }, null, 1));
}
