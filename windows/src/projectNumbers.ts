import { t } from "./i18n";

/** Find numbers JSON would silently turn into null. Shared, unchanged branches
 * (especially recorded pointer events) need not be rescanned on every edit. */
export function nonFiniteNumberPath(value: unknown, previous?: unknown, path = "project"): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? null : path;
  if (!value || typeof value !== "object" || value === previous) return null;
  const before = previous && typeof previous === "object" ? previous as Record<string, unknown> : undefined;
  for (const [key, child] of Object.entries(value)) {
    const found = nonFiniteNumberPath(child, before?.[key], `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

export function requireFiniteProjectNumbers(project: unknown, previouslyValidated?: unknown) {
  const field = nonFiniteNumberPath(project, previouslyValidated);
  if (field) throw new Error(t("参数 {field} 不是有效数字，无法保存；请撤销最近一次修改后重试。", { field }));
}
