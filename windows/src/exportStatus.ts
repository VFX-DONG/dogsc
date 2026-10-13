// Export progress messages and errors come from the native (GPU) exporter in
// English; show them in the interface language.
import { t } from "./i18n";

const MESSAGES: Record<string, string> = {
  "Rendering timeline (GPU)": "显卡渲染中",
  "Mixing audio": "正在混合声音",
  "Export complete": "导出完成",
};

/** Limits of the GPU compositor, which may end an export with an error. */
const LIMITS: [string, string][] = [
  ["More than 16 screens", "屏幕组超过 16 块屏幕"],
  ["More than 16 redactions at once", "同时出现超过 16 个打码"],
];

export function exportStatus(message: string): string {
  if (MESSAGES[message]) return t(MESSAGES[message]);
  const limit = LIMITS.find(([text]) => message.includes(text));
  if (limit) return t(limit[1]);
  return message;
}
