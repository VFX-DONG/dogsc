// Lists Chinese text in source files that is not passed through t().
// Usage: node scripts/i18n-remaining.mjs [file ...]   (defaults to every src file)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const walk = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
});
const files = process.argv.slice(2).length ? process.argv.slice(2) : walk("src");
let total = 0;
for (const file of files) {
  readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    const stripped = line.replace(/\bt\(\s*"(?:[^"\\]|\\.)*"/g, "").replace(/\/\/.*$/, "");
    if (/[一-鿿]/.test(stripped)) {
      total++;
      console.log(`${file}:${index + 1}: ${line.trim().slice(0, 170)}`);
    }
  });
}
console.log(`remaining ${total}`);
