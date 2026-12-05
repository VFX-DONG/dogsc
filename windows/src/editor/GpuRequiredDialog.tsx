import { getCurrentWindow } from "@tauri-apps/api/window";
import { t } from "../i18n";

export function GpuRequiredDialog({ adapter }: { adapter: string }) {
  return (
    <div className="gpu-required" role="alertdialog" aria-modal="true">
      <div className="gpu-required-card">
        <h2>{t("DogSC 需要 NVIDIA 显卡")}</h2>
        <p>
          {t(
            "没有检测到 NVIDIA 显卡（当前显卡：{adapter}）。DogSC 的预览、播放与导出都在 NVIDIA 显卡上完成（硬件解码、合成与 NVENC 编码），没有 NVIDIA 显卡无法使用。",
            { adapter },
          )}
        </p>
        <p className="gpu-required-hint">
          {t(
            "如果这台电脑装有 NVIDIA 显卡，请安装或更新 NVIDIA 驱动后重新打开 DogSC；笔记本请在 Windows 图形设置中让 DogSC 使用高性能显卡。",
          )}
        </p>
        <button
          type="button"
          className="button primary"
          onClick={() => void getCurrentWindow().destroy()}
        >
          {t("退出 DogSC")}
        </button>
      </div>
    </div>
  );
}
