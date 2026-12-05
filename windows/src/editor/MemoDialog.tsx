import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, StickyNote } from "lucide-react";
import { t } from "../i18n";
import { Dialog } from "../ui/primitives";

export interface MemoDialogProps {
  native: boolean;
  standalone: string | null;
  memo: string;
  memoFont: number;
  memoOpacity: number;
  onMemoChange: (value: string) => void;
  onMemoFontChange: (value: number) => void;
  onMemoOpacityChange: (value: number) => void;
  onClose: () => void;
  onError: (error: unknown) => void;
}

export function MemoDialog({
  native,
  standalone,
  memo,
  memoFont,
  memoOpacity,
  onMemoChange,
  onMemoFontChange,
  onMemoOpacityChange,
  onClose,
  onError,
}: MemoDialogProps) {
  const closeDialog = () => {
    if (standalone && native) void getCurrentWindow().close();
    else onClose();
  };

  return (
    <Dialog
      title={t("录制备忘录")}
      subtitle={t("把想说的话留在手边")}
      icon={StickyNote}
      onClose={closeDialog}
    >
      <div className="memo-body">
        <div className="memo-controls">
          <label>
            {t("字号")}
            <input
              type="range"
              min={12}
              max={40}
              value={memoFont}
              onChange={(e) => onMemoFontChange(+e.target.value)}
            />
            <output>{memoFont}</output>
          </label>
          <label>
            {t("不透明度")}
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.01}
              value={memoOpacity}
              onChange={(e) => onMemoOpacityChange(+e.target.value)}
            />
            <output>{Math.round(memoOpacity * 100)}%</output>
          </label>
        </div>
        <textarea
          aria-label={t("备忘录内容")}
          autoFocus
          placeholder={t("写下讲解提纲、演示步骤和需要强调的细节…")}
          value={memo}
          style={{ fontSize: memoFont }}
          onChange={(e) => {
            onMemoChange(e.target.value);
            localStorage.setItem("dogsc-memo", e.target.value);
          }}
        />
        <p className="fine-print">
          {t("备忘录仅供自己参考，不会作为图层合成到导出视频。")}
        </p>
      </div>
      <footer>
        <span className="fine-print">{t("{count} 字", { count: memo.length })}</span>
        <button
          className="button primary"
          onClick={() => {
            if (native) {
              invoke("save_preferences", {
                preferences: { memo, memoFont, memoOpacity },
              }).catch(onError);
            }
            closeDialog();
          }}
        >
          <Check size={15} />
          {t("完成")}
        </button>
      </footer>
    </Dialog>
  );
}
