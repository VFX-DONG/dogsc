import { Monitor, Upload } from "lucide-react";
import { t } from "../i18n";

export function EmptyPreview({
  onOpenRecorder,
  onImportVideo,
}: {
  onOpenRecorder: () => void;
  onImportVideo: () => void;
}) {
  return (
    <div className="empty-preview">
      <div className="empty-landscape">
        <img src="/soft-light.png" alt={t("柔和山景背景")} />
        <div className="empty-icon">
          <Monitor size={37} />
        </div>
      </div>
      <h1>{t("每一次演示，都值得更精彩")}</h1>
      <p>{t("录下灵感，用细腻的运镜讲好每个细节。")}</p>
      <div>
        <button className="button record-button" onClick={onOpenRecorder}>
          <span className="record-dot" aria-hidden />
          {t("开始录制")}
        </button>
        <button className="button" onClick={onImportVideo}>
          <Upload size={16} />
          {t("导入视频")}
        </button>
      </div>
      <span className="empty-hint">
        {t("支持 MP4、MOV、MKV、WebM 等常见视频格式")}
      </span>
    </div>
  );
}
