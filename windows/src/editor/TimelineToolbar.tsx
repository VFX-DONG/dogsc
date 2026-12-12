import {
  Bookmark,
  Camera,
  CircleDot,
  Expand,
  EyeOff,
  Focus,
  Grid,
  ImagePlus,
  Keyboard,
  ListPlus,
  ListVideo,
  Magnet,
  Maximize2,
  MessageSquare,
  Minus,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  Save,
  Search,
  Scissors,
  SkipBack,
  SkipForward,
  Sparkles,
  Sun,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { t } from "../i18n";
import { timecode, type Project, type Redaction, type Segment } from "../model";
import type { PlaybackClock } from "../playbackClock";
import { PlaybackTime } from "../PlaybackPosition";
import type { EffectKind } from "../TimelineEffectTracks";
import {
  NumberField,
  ToolbarButton,
  ToolbarMenu,
  ToolbarSelect,
  type ToolbarMenuGroup,
} from "../ui/inspector";

const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 10] as const;

export interface TimelineWorkRange {
  start: number;
  end: number;
}

export interface TimelineToolbarProps {
  native: boolean;
  project: Project | null;
  duration: number;
  exporting: boolean;
  recording: boolean;
  libraryBusy: boolean;
  autoZoomBusy?: boolean;
  transitionSelected?:boolean;
  selectedGap: boolean;
  selectionDomain: "clips" | "effects" | "mixed";
  selectedEffectsCount: number;
  selected: string;
  selectedClipIds: string[];
  currentSegment: Segment | undefined;
  showLive: boolean;
  playing: boolean;
  gpuEnabled: boolean;
  playbackClock: PlaybackClock;
  rippleInsert: boolean;
  snap: boolean;
  timelineScale: number;
  workRange: TimelineWorkRange | null;
  onOpenSaveTimeline: () => void;
  onOpenTextSubtitles?: () => void;
  onOpenKeyDisplay?: () => void;
  onOpenEffects?: () => void;
  onAddFreeText?: () => void;
  onAddOverlay?: (kind: "titleCard" | "callout-arrow" | "callout-badge") => void;
  onInsertFreezeFrame?: () => void;
  onRequestAutoZoom: () => void;
  onAddEffect: (kind: EffectKind) => void;
  onAddRedactionStyle: (style: Redaction["style"]) => void;
  onSplit: () => void;
  onDelete: () => void;
  onAddMarker: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onTrimInLive?: (value: number) => void;
  onTrimOutLive?: (value: number) => void;
  onTrimIn: (value: number) => void;
  onTrimOut: (value: number) => void;
  maxClipSourceDuration?: number;
  onSetWorkIn: () => void;
  onSetWorkOut: () => void;
  onClearWorkRange: () => void;
  onToggleLive: () => void;
  onSeekStart: () => void;
  onTogglePlay: () => void;
  onNextClip: () => void;
  onToggleRippleInsert: () => void;
  onToggleSnap: () => void;
  onZoomTimeline: (scale: number) => void;
  onFitTimeline: () => void;
}

