/**
 * Lightweight, zero-UI-dependency Style Pack Registry.
 * Imported by pure renderers (subtitles, chapterBar, keystrokeHud, visualOverlays)
 * without pulling in editor or canvas UI modules.
 */

import { BUILTIN_PACKS, BUILTIN_PACK_MAP, instantiateCustomPack } from "./packs";
import type { BuiltinPackId, CustomPackSpec, StylePack } from "./types";

export { BUILTIN_PACKS, BUILTIN_PACK_MAP } from "./packs";

const CUSTOM_PACKS_KEY = "dogsc.stylePacks.v1";
const listeners = new Set<() => void>();
let customSpecsCache: CustomPackSpec[] | null = null;
const resolvedPacks = new Map<string, StylePack>();
let revision = 0;

export function stylePackRevision() { return revision; }

function notifyPacks() {
  resolvedPacks.clear();
  revision++;
  for (const fn of listeners) fn();
}

// WebView2 windows share storage but have independent module caches. Keep the
// listener alive even while no canvas is mounted (e.g. an empty sequence).
if (typeof window !== "undefined") window.addEventListener?.("storage", event => {
  if (event.key !== CUSTOM_PACKS_KEY && event.key !== null) return;
  customSpecsCache = null;
  notifyPacks();
});

export function subscribeStylePacks(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function parseCustomPackSpec(raw: unknown): CustomPackSpec {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("风格包 JSON 格式无效");
  }
  const obj = data as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const basePack = obj.basePack as BuiltinPackId;
  const accent = typeof obj.accent === "string" ? obj.accent.trim() : "";
  if (!id || !/^[a-zA-Z0-9_-]{2,40}$/.test(id) || id in BUILTIN_PACK_MAP) {
    throw new Error("风格包 ID 需为 2–40 位字母/数字/连字符，且不能与内置风格重名");
  }
  if (!name || name.length > 32) {
    throw new Error("风格包名称需为 1–32 个字符");
  }
  if (!(basePack in BUILTIN_PACK_MAP)) {
    throw new Error("basePack 必须为内置风格之一");
  }
  if (!/^#[0-9a-f]{6}$/i.test(accent)) {
    throw new Error("accent 需为六位十六进制颜色（如 #D8FF1F）");
  }
  const optHex = (v: unknown) =>
    typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : undefined;
  return {
    version: 1,
    id,
    name,
    shortName:
      typeof obj.shortName === "string" && obj.shortName.trim()
        ? obj.shortName.trim().slice(0, 6)
        : undefined,
    tagline:
      typeof obj.tagline === "string" && obj.tagline.trim()
        ? obj.tagline.trim().slice(0, 48)
        : undefined,
    basePack,
    accent,
    secondary: optHex(obj.secondary),
    surface: optHex(obj.surface),
    ink: optHex(obj.ink),
    font:
      typeof obj.font === "string" && obj.font.trim()
        ? obj.font.trim().slice(0, 48)
        : undefined,
    customSticker: typeof obj.customSticker === "string" ? obj.customSticker : undefined,
  };
}

export function loadCustomPackSpecs(): CustomPackSpec[] {
  if (customSpecsCache) return customSpecsCache;
  try {
    const raw = globalThis.localStorage?.getItem(CUSTOM_PACKS_KEY);
    if (!raw) {
      customSpecsCache = [];
      return customSpecsCache;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      customSpecsCache = [];
      return customSpecsCache;
    }
    customSpecsCache = parsed.flatMap((entry) => {
      try {
        return [parseCustomPackSpec(entry)];
      } catch {
        return [];
      }
    });
  } catch {
    customSpecsCache = [];
  }
  return customSpecsCache;
}

function saveCustomPackSpecs(specs: CustomPackSpec[]) {
  try {
    globalThis.localStorage?.setItem(CUSTOM_PACKS_KEY, JSON.stringify(specs));
  } catch {
    throw new Error("无法保存风格包，请检查本地存储空间。");
  }
  customSpecsCache = specs;
  notifyPacks();
}

export function registerCustomPack(spec: CustomPackSpec): StylePack {
  const valid = parseCustomPackSpec(spec);
  const list = loadCustomPackSpecs().filter((s) => s.id !== valid.id);
  saveCustomPackSpecs([...list, valid]);
  return instantiateCustomPack(valid);
}

export function removeCustomPack(id: string) {
  const next = loadCustomPackSpecs().filter((s) => s.id !== id);
  saveCustomPackSpecs(next);
}

/** Return all available style packs (4 built-in flagship universes + user custom extensions). */
export function listStylePacks(): StylePack[] {
  return [...BUILTIN_PACKS, ...loadCustomPackSpecs().map(instantiateCustomPack)];
}

/** Resolve any pack id with graceful fallback if a custom pack was removed. */
export function getStylePack(id: string | undefined): StylePack | undefined {
  if (!id) return undefined;
  if (id in BUILTIN_PACK_MAP) return BUILTIN_PACK_MAP[id as BuiltinPackId];
  const cached = resolvedPacks.get(id);
  if (cached) return cached;
  const custom = loadCustomPackSpecs().find((s) => s.id === id);
  if (!custom) return BUILTIN_PACK_MAP.marker;
  const pack = instantiateCustomPack(custom);
  resolvedPacks.set(id, pack);
  return pack;
}

// Persistent native image keys must survive restarts. A window-local revision
// alone can collide with an older definition of the same imported ID.
export function customPackAppearance(id?: string) {
  const pack = getStylePack(id);
  return pack?.custom ? [pack.basePackId, pack.font, pack.palette] : null;
}

/** Example declarative L2 JSON template for user/AI custom pack extension. */
export function exampleCustomPackJson(): string {
  const sample: CustomPackSpec = {
    version: 1,
    id: "neon-pink-marker",
    name: "电光粉马克笔",
    shortName: "粉笔",
    tagline: "基于荧光马克笔派生的电光洋红变体",
    basePack: "marker",
    accent: "#FF4DB8",
  };
  return JSON.stringify(sample, null, 2);
}
