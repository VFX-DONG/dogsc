import { t } from "./i18n";

/** UI-only take prefixes are resolved against the current library, never stripped
 * blindly: an imported source may itself legitimately be named `take-...`.
 */
export function resolveLibraryDeletionIds(
  requestedIds: readonly string[], sourceIds: readonly string[], takeIds: readonly string[],
): string[] {
  const sources = new Set(sourceIds), takes = new Set(takeIds);
  const wrappedTakes = new Map(takeIds.map(id => [`take-${id}`, id]));
  const resolved = requestedIds.map(id => {
    if (sources.has(id) || takes.has(id)) return id;
    const takeId = wrappedTakes.get(id);
    if (takeId !== undefined) return takeId;
    throw new Error(t("素材已移除或工程已切换，无法删除：{id}", { id }));
  });
  return [...new Set(resolved)];
}
