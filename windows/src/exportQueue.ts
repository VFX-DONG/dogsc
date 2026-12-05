export interface ExportRun { cancelled: boolean; jobId: string; index: number; total: number; label: string }

/** Never start a second encoder before the first settles. A cancel during path
 * or subtitle preparation is also observed by the caller before native export. */
export async function runExportQueue<T>(tasks: readonly T[], run: ExportRun,
  render: (task: T, index: number) => Promise<void>) {
  for (let index = 0; index < tasks.length; index++) {
    if (run.cancelled) return;
    run.index = index;
    await render(tasks[index], index);
  }
}
