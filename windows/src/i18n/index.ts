/**
 * Lightweight runtime localization.
 *
 * Chinese source text is the lookup key, so untranslated strings fall back to
 * the original wording and existing behaviour stays unchanged in Chinese. The
 * module has no React dependency: components call `t()` during render, and the
 * editor root re-renders the whole tree when the language changes.
 */
import { en, enPatterns } from "./en";

export type Language = "zh" | "en";
export type LanguagePreference = "system" | Language;
type Vars = Record<string, string | number>;

const storageKey = "dogsc-language";
const listeners = new Set<() => void>();
let preference: LanguagePreference = readStoredPreference();
let current: Language = resolveLanguage(preference);

function readStoredPreference(): LanguagePreference {
  try {
    const value = globalThis.localStorage?.getItem(storageKey);
    return value === "zh" || value === "en" || value === "system" ? value : "system";
  } catch {
    return "system";
  }
}

export function systemLanguage(): Language {
  // Outside a browser (Node tests, tooling) the Chinese source text is the reference.
  if (typeof window === "undefined") return "zh";
  const languages = (globalThis.navigator?.languages?.length ? globalThis.navigator.languages : [globalThis.navigator?.language || "zh-CN"]) as readonly string[];
  return languages.some(value => /^zh\b/i.test(value)) || !languages.length ? "zh" : "en";
}

export function resolveLanguage(value: LanguagePreference): Language {
  return value === "system" ? systemLanguage() : value;
}

function interpolate(text: string, vars?: Vars) {
  return vars ? text.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match)) : text;
}

/** Translate Chinese source text; `{name}` placeholders are filled from `vars`. */
export function t(text: string, vars?: Vars): string {
  return interpolate(current === "en" ? en[text] ?? text : text, vars);
}

// Templated dictionary entries double as patterns, so a message built elsewhere
// with the same wording (native errors, toasts from isolated handlers) still
// translates. Longer templates are tried first so specific wording wins.
const templateEntries: [string, string][] = [
  ...enPatterns,
  ...Object.entries(en).filter(([source]) => /\{\w+\}/.test(source)),
].sort((a, b) => literalLength(b[0]) - literalLength(a[0]) || b[0].length - a[0].length);
function literalLength(template: string) {
  return template.replace(/\{\w+\}/g, "").length;
}
const compiledPatterns = templateEntries.map(([source, target]) => {
  const names: string[] = [];
  const escaped = source.split(/(\{\w+\})/).map(part => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    if (name) { names.push(name); return "([\\s\\S]*?)"; }
    return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }).join("");
  return { pattern: new RegExp(`^${escaped}$`), names, target };
});

/**
 * Translate a message created elsewhere, such as a native command error that
 * embeds dynamic details. Exact entries win; otherwise known templates are
 * matched and their captured values are carried into the English template.
 */
export function translateMessage(message: string): string {
  if (current !== "en" || !message) return message;
  if (en[message]) return en[message];
  for (const { pattern, names, target } of compiledPatterns) {
    const match = pattern.exec(message);
    if (match) return interpolate(target, Object.fromEntries(names.map((name, index) => [name, translateMessage(match[index + 1])])));
  }
  return message;
}

export function language(): Language {
  return current;
}

export function languagePreference(): LanguagePreference {
  return preference;
}

function apply(next: LanguagePreference, persist: boolean) {
  const resolved = resolveLanguage(next);
  const changed = resolved !== current || next !== preference;
  preference = next;
  current = resolved;
  if (persist) {
    try { globalThis.localStorage?.setItem(storageKey, next); } catch { /* storage unavailable */ }
  }
  const root = globalThis.document?.documentElement;
  if (root) root.lang = current === "zh" ? "zh-CN" : "en";
  if (changed) listeners.forEach(listener => listener());
}

export function setLanguagePreference(next: LanguagePreference) {
  apply(next, true);
}

export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Recorder, memo and editor windows share storage; keep them in the same language.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", event => {
    if (event.key === storageKey) apply(readStoredPreference(), false);
  });
  window.addEventListener("languagechange", () => { if (preference === "system") apply("system", false); });
  const root = globalThis.document?.documentElement;
  if (root) root.lang = current === "zh" ? "zh-CN" : "en";
}
