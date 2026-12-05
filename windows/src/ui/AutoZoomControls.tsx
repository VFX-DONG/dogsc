import { MousePointer2 } from "lucide-react";
import { Dialog } from "./primitives";
import { t } from "../i18n";

export type AutoZoomExisting = "overwrite" | "preserve";

export function AutoZoomButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return <button type="button" className="button primary auto-zoom-button" disabled={busy} onClick={onClick}>
    <MousePointer2 size={15} />{busy ? t("正在生成自动运镜…") : t("自动缩放运镜")}
  </button>;
}

export function AutoZoomConfirmation({ count, onChoose, onClose }: {
  count: number; onChoose: (existing: AutoZoomExisting) => void; onClose: () => void;
}) {
  return <Dialog title={t("已有缩放运镜")} icon={MousePointer2}
    subtitle={t("所选视频范围内已有 {count} 个缩放运镜。", { count })} onClose={onClose}>
    <div style={{ padding: "20px 28px", lineHeight: 1.8 }}>
      <p>{t("覆盖：重新生成所选范围内的缩放，包括手动缩放。")}</p>
      <p>{t("保留：保持已有缩放，仅在空白范围补充自动运镜。")}</p>
      <p className="fine-print">{t("跨边界及与相邻片段衔接的效果会保留，避免改变未选片段。操作可撤销。")}</p>
    </div>
    <footer>
      <button className="button" onClick={onClose}>{t("取消")}</button>
      <button className="button" onClick={() => onChoose("overwrite")}>{t("覆盖")}</button>
      <button className="button primary" autoFocus onClick={() => onChoose("preserve")}>{t("保留")}</button>
    </footer>
  </Dialog>;
}
