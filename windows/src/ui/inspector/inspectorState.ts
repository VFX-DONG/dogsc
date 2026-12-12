import { useLayoutEffect, useRef } from "react";

const SECTION_STORAGE_KEY = "dogsc-inspector-sections-v1";
const sectionMemory = new Map<string, boolean>();
const scrollMemory = new Map<string, number>();
let hydrated = false;

function hydrateSections() {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = globalThis.localStorage?.getItem(SECTION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "boolean") sectionMemory.set(k, v);
    }
  } catch {
    // Ignore storage unavailability or malformed data.
  }
}

function flushSections() {
  try {
    globalThis.localStorage?.setItem(
      SECTION_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(sectionMemory.entries())),
    );
  } catch {
    // Ignore storage unavailability.
  }
}

export function readSectionOpen(key: string, fallback: boolean): boolean {
  hydrateSections();
  const stored = sectionMemory.get(key);
  return stored !== undefined ? stored : fallback;
}

export function writeSectionOpen(key: string, open: boolean) {
  hydrateSections();
  sectionMemory.set(key, open);
  flushSections();
}

/**
 * Remembers and restores the vertical scroll offset for an inspector panel across
 * panel switches and timeline clip selection changes.
 */
export function useInspectorScroll(panelKey: string) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const saved = scrollMemory.get(panelKey);
    if (saved !== undefined && Number.isFinite(saved)) {
      el.scrollTop = saved;
    }
  }, [panelKey]);

  return {
    ref,
    onScroll: (event: React.UIEvent<HTMLDivElement>) => {
      scrollMemory.set(panelKey, event.currentTarget.scrollTop);
    },
  };
}
