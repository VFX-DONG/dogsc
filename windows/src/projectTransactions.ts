import type { Project } from "./model";
import { t } from "./i18n";

/** Apply an asynchronous operation to the latest immutable editor revision.
 * Revisions in the same project may be retried, but opening another project
 * must never redirect an operation that started in the previous editor.
 * The caller must update its project reference synchronously in commit.
 */
export async function transformLatest(
  read: () => Project | null,
  transform: (baseline: Project | null) => Promise<Project>,
  commit: (updated: Project, baseline: Project | null) => void,
): Promise<void> {
  const initialId = read()?.id ?? null;
  const checkIdentity = (project: Project | null) => {
    if ((project?.id ?? null) !== initialId)
      throw new Error(t("当前项目已切换，操作未应用；请在原项目中重试。"));
  };
  for (let attempt = 0; attempt < 8; attempt++) {
    const baseline = read();
    checkIdentity(baseline);
    const updated = await transform(baseline);
    const current = read();
    checkIdentity(current);
    if (current !== baseline) continue;
    commit(updated, baseline);
    return;
  }
  throw new Error(t("编辑正在更新，操作未应用，请稍后重试。"));
}
