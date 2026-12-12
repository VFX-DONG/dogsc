import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Check,
  ChevronDown,
  Copy,
  Folder,
  FolderOpen,
  LoaderCircle,
  Play,
  Share,
} from "lucide-react";
import { copyDirectoryText, formatChapterDirectory } from "../chapterBar";
import type { ExportSettings } from "../exportModes";
import {
  exportFolderLabel,
  fileNameOf,
  OUTPUT_FOLDER,
  parentFolder,
  SUFFIX_PARTS,
  type ExportQuality,
} from "../exportTarget";
import { t } from "../i18n";
import { timecode, type Project } from "../model";
import { EXPORT_SCALES } from "../projectFormat";
import { ExportFileName } from "../ui/ExportFileName";
import { Dialog, IconButton, SegmentedControl } from "../ui/primitives";
import { TimelineExportPicker } from "../ui/TimelineExportPicker";

export interface ExportTrackRow {
  id: string;
  name: string;
  duration: number;
  color?: string;
  filename?: string;
}

export interface ExportDialogProps {
  native: boolean;
  project: Project;
  ratio: number;
  activeExportTrackName?: string;
  savedTimelineIds: string[];
  exportTracks: ExportTrackRow[];
  batchRows: ExportTrackRow[];
  batchExport: boolean;
  batchIds: string[];
  batchProjectPrefix: boolean;
  sampleName?: string;
  exportInputName: string;
  exportBaseNow: string;
  exportTarget: string;
  exportFolder: string;
  exportProjectFolder: string;
  exportSuffix: ExportSettings["suffix"];
  exportScale: number;
  exportQuality: ExportQuality;
  audioOnly: boolean;
  videoFormat: string;
  gifWidth: number;
  gifFps: number;
  gifStart: number;
  gifEnd: number;
  gifLoop: boolean;
  exportDimensions: { width: number; height: number };
  exportFps: number;
  exportDuration: number;
  workRange?: { start: number; end: number } | null;
  exportWorkArea?: boolean;
  onExportWorkAreaChange?: (value: boolean) => void;
  exportCover: string;
  exporting: boolean;
  exportDone: boolean;
  exportProgress: number;
  exportMessage: string;
  exportPath: string;
  exportedPaths: string[];
  onClose: () => void;
  onError: (error: unknown) => void;
  onBatchChange: (value: boolean) => void;
  onBatchIdsChange: (ids: string[]) => void;
  onCommitName: (name: string) => void;
  onChangePreferences: (patch: Partial<ExportSettings>) => void;
  onSelectFolder: (folder: string) => void;
  onResetFolder: () => void;
  onBeginExport: () => void;
  onCancelExport: () => void;
}

