import { DropdownMenu } from "radix-ui";
import {
  Check,
  ChevronDown,
  FolderOpen,
  Layers,
  Monitor,
  Moon,
  Redo2,
  Settings,
  Share,
  Sun,
  Undo2,
  Video,
} from "lucide-react";
import { t } from "../i18n";
import type { Project } from "../model";
import { IconButton } from "../ui/primitives";
import ToolbarActions from "../ui/ToolbarActions";
import WindowControls, { dragWindow } from "../ui/WindowControls";

export interface TopBarProps {
  native: boolean;
  project: Project | null;
  workspaceName?: string;
  dirty: boolean;
  recording: boolean;
  canUndo: boolean;
  canRedo: boolean;
  presetOpen: boolean;
  presetItems: { id: string; name: string }[];
  pendingRecordingsCount: number;
  appendBusy: boolean;
  canCopySelection: boolean;
  canPasteSelection: boolean;
  canPasteEffectAttributes: boolean;
  theme: string;
  onOpenHub: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onPresetOpenChange: (open: boolean) => void;
  onApplyPreset: (id: string) => void;
  onRenameProject: (name: string) => void;
  onAppendPendingRecording: () => void;
  onOpenExport: () => void;
  onSaveProject: () => void;
  onOpenProject: () => void;
  onCopySelection: () => void;
  onPasteSelection: () => void;
  onPasteEffectAttributes: () => void;
  onOpenMemo: () => void;
  onRecordingMarker: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
}

export function TopBar({
  native,
  project,
  workspaceName,
  dirty,
  recording,
  canUndo,
  canRedo,
  presetOpen,
  presetItems,
  pendingRecordingsCount,
  appendBusy,
  canCopySelection,
  canPasteSelection,
  canPasteEffectAttributes,
  theme,
  onOpenHub,
  onUndo,
  onRedo,
  onPresetOpenChange,
  onApplyPreset,
  onRenameProject,
  onAppendPendingRecording,
  onOpenExport,
  onSaveProject,
  onOpenProject,
  onCopySelection,
  onPasteSelection,
  onPasteEffectAttributes,
  onOpenMemo,
  onRecordingMarker,
  onOpenSettings,
  onToggleTheme,
}: TopBarProps) {
  return (
    <div className="menubar-region">
      <header className="topbar" onMouseDown={dragWindow}>
        <div className="topbar-side">
          <button
            className="button graphite-project-button"
            onClick={onOpenHub}
            disabled={recording}
          >
            <FolderOpen size={15} />
            {t("项目管理")}
          </button>
          <div className="undo-group">
            <IconButton
              icon={Undo2}
              label={t("撤销 Ctrl+Z")}
              onClick={onUndo}
              disabled={!canUndo}
            />
            <IconButton
              icon={Redo2}
              label={t("重做 Ctrl+Shift+Z")}
              onClick={onRedo}
              disabled={!canRedo}
            />
          </div>
          <DropdownMenu.Root open={presetOpen} onOpenChange={onPresetOpenChange}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className="button subtle"
                disabled={!project}
              >
                <Layers size={15} />
                {t("场景预设")}
                <ChevronDown size={11} />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="graphite-menu toolbar-actions"
                align="start"
                sideOffset={6}
                collisionPadding={8}
              >
                {presetItems.map((p) => (
                  <DropdownMenu.Item
                    key={p.id}
                    className="toolbar-action"
                    onSelect={() => onApplyPreset(p.id)}
                  >
                    {t(p.name)}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
        <div className="topbar-center">
          <div className="project-title">
            {project ? (
              <input
                aria-label={t("项目名称")}
                value={project.name}
                onChange={(e) => onRenameProject(e.target.value)}
              />
            ) : (
              <span>
                {workspaceName || (
                  <>
                    DogSC <span className="title-dot">·</span> {t("录屏与剪辑")}
                  </>
                )}
              </span>
            )}
            {dirty && <span className="unsaved" title={t("正在自动保存…")} />}
          </div>
        </div>
        <div className="topbar-side end">
          {project && native && (
            <span className="graphite-save-state">
              <Check size={13} />
              {dirty ? t("正在自动保存…") : t("已保存")}
            </span>
          )}
          {pendingRecordingsCount > 0 && (
            <button
              className="button pending-recording"
              disabled={appendBusy}
              onClick={onAppendPendingRecording}
            >
              <Video size={15} />
              {t("加入新录制 ({count})", { count: pendingRecordingsCount })}
            </button>
          )}
          <button
            className="button export-button"
            data-tour="export"
            disabled={!project}
            onClick={onOpenExport}
          >
            <Share size={16} />
            {t("导出视频")}
          </button>
          <ToolbarActions
            items={[
              { label: t("保存项目"), disabled: !project, action: onSaveProject },
              { label: t("打开工程文件夹"), action: onOpenProject },
              {
                label: t("复制所选片段"),
                disabled: !canCopySelection,
                action: onCopySelection,
              },
              {
                label: t("粘贴片段"),
                disabled: !canPasteSelection,
                action: onPasteSelection,
              },
              {
                label: t("粘贴效果属性"),
                disabled: !canPasteEffectAttributes,
                action: onPasteEffectAttributes,
              },
              { label: t("录制备忘录"), action: onOpenMemo },
              {
                label: t("添加录制标记"),
                disabled: !recording,
                action: onRecordingMarker,
              },
            ]}
          />
          <IconButton icon={Settings} label={t("设置")} onClick={onOpenSettings} />
          <IconButton
            icon={theme === "light" ? Sun : Moon}
            label={t("切换外观")}
            onClick={onToggleTheme}
          />
        </div>
        <WindowControls />
      </header>
      {!native && (
        <div className="browser-banner">
          <Monitor size={13} /> {t("浏览器界面预览")}{" "}
          <span>
            {t("可导入本地视频进行剪辑；录制与成片导出需要 Windows 桌面应用。")}
          </span>
        </div>
      )}
    </div>
  );
}
