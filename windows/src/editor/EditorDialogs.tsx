import { Save, Trash2, Layers } from "lucide-react";
import { t } from "../i18n";
import { Dialog } from "../ui/primitives";

export function MaterialConfirmDialog({
  text,
  media,
  onResolve,
}: {
  text: string;
  media?: boolean;
  onResolve: (confirmed: boolean) => void;
}) {
  return (
    <Dialog
      title={media?t("确认媒体调整"):t("删除素材")}
      subtitle={media?t("可撤销本次操作"):t("移除素材及其时间轴引用")}
      icon={media?Layers:Trash2}
      onClose={() => onResolve(false)}
    >
      <p style={{ padding: "24px 28px", lineHeight: 1.8 }}>{text}</p>
      <footer>
        <button className="button" autoFocus onClick={() => onResolve(false)}>
          {t("取消")}
        </button>
        <button className="button primary" onClick={() => onResolve(true)}>
          {media?t("应用"):t("移除素材")}
        </button>
      </footer>
    </Dialog>
  );
}

export function TimelineSaveDialog({
  updatingTimeline,
  timelineName,
  timelineError,
  libraryBusy,
  onNameChange,
  onClose,
  onSave,
}: {
  updatingTimeline: boolean;
  timelineName: string;
  timelineError: string;
  libraryBusy: boolean;
  onNameChange: (value: string) => void;
  onClose: () => void;
  onSave: (name?: string) => void;
}) {
  return (
    <Dialog
      title={t(updatingTimeline ? "保存并更新引用" : "保存为时间轨道")}
      icon={Save}
      onClose={() => {
        if (!libraryBusy) onClose();
      }}
    >
      <div className="timeline-save-body">
        {!updatingTimeline && (
          <label>
            {t("轨道名称")}
            <input
              autoFocus
              maxLength={100}
              aria-label={t("轨道名称")}
              value={timelineName}
              disabled={libraryBusy}
              onChange={(event) => onNameChange(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.nativeEvent.isComposing &&
                  !libraryBusy
                ) {
                  event.preventDefault();
                  onSave(timelineName);
                }
              }}
            />
          </label>
        )}
        <p className="fine-print">
          {t(
            "创建后将当前内容收进可编辑的子轨道，并用子轨道对象替换。修改后自动更新所有父级引用。",
          )}
        </p>
        {libraryBusy && <p role="status">{t("正在保存…")}</p>}
        {timelineError && (
          <p className="resource-warning" role="alert">
            {timelineError}
          </p>
        )}
      </div>
      <footer>
        <button className="button" disabled={libraryBusy} onClick={onClose}>
          {t("取消")}
        </button>
        <button
          className="button primary"
          disabled={libraryBusy || (!updatingTimeline && !timelineName.trim())}
          onClick={() => onSave(updatingTimeline ? undefined : timelineName)}
        >
          {t("保存")}
        </button>
      </footer>
    </Dialog>
  );
}