export function ExportDialog({
  native,
  project,
  ratio,
  activeExportTrackName,
  savedTimelineIds,
  exportTracks,
  batchRows,
  batchExport,
  batchIds,
  batchProjectPrefix,
  sampleName,
  exportInputName,
  exportBaseNow,
  exportTarget,
  exportFolder,
  exportProjectFolder,
  exportSuffix,
  exportScale,
  exportQuality,
  audioOnly,
  videoFormat,
  gifWidth,
  gifFps,
  gifStart,
  gifEnd,
  gifLoop,
  exportDimensions,
  exportFps,
  exportDuration,
  workRange,
  exportWorkArea = true,
  onExportWorkAreaChange,
  exportCover,
  exporting,
  exportDone,
  exportProgress,
  exportMessage,
  exportPath,
  exportedPaths,
  onClose,
  onError,
  onBatchChange,
  onBatchIdsChange,
  onCommitName,
  onChangePreferences,
  onSelectFolder,
  onResetFolder,
  onBeginExport,
  onCancelExport,
}: ExportDialogProps) {
  const [chaptersCopied, setChaptersCopied] = useState(false);
  const chapterDir = formatChapterDirectory(project);
  const nameParts = {
    resolution: t("分辨率"),
    fps: t("帧率"),
    quality: t("画质"),
    date: t("日期时间"),
  };

  const exportControls = (
    <>
      {batchExport && (
        <fieldset className="batch-naming" disabled={exporting}>
          <legend>{t("文件名拼接")}</legend>
          <div>
            <label>
              <input
                type="checkbox"
                checked={batchProjectPrefix}
                onChange={(e) =>
                  onChangePreferences({ projectPrefix: e.target.checked })
                }
              />
              {t("项目名称")}
            </label>
            <span className="batch-track-name">{t("轨道名称")}</span>
            {SUFFIX_PARTS.map((part) => {
              const unavailable =
                (audioOnly && part !== "date") ||
                (videoFormat !== "mp4" && part === "quality");
              return (
                <label key={part}>
                  <input
                    type="checkbox"
                    disabled={unavailable}
                    checked={!unavailable && !!exportSuffix[part]}
                    onChange={(e) =>
                      onChangePreferences({
                        suffix: { ...exportSuffix, [part]: e.target.checked },
                      })
                    }
                  />
                  {nameParts[part]}
                </label>
              );
            })}
          </div>
          {sampleName && <output title={sampleName}>{sampleName}</output>}
        </fieldset>
      )}
      <button
        className="export-destination"
        title={t("选择保存文件夹")}
        onClick={async () => {
          if (!native) return;
          const folder = await open({
            directory: true,
            defaultPath: exportTarget ? parentFolder(exportTarget) : undefined,
          });
          if (typeof folder === "string" && folder) onSelectFolder(folder);
        }}
        disabled={exporting}
      >
        <Folder size={17} />
        <span>
          {exportTarget
            ? parentFolder(exportTarget)
            : exportFolderLabel(exportFolder, exportProjectFolder)}
        </span>
        <ChevronDown size={15} />
      </button>
      {exportFolder && (
        <button
          className="text-button export-folder-reset"
          disabled={exporting}
          onClick={onResetFolder}
        >
          {t("改回项目的“{folder}”文件夹", { folder: OUTPUT_FOLDER })}
        </button>
      )}
      {workRange && !batchExport && (audioOnly || videoFormat !== "gif") && onExportWorkAreaChange && (
        <>
          <h3>{t("导出范围")}</h3>
          <SegmentedControl
            className="export-choices"
            label={t("导出范围")}
            value={exportWorkArea ? "work" : "full"}
            onChange={(value) => onExportWorkAreaChange(value === "work")}
            disabled={exporting}
            options={[
              {
                value: "work",
                label: t("工作区 ({start}–{end})", {
                  start: timecode(workRange.start),
                  end: timecode(workRange.end),
                }),
              },
              { value: "full", label: t("全部时长") },
            ]}
          />
        </>
      )}
      <h3>{t("输出比例")}</h3>
      <SegmentedControl
        className="export-choices resolution"
        label={t("输出比例")}
        value={String(exportScale)}
        onChange={(value) => onChangePreferences({ exportScale: Number(value) })}
        disabled={audioOnly || exporting}
        options={EXPORT_SCALES.map((scale) => ({
          value: String(scale),
          label: scale === 1 ? t("100% 原尺寸") : `${scale * 100}%`,
        }))}
      />
      <h3>{t("画质")}</h3>
      <SegmentedControl
        className="export-choices quality"
        label={t("画质")}
        value={exportQuality}
        onChange={(quality) => onChangePreferences({ quality })}
        disabled={audioOnly || exporting || videoFormat !== "mp4"}
        options={(
          [
            ["balanced", t("画面均衡"), t("高码率，适合存档与再剪辑")],
            ["compact", t("体积优先"), t("约一半大小，适合分享")],
          ] as const
        ).map(([value, label, hint]) => ({ value, label, title: hint }))}
      />
      {videoFormat === "gif" && !audioOnly && (
        <div className="gif-options">
          <p>{t("GIF 上限：长边 1280 px、20 fps、15 秒，不含音频。")}</p>
          <label>
            {t("长边像素")}
            <input
              type="number"
              aria-label={t("GIF 长边像素")}
              min={2}
              max={1280}
              value={gifWidth}
              onChange={(e) =>
                onChangePreferences({ gifWidth: Number(e.target.value) })
              }
            />
          </label>
          <label>
            FPS
            <input
              type="number"
              aria-label="GIF FPS"
              min={1}
              max={20}
              value={gifFps}
              onChange={(e) =>
                onChangePreferences({ gifFps: Number(e.target.value) })
              }
            />
          </label>
          <label>
            {t("开始时间")}
            <input
              type="number"
              aria-label={t("GIF 开始时间")}
              step="any"
              min={0}
              value={gifStart}
              onChange={(e) =>
                onChangePreferences({ gifStart: Number(e.target.value) })
              }
            />
          </label>
          <label>
            {t("结束时间")}
            <input
              type="number"
              aria-label={t("GIF 结束时间")}
              step="any"
              min={0}
              value={Math.min(gifEnd, exportDuration)}
              onChange={(e) =>
                onChangePreferences({ gifEnd: Number(e.target.value) })
              }
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={gifLoop}
              onChange={(e) =>
                onChangePreferences({ gifLoop: e.target.checked })
              }
            />
            {t("循环播放")}
          </label>
          <p>{t("GIF 仅支持全透明；半透明边缘会转换为透明或不透明。")}</p>
        </div>
      )}
      {videoFormat === "mp4" &&
        !audioOnly &&
        project.canvas.background === "transparent" && (
          <p className="fine-print">
            {t("MP4 不保留透明，透明区域填充黑色；保留透明请选择 MOV。")}
          </p>
        )}
      {!batchExport && (
        <p className="fine-print">
          {t("分辨率与帧率跟随项目规格，可在右侧画面栏修改。")}
        </p>
      )}
    </>
  );

  const selectedSavedCount = batchIds.filter((id) =>
    savedTimelineIds.includes(id),
  ).length;

  return (
    <Dialog
      title={t("导出作品")}
      className={
        batchExport
          ? "graphite-export-dialog batch-mode"
          : "graphite-export-dialog"
      }
      subtitle={batchExport ? project.name : activeExportTrackName || project.name}
      icon={Share}
      headerActions={
        <IconButton
          icon={FolderOpen}
          label={t("打开输出目录")}
          disabled={!native}
          onClick={() =>
            void invoke("open_export_directory", {
              directory: exportFolder,
              projectDirectory: exportProjectFolder,
            }).catch(onError)
          }
        />
      }
      wide
      onClose={() => {
        if (!exporting) onClose();
      }}
    >
      <div className="export-body">
        <div className="export-options">
          <TimelineExportPicker
            items={batchExport ? batchRows : exportTracks}
            batch={batchExport}
            onBatch={onBatchChange}
            ids={batchIds}
            onIds={onBatchIdsChange}
            disabled={exporting}
          />
          {!batchExport && (
            <>
              <label className="export-label">{t("文件名")}</label>
              <ExportFileName
                base={exportInputName}
                full={
                  exportTarget
                    ? fileNameOf(exportTarget)
                    : `${exportBaseNow}.${audioOnly ? "m4a" : videoFormat}`
                }
                disabled={exporting}
                onCommit={onCommitName}
              />
              <div
                className="export-suffix"
                role="group"
                aria-label={t("文件名后缀")}
              >
                <span>{t("文件名后缀")}</span>
                {SUFFIX_PARTS.map((part) => (
                  <button
                    key={part}
                    type="button"
                    aria-pressed={!!exportSuffix[part]}
                    className={exportSuffix[part] ? "selected" : ""}
                    disabled={exporting || (audioOnly && part !== "date")}
                    onClick={() =>
                      onChangePreferences({
                        suffix: { ...exportSuffix, [part]: !exportSuffix[part] },
                      })
                    }
                  >
                    {nameParts[part]}
                  </button>
                ))}
              </div>
              {exportTarget &&
              fileNameOf(exportTarget) !==
                `${exportBaseNow.trim()}.${audioOnly ? "m4a" : videoFormat}` ? (
                <p className="export-version-note">
                  {t("同名文件已存在，将保存为 {name}", {
                    name: fileNameOf(exportTarget),
                  })}
                </p>
              ) : (
                exportTarget &&
                fileNameOf(exportTarget) !==
                  `${exportInputName.trim()}.${audioOnly ? "m4a" : videoFormat}` && (
                  <p className="export-version-note">
                    {t("将保存为 {name}", { name: fileNameOf(exportTarget) })}
                  </p>
                )
              )}
              {exportControls}
            </>
          )}
        </div>
        <div className="export-preview">
          {batchExport ? (
            <div className="export-options">{exportControls}</div>
          ) : (
            <>
              <label className="export-label">
                {native ? t("项目封面") : t("素材画面 · 浏览器预览")}
              </label>
              <div
                className="export-still"
                style={{ aspectRatio: ratio, background: "var(--soft)" }}
              >
                {exportCover ? (
                  <img
                    src={exportCover}
                    alt={t("项目封面")}
                    style={{ borderRadius: 0, boxShadow: "none" }}
                  />
                ) : (
                  <div className="composite-status">
                    <span>
                      {t("导出后，成片中播放头所在的画面会存为项目封面。")}
                    </span>
                  </div>
                )}
              </div>
            </>
          )}
          <dl>
            <div>
              <dt>{t("格式")}</dt>
              <dd>
                <select
                  className="export-format"
                  aria-label={t("格式")}
                  value={audioOnly ? "audio" : videoFormat}
                  disabled={exporting}
                  onChange={(event) => {
                    onChangePreferences(
                      event.target.value === "audio"
                        ? { audioOnly: true }
                        : {
                            audioOnly: false,
                            videoFormat: event.target.value,
                          },
                    );
                  }}
                >
                  <option value="mp4">MP4 / H.264</option>
                  <option value="mov">MOV / ProRes 4444 · Alpha</option>
                  <option value="gif">GIF</option>
                  <option value="audio">M4A / AAC · {t("仅音频")}</option>
                </select>
              </dd>
            </div>
            <div>
              <dt>{t("分辨率")}</dt>
              <dd>
                {batchExport
                  ? t("按各轨道原始尺寸")
                  : `${exportDimensions.width} × ${exportDimensions.height}`}
              </dd>
            </div>
            <div>
              <dt>{t("帧率")}</dt>
              <dd>
                {batchExport ? t("按各轨道原始帧率") : `${exportFps} fps`}
              </dd>
            </div>
            <div>
              <dt>{t("时长")}</dt>
              <dd>
                {timecode(
                  videoFormat === "gif" && !audioOnly && !batchExport
                    ? Math.max(0, Math.min(gifEnd, exportDuration) - gifStart)
                    : !batchExport && exportWorkArea && workRange
                      ? Math.max(0, workRange.end - workRange.start)
                      : exportDuration,
                )}
              </dd>
            </div>
          </dl>
          {!native && (
            <p className="fine-print">{t("浏览器预览不支持成片导出。")}</p>
          )}
          {exporting && (
            <div className="export-progress">
              <progress max={1} value={exportProgress} />
              <span>
                {exportMessage} {Math.round(exportProgress * 100)}%
              </span>
            </div>
          )}
          {!exporting && !exportDone && exportMessage && (
            <p role="status" className="fine-print">
              {exportMessage}
              {exportedPaths.length > 0 &&
                ` · ${t("已完成 {count} 个文件", { count: exportedPaths.length })}`}
            </p>
          )}
          {exportDone && (
            <div className="export-success">
              <Check size={19} />
              {t("导出完成")}
              <div className="exported-paths">
                {exportedPaths.map((path) => (
                  <p key={path}>{path}</p>
                ))}
              </div>
              <button
                className="text-button"
                onClick={() =>
                  void invoke("open_export_file", { path: exportPath }).catch(
                    onError,
                  )
                }
              >
                <Play size={13} /> {t("播放")}
              </button>
              <button
                className="text-button"
                onClick={() =>
                  void invoke("reveal_path", { path: exportPath }).catch(onError)
                }
              >
                <FolderOpen size={13} /> {t("在文件夹中显示")}
              </button>
              {chapterDir && (
                <button
                  className="text-button"
                  onClick={() => {
                    void copyDirectoryText(chapterDir).then(()=>{
                      setChaptersCopied(true);
                      setTimeout(() => setChaptersCopied(false), 1800);
                    },onError);
                  }}
                >
                  <Copy size={13} />{" "}
                  {chaptersCopied ? t("已复制章节目录") : t("复制章节目录")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <footer>
        <span className="fine-print">
          {exporting
            ? t("根据实际编码进度显示；大尺寸视频需要更长时间。")
            : t("背景与运镜会合成到导出的视频中。")}
        </span>
        <div>
          <button
            className="text-button"
            onClick={() => (exporting ? onCancelExport() : onClose())}
          >
            {exporting ? t("取消导出") : t("取消")}
          </button>
          <button
            className="button primary"
            disabled={
              exporting ||
              !native ||
              (batchExport ? selectedSavedCount === 0 : exportDuration <= 0)
            }
            onClick={onBeginExport}
          >
            {exporting ? (
              <LoaderCircle size={17} className="spin" />
            ) : (
              <Share size={17} />
            )}{" "}
            {batchExport
              ? t("批量导出 {count} 条轨道", { count: selectedSavedCount })
              : exportDone
                ? t("再次导出")
                : audioOnly
                  ? t("开始导出音频")
                  : t("开始导出视频")}
          </button>
        </div>
      </footer>
    </Dialog>
  );
}