export function TimelineToolbar({
  native,
  project,
  duration,
  exporting,
  recording,
  libraryBusy,
  autoZoomBusy = false,
  transitionSelected, selectedGap,
  selectionDomain,
  selectedEffectsCount,
  selected,
  selectedClipIds,
  currentSegment,
  showLive,
  playing,
  gpuEnabled,
  playbackClock,
  rippleInsert,
  snap,
  timelineScale,
  workRange,
  onOpenSaveTimeline,
  onOpenTextSubtitles,
  onOpenKeyDisplay,
  onOpenEffects,
  onAddFreeText,
  onAddOverlay,
  onInsertFreezeFrame,
  onRequestAutoZoom,
  onAddEffect,
  onAddRedactionStyle,
  onSplit,
  onDelete,
  onAddMarker,
  onChangePlaybackRate,
  onTrimInLive,
  onTrimOutLive,
  onTrimIn,
  onTrimOut,
  maxClipSourceDuration,
  onSetWorkIn,
  onSetWorkOut,
  onClearWorkRange,
  onToggleLive,
  onSeekStart,
  onTogglePlay,
  onNextClip,
  onToggleRippleInsert,
  onToggleSnap,
  onZoomTimeline,
  onFitTimeline,
}: TimelineToolbarProps) {
  const hasMixedRates = selectedClipIds.some(
    (id) =>
      project?.segments.find((s) => s.id === id)?.playbackRate !==
      currentSegment?.playbackRate,
  );
  const canEditTimeline = !!project && duration > 0 && !exporting && !recording;
  const clipRateValue = hasMixedRates
    ? "mixed"
    : String(currentSegment?.playbackRate ?? 1);
  const clipIn = currentSegment ? currentSegment.sourceStart : 0;
  const clipOut = currentSegment
    ? currentSegment.sourceStart + currentSegment.sourceDuration
    : 0;

  const addEffectGroups: ToolbarMenuGroup[] = [
    {
      label: t("镜头轨"),
      items: [
        {
          id: "zooms",
          label: t("镜头聚焦"),
          icon: Focus,
          accent: "#6ea2f5",
          onSelect: () => onAddEffect("zooms"),
        },
        {
          id: "screenMotions",
          label: t("3D 运镜"),
          icon: Expand,
          accent: "#7a9df2",
          onSelect: () => onAddEffect("screenMotions"),
        },
        {
          id: "cameraMotions",
          label: t("摄像头镜头"),
          icon: Camera,
          accent: "#59b5c7",
          onSelect: () => onAddEffect("cameraMotions"),
        },
      ],
    },
    {
      label: t("遮罩与强调"),
      items: [
        {
          id: "redaction-blur",
          label: t("景深虚化"),
          icon: Focus,
          accent: "#c8964e",
          onSelect: () => onAddRedactionStyle("blur"),
        },
        {
          id: "redaction-spotlight",
          label: t("聚光灯"),
          icon: Sun,
          accent: "#e2b254",
          onSelect: () => onAddRedactionStyle("spotlight"),
        },
        {
          id: "redaction-magnifier",
          label: t("局部放大镜"),
          icon: Search,
          accent: "#6ec4e8",
          onSelect: () => onAddRedactionStyle("magnifier"),
        },
        {
          id: "redaction-mosaic",
          label: t("隐私马赛克"),
          icon: Grid,
          accent: "#b582d6",
          onSelect: () => onAddRedactionStyle("mosaic"),
        },
        {
          id: "redaction-solid",
          label: t("纯色遮挡"),
          icon: EyeOff,
          accent: "#8c93a3",
          onSelect: () => onAddRedactionStyle("solid"),
        },
      ],
    },
    {
      label: t("标注与声音"),
      items: [
        {
          id: "stickers",
          label: t("图片贴图"),
          icon: ImagePlus,
          accent: "#65b88a",
          onSelect: () => onAddEffect("stickers"),
        },
        {
          id: "subtitles",
          label: t("字幕"),
          hint: "T",
          icon: Type,
          accent: "#c79a6b",
          onSelect: () => onAddEffect("subtitles"),
        },
        ...(onOpenTextSubtitles
          ? [
              {
                id: "subtitle-manager",
                label: t("打开文本面板中的字幕"),
                icon: ListVideo,
                accent: "#c79a6b",
                onSelect: onOpenTextSubtitles,
              },
            ]
          : []),
        ...(onOpenEffects ? [{ id:"effects-library",label:t("打开特效库"),icon:Sparkles,accent:"#8baae0",onSelect:onOpenEffects }] : []),
        ...(onAddFreeText ? [{ id: "free-text", label: t("自由文本"), icon: Type, accent: "#c79a6b", onSelect: onAddFreeText }] : []),
        ...(onAddOverlay
          ? [
              {
                id: "overlay-title",
                label: t("章节标题卡"),
                icon: Bookmark,
                accent: "#6ea2f5",
                onSelect: () => onAddOverlay("titleCard"),
              },
              {
                id: "overlay-arrow",
                label: t("箭头气泡标注"),
                icon: MessageSquare,
                accent: "#65b88a",
                onSelect: () => onAddOverlay("callout-arrow"),
              },
              {
                id: "overlay-badge",
                label: t("序号徽章 ①②③"),
                icon: CircleDot,
                accent: "#e2b254",
                onSelect: () => onAddOverlay("callout-badge"),
              },
            ]
          : []),
        ...(onOpenKeyDisplay
          ? [
              {
                id: "keystroke-hud",
                label: t("按键与鼠标浮窗"),
                icon: Keyboard,
                accent: "#8baae0",
                onSelect: onOpenKeyDisplay,
              },
            ]
          : []),
        {
          id: "music",
          label: t("背景音乐"),
          icon: Music,
          accent: "#72a8d8",
          onSelect: () => onAddEffect("music"),
        },
      ],
    },
    {
      label: t("时间线复用"),
      items: [
        {
          id: "save-timeline",
          label: t("保存为时间轨道对象"),
          icon: Save,
          disabled: !native || !canEditTimeline || libraryBusy,
          onSelect: onOpenSaveTimeline,
        },
      ],
    },
  ];

  return (
    <div className="timeline-toolbar insp-modern">
      <div className="timeline-tools">
        <ToolbarButton
          icon={Scissors}
          title={t("分割片段 S")}
          ariaLabel={t("分割片段 S")}
          disabled={duration <= 0}
          onClick={onSplit}
        />
        <ToolbarButton
          icon={Trash2}
          variant="danger"
          title={
            transitionSelected ? t("删除转场 Delete") : selectedGap
              ? t("闭合空隙 Delete")
              : t("删除并留空 Delete · 波纹删除 Shift+Delete")
          }
          ariaLabel={transitionSelected?t("删除转场 Delete"):selectedGap ? t("闭合空隙 Delete") : t("删除 Delete")}
          disabled={
            !selectedGap &&
            (selectionDomain === "effects" ? !selectedEffectsCount : !selected)
          }
          onClick={onDelete}
        />
        <ToolbarButton
          icon={Bookmark}
          title={t("添加书签 M")}
          ariaLabel={t("添加书签 M")}
          disabled={!project}
          onClick={onAddMarker}
        />
        <span className="divider" />

        <ToolbarButton
          icon={Sparkles}
          label={autoZoomBusy ? t("生成中…") : t("自动聚焦")}
          title={t("根据点击与停留自动生成镜头聚焦")}
          variant="accent"
          disabled={!canEditTimeline || autoZoomBusy}
          onClick={onRequestAutoZoom}
        />
        <ToolbarMenu
          icon={Plus}
          label={t("添加效果")}
          title={t("在播放头位置添加镜头、遮罩或贴图")}
          variant="subtle"
          disabled={!canEditTimeline}
          groups={addEffectGroups}
        />

        <span className="divider" />

        {/* Clip speed & clip trim points ([ / ]) kept right on the timeline bar */}
        <div
          className="timeline-clip-fields"
          role="group"
          aria-label={t("片段属性")}
          aria-disabled={!currentSegment || undefined}
        >
          <ToolbarSelect
            ariaLabel={t("片段播放速度")}
            title={
              selectedClipIds.length > 1
                ? t("应用到所有选中视频")
                : t("片段播放速度")
            }
            disabled={!currentSegment || !!currentSegment.freeze || !!project?.segments.some(s=>selectedClipIds.includes(s.id)&&s.freeze)}
            value={clipRateValue}
            displayLabel={hasMixedRates ? t("多种速度") : `${currentSegment?.playbackRate ?? 1}×`}
            onChange={(value) => {
              const rate = Number(value);
              if (Number.isFinite(rate)) onChangePlaybackRate(rate);
            }}
            options={[
              ...(hasMixedRates
                ? [{ value: "mixed", label: t("多种速度"), disabled: true }]
                : []),
              ...PLAYBACK_RATES.map((v) => ({ value: String(v), label: `${v}×` })),
            ]}
          />
          <div className="timeline-trim-field" title={t("片段剪辑入点 · 拖动实时裁切 · 快捷键 [")}>
            <NumberField
              prefix="["
              ariaLabel={t("片段剪辑入点（秒）")}
              format="seconds"
              min={0}
              max={Math.max(0, clipOut - 0.05)}
              step={0.05}
              decimals={2}
              value={clipIn}
              disabled={!currentSegment || !!currentSegment.freeze}
              onChange={(value) => {
                if (currentSegment && Math.abs(value - clipIn) > 0.002) {
                  (onTrimInLive ?? onTrimIn)(value);
                }
              }}
              onCommit={(value) => {
                if (currentSegment) onTrimIn(value);
              }}
            />
          </div>
          <div className="timeline-trim-field" title={t("片段剪辑出点 · 拖动实时裁切 · 快捷键 ]")}>
            <NumberField
              prefix="]"
              ariaLabel={t("片段剪辑出点（秒）")}
              format="seconds"
              min={clipIn + 0.05}
              max={maxClipSourceDuration && maxClipSourceDuration > clipIn + 0.05 ? maxClipSourceDuration : undefined}
              step={0.05}
              decimals={2}
              value={clipOut}
              disabled={!currentSegment || !!currentSegment.freeze}
              onChange={(value) => {
                if (currentSegment && Math.abs(value - clipOut) > 0.002) {
                  (onTrimOutLive ?? onTrimOut)(value);
                }
              }}
              onCommit={(value) => {
                if (currentSegment) onTrimOut(value);
              }}
            />
          </div>
        </div>

        {/* Work area I / O indicator & quick triggers */}
        <span className="divider" />
        <div className="timeline-work-range-group" role="group" aria-label={t("工作区范围 I/O")}>
          {workRange ? (
            <div className="timeline-work-pill">
              <button
                type="button"
                className="timeline-work-pill-btn"
                title={t("点击重设入点 I · 按 O 设出点")}
                onClick={onSetWorkIn}
              >
                I–O {timecode(workRange.start)}–{timecode(workRange.end)}
              </button>
              <button
                type="button"
                className="timeline-work-pill-clear"
                title={t("清除工作区范围 Alt+X")}
                aria-label={t("清除工作区范围")}
                onClick={onClearWorkRange}
              >
                <X size={11} />
              </button>
            </div>
          ) : (
            <>
              <ToolbarButton
                label="I"
                title={t("设工作区入点 I（限制播放与导出范围）")}
                ariaLabel={t("设工作区入点 I")}
                disabled={duration <= 0}
                onClick={onSetWorkIn}
                className="timeline-io-btn"
              />
              <ToolbarButton
                label="O"
                title={t("设工作区出点 O（限制播放与导出范围）")}
                ariaLabel={t("设工作区出点 O")}
                disabled={duration <= 0}
                onClick={onSetWorkOut}
                className="timeline-io-btn"
              />
            </>
          )}
        </div>
      </div>

      <div className="transport">
        <ToolbarButton
          icon={Radio}
          title={showLive ? t("关闭实时查看") : t("开启实时查看")}
          ariaLabel={showLive ? t("关闭实时查看") : t("开启实时查看")}
          className="live-view-toggle"
          active={showLive}
          onClick={onToggleLive}
        />
        <ToolbarButton
          icon={SkipBack}
          title={workRange ? t("回到工作区起点") : t("回到开头")}
          ariaLabel={workRange ? t("回到工作区起点") : t("回到开头")}
          disabled={duration <= 0}
          onClick={onSeekStart}
        />
        <ToolbarButton
          icon={playing ? Pause : Play}
          title={playing ? t("暂停 Space") : t("播放 Space")}
          ariaLabel={playing ? t("暂停 Space") : t("播放 Space")}
          variant="subtle"
          active={playing}
          className="play-button"
          disabled={duration <= 0 || !gpuEnabled}
          onClick={onTogglePlay}
        />
        <ToolbarButton
          icon={SkipForward}
          title={t("下一片段")}
          ariaLabel={t("下一片段")}
          disabled={duration <= 0}
          onClick={onNextClip}
        />
        <PlaybackTime clock={playbackClock} duration={duration} />
      </div>

      <div className="timeline-tools right">
        <ToolbarButton
          icon={ListPlus}
          label={t("波纹")}
          title={t("插入视频时，所有轨道从插入点起整体后移")}
          active={rippleInsert}
          onClick={onToggleRippleInsert}
        />
        <ToolbarButton
          icon={Magnet}
          label={t("吸附")}
          title={t("吸附到播放头、各轨道片段边缘、书签和时间刻度")}
          active={snap}
          onClick={onToggleSnap}
        />
        <span className="divider" />
        <ToolbarButton
          icon={Minus}
          title={t("缩小时间线")}
          ariaLabel={t("缩小时间线")}
          onClick={() => onZoomTimeline(timelineScale / 1.5)}
        />
        <input
          className="timeline-zoom-slider"
          aria-label={t("时间线缩放")}
          type="range"
          min="0.125"
          max="8"
          step=".125"
          value={timelineScale}
          onChange={(e) => onZoomTimeline(+e.target.value)}
        />
        <ToolbarButton
          icon={Plus}
          title={t("放大时间线")}
          ariaLabel={t("放大时间线")}
          onClick={() => onZoomTimeline(timelineScale * 1.5)}
        />
        <ToolbarButton
          icon={Maximize2}
          title={t("缩放适配全长")}
          ariaLabel={t("缩放适配全长")}
          disabled={duration <= 0}
          onClick={onFitTimeline}
        />
      </div>
    </div>
  );
}
