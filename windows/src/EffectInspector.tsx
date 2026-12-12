import {MediaStyleFields} from "./editor/panels/MediaStyleFields";
import {overlayLayout,sourceHasSound} from "./mediaPlacement";
import {setMaskFollow,planeAt,followReference} from "./followGeometry";
import { MediaCropControls } from "./ui/MediaCropControls";
import {
  KEYSTROKE_PRESETS,
  keystrokeEmptyHint,
  keystrokeHudOf,
  resolveKeystrokes,
  type KeystrokeFilter,
  type KeystrokeHudPosition,
  type KeystrokeHudSettings,
} from "./keystrokeHud";
import {
  ColorField,
  CurveField,
  ELEMENT_CURVE_PRESETS,
  InspectorSection,
  PresetGrid,
  SegmentedField,
  SelectField,
  SliderField,
  ToggleField,
  Vec2Field,
  type NumberFormat,
} from "./ui/inspector";

export const SCREEN_3D_PRESETS = [
  {
    id: "push",
    label: "电影轻推",
    description: "微倾推进",
    values: { x: 0.5, y: 0.5, scale: 1.08, rotationX: 6, rotationY: -10, rotationZ: 0, perspective: 0.72 },
  },
  {
    id: "left",
    label: "左侧展示",
    description: "右转斜角展示",
    values: { x: 0.46, y: 0.5, scale: 0.94, rotationX: 4, rotationY: 20, rotationZ: -1, perspective: 0.68 },
  },
  {
    id: "right",
    label: "右侧展示",
    description: "左转斜角展示",
    values: { x: 0.54, y: 0.5, scale: 0.94, rotationX: 4, rotationY: -20, rotationZ: 1, perspective: 0.68 },
  },
  {
    id: "float",
    label: "悬浮俯视",
    description: "立体俯角特写",
    values: { x: 0.5, y: 0.48, scale: 0.92, rotationX: 16, rotationY: 0, rotationZ: 0, perspective: 0.6 },
  },
] as const;

export const CAMERA_MOTION_PRESETS = [
  {
    id: "full",
    label: "讲师全屏",
    description: "铺满画面居中",
    values: { x: 0.5, y: 0.5, size: 1, roundness: 0.04, opacity: 1, shape: "wide" },
  },
  {
    id: "pip-br",
    label: "右下画中画",
    description: "经典解说角落",
    values: { x: 0.88, y: 0.82, size: 0.24, roundness: 0.18, opacity: 1, shape: "circle" },
  },
  {
    id: "pip-bl",
    label: "左下画中画",
    description: "左侧解说角落",
    values: { x: 0.12, y: 0.82, size: 0.24, roundness: 0.18, opacity: 1, shape: "circle" },
  },
  {
    id: "hide",
    label: "临时隐藏",
    description: "平滑淡出镜头",
    values: { opacity: 0 },
  },
] as const;

export const REDACTION_PRESETS = [
  { id: "blur", label: "景深虚化", description: "柔和虚化选区" },
  { id: "spotlight", label: "聚光灯", description: "高亮主体压暗周边" },
  { id: "magnifier", label: "局部放大镜", description: "高清特写局部细节" },
  { id: "mosaic", label: "隐私马赛克", description: "像素格打码遮挡" },
  { id: "solid", label: "纯色遮挡", description: "深色块完全遮盖" },
] as const;

const CURSOR_PRESETS = [
  {
    id: "cinema",
    label: "电影丝滑",
    description: "白箭头 + 弹簧 + 柔光晕",
    cursor: { visible: true, style: "arrow", size: (1.35 * 44 * 32) / 26.5, smoothing: true, hideWhenIdle: true, idleDelay: 2.2, clickEffect: true, clickStyle: "halo", clickAlpha: 0.72, clickScale: 1.1 },
    motion: "smooth" as const,
  },
  {
    id: "tutorial",
    label: "干脆教程",
    description: "系统光标 + 快速 + 清晰波纹",
    cursor: { visible: true, style: AUTOMATIC_CURSOR, size: (1.25 * 44 * 32) / 26.5, smoothing: true, hideWhenIdle: false, clickEffect: true, clickStyle: "ripple", clickAlpha: 0.85, clickScale: 1.0 },
    motion: "rapid" as const,
  },
  {
    id: "touch",
    label: "触控演示",
    description: "玻璃触控圆点 + 放大圈",
    cursor: { visible: true, style: "touch-glass", size: (1.4 * 44 * 32) / 26.5, smoothing: true, hideWhenIdle: true, idleDelay: 1.8, clickEffect: true, clickStyle: "ripple", clickAlpha: 0.75, clickScale: 1.2 },
    motion: "smooth" as const,
  },
  {
    id: "hidden",
    label: "纯净隐藏",
    description: "隐藏光标，专注画面",
    cursor: { visible: false },
    motion: undefined,
  },
] as const;

const CAMERA_DEFAULT_PRESETS = [
  {
    id: "br-circle",
    label: "右下圆窗",
    description: "经典解说圆窗 + 轻影",
    values: { shape: "circle", x: 0.92, y: 0.84, size: 0.24, opacity: 1, borderWidth: 3, shadowStrength: 0.45, scaleDuringZoom: 0.75 },
  },
  {
    id: "bl-circle",
    label: "左下圆窗",
    description: "左下角解说圆窗",
    values: { shape: "circle", x: 0.08, y: 0.84, size: 0.24, opacity: 1, borderWidth: 3, shadowStrength: 0.45, scaleDuringZoom: 0.75 },
  },
  {
    id: "br-card",
    label: "卡片方窗",
    description: "圆角方窗 + 柔和阴影",
    values: { shape: "square", x: 0.92, y: 0.82, size: 0.26, roundness: 0.22, opacity: 1, borderWidth: 2, shadowStrength: 0.5, scaleDuringZoom: 0.75 },
  },
  {
    id: "br-wide",
    label: "宽屏讲师角",
    description: "16:9 小窗，适合书房/绿幕",
    values: { shape: "wide", x: 0.9, y: 0.82, size: 0.3, roundness: 0.14, opacity: 1, borderWidth: 2, shadowStrength: 0.45, scaleDuringZoom: 0.7 },
  },
] as const;

const SOUND_PRESETS = [
  {
    id: "voice",
    label: "解说优先",
    description: "人声 115% · 系统声 60%",
    values: { systemMuted: false, systemVolume: 0.6, microphoneMuted: false, microphoneVolume: 1.15 },
  },
  {
    id: "balanced",
    label: "双声均衡",
    description: "系统声与人声均 100%",
    values: { systemMuted: false, systemVolume: 1.0, microphoneMuted: false, microphoneVolume: 1.0 },
  },
  {
    id: "silent",
    label: "纯画静音",
    description: "静音原声与麦，仅留音乐",
    values: { systemMuted: true, microphoneMuted: true },
  },
] as const;
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Camera,
  Check,
  EyeOff,
  ImagePlus,
  Mic,
  Plus,
  Scan,
  Trash2,
  Video,
  Volume2, Music } from "lucide-react";
import {
  defaults,
  isNative,
  locate,
  totalDuration,
  videoDuration,
  uid,
  type Project,
  type ScreenMotion,
  type Sticker,
  type Redaction,
  type FocusEffect,
  type Easing,
  type BezierCurve,
} from "./model";
import { CURVES, motionOf } from "./motion";
import { placeCamera } from "./camera";
import { resolveCanvasRatio } from "./canvasRatio";
import { sourceProject } from "./projectSources";
import { makeCameraMotion, makeRedaction, makeScreenMotion, makeSticker } from "./effectFactory";
import { AUTOMATIC_CURSOR, CLICK_STYLES, CURSOR_STYLES, DEFAULT_CLICK_ALPHA, DEFAULT_CURSOR_STYLE, TILT_LEVELS, cursorStyleDefinition } from "./cursorStyles";
import { CursorGlyph } from "./CursorSprite";
import { useLayoutEffect,useRef,useMemo, useState } from "react";
import { t } from "./i18n";

export interface InspectorSourceTarget {
  projectId: string;
  sourceId: string | null;
}
export function inspectorSourceTarget(
  project: Project,
  time: number,
): InspectorSourceTarget {
  return {
    projectId: project.id,
    sourceId: locate(project, time)?.segment.sourceId ?? null,
  };
}
const cameraSourceFields = new Set([
  "sourcePath",
  "startOffset",
  "sourceStartTime",
  "timeScale",
  "sourceEndTime",
  "activeRanges",
]);
const microphoneSourceFields = new Set(["microphonePath", "microphoneOffset"]);

/** The target is captured before an asynchronous file picker opens. */
export function editInspectorField(
  project: Project,
  target: InspectorSourceTarget,
  kind: "camera" | "cursor" | "intro" | "audio",
  key: string,
  value: unknown,
) {
  if (project.id !== target.projectId)
    throw new Error(t("项目已切换，请在当前素材上重新操作。"));
  const perSource =
    kind === "camera"
      ? cameraSourceFields.has(key)
      : kind === "audio" && microphoneSourceFields.has(key);
  const owner =
    perSource && target.sourceId != null
      ? project.sources?.find((source) => source.id === target.sourceId)
      : project;
  if (!owner) throw new Error(t("所选录制素材已被移除，请重新选择。"));
  const fields = {
    ...defaults[kind],
    ...(owner[kind] as object),
    [key]: value,
  };
  // A replacement camera starts with its own full range; old recording gaps and
  // offsets must not hide or desynchronize the newly selected media.
  if (kind === "camera" && key === "sourcePath") {
    Object.assign(fields, {
      startOffset: 0,
      sourceStartTime: 0,
      timeScale: 1,
      sourceEndTime: undefined,
      activeRanges: undefined,
    });
  }
  Object.assign(owner, { [kind]: fields });
}

/** Shared numeric control backed by the unified DCC SliderField (3-tier drag scrub + zero-jitter reset). */
type SliderTransaction={preview:(change:()=>void)=>void;commit:()=>void;cancel?:()=>void};
export function Slider({
  transaction,
  label,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  unit = "",
  defaultValue,
}: {
  transaction?:SliderTransaction;
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  defaultValue?: number;
}) {
  const format: NumberFormat =
    unit === "px"
      ? "px"
      : unit === "%"
        ? "percent"
        : unit === "°"
          ? "deg"
          : unit === "s"
            ? "seconds"
            : "float";
  return (
    <SliderField
      label={label}
      value={value}
      onChange={transaction?v=>transaction.preview(()=>onChange(v)):onChange}
      onCommit={transaction?.commit}
      onCancel={transaction?.cancel}
      min={min}
      max={max}
      step={step}
      format={format}
      unit={unit || undefined}
      defaultValue={defaultValue}
    />
  );
}
function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return <ToggleField label={label} checked={value} onChange={onChange} />;
}
export default function EffectInspector({
  panel,
  project,
  edit:editAtomic,cancelLive,
  time,
  sourceId,
  getTime,
  onError,
  onOpenRecorder,
  onOpenKeyDisplay,
  selection, onPick,
  editLive,
}: {
  cancelLive?:()=>void;
  panel: string;
  project: Project | null;
  edit: (fn: (p: Project) => void) => void;
  editLive?: (fn: (p: Project) => void, commit: boolean) => void;
  /** Playhead time; the editor passes `sourceId` and `getTime` instead so this panel need not re-render per frame. */
  time?: number;
  sourceId?: string | null;
  getTime?: () => number;
  onError: (e: unknown) => void;
  onOpenRecorder: () => void;
  onOpenKeyDisplay?: () => void;
  selection?: string;
  onPick?: (kind: import("./TimelineEffectTracks").EffectKind,id:string)=>void;
}) {
  const previewing=useRef(false);
  const edit=(fn:(p:Project)=>void)=>previewing.current && editLive?editLive(fn,false):editAtomic(fn);
  const transaction:SliderTransaction|undefined=editLive?{
    preview(change){previewing.current=true;try{change()}finally{previewing.current=false}},
    commit(){editLive(()=>{},true)},cancel:cancelLive,
  }:undefined;
  const now = () => getTime?.() ?? time ?? 0;
  const [local,setLocal]=useState("");
  const selected=onPick ? selection : local || selection;
  const setSelected=(id:string)=> onPick ? onPick(panel==="camera" || panel==="cameraMotion" ? "cameraMotions" : panel==="screen3d" ? "screenMotions" : panel==="sticker" ? "stickers" : "redactions",id) : setLocal(id);
  const duration = videoDuration(project);
  const target = project ? (sourceId !== undefined ? { projectId: project.id, sourceId } : inspectorSourceTarget(project, time ?? 0)) : null;
  const activeProject = useMemo(
    () =>
      project ? sourceProject(project, { sourceId: target?.sourceId }) : null,
    [project, target?.sourceId],
  );
  const camera = { ...defaults.camera, ...activeProject?.camera },
    cursor = { ...defaults.cursor, ...project?.cursor },
    intro = { ...defaults.intro, ...project?.intro },
    audio = { ...defaults.audio, ...activeProject?.audio };
  const motionSettings = motionOf(project ?? {}),
    cursorMotion = motionSettings.cursor ?? "smooth";
  const effectEdit = (
    kind: "camera" | "cursor" | "intro" | "audio",
    key: string,
    value: unknown,
  ) =>
    edit((p) => {
      // An older camera takes the macOS layout before it is edited.
      if (kind === "camera") placeCamera(p, resolveCanvasRatio(p.canvas, p.width, p.height));
      if (target) editInspectorField(p, target, kind, key, value);
    });
  const cameraMotionEdit = (id: string, change: (m: NonNullable<Project["cameraMotions"]>[number]) => void) =>
    edit((p) => {
      placeCamera(p, resolveCanvasRatio(p.canvas, p.width, p.height));
      const m = p.cameraMotions?.find((x) => x.id === id);
      if (m) change(m);
    });
  const motion =
    project?.screenMotions?.find((m) => m.id === selected);
  const sticker =
    project?.stickers?.find((m) => m.id === selected);
  const redaction =
    project?.redactions?.find((m) => m.id === selected);
  const cameraMotion =
    project?.cameraMotions?.find((m) => m.id === selected);
  const context=useRef(0);
  const timelineId=project?.timelineLibrary?.activeId;
  useLayoutEffect(()=>{context.current++;return ()=>{context.current++}},[project?.id,timelineId,selection,panel]);
  const needsSource=!!project?.sources?.length && !target?.sourceId;
  async function pickAsset(extensions: string[]) {
    const token=++context.current;
    const validate=()=>{if(context.current!==token)throw Error(t("编辑目标已改变，请重新选择素材"))};
    if (!isNative()) {
      onError(t("素材导入需要 Windows 桌面应用"));
      return null;
    }
    const path = await open({
      multiple: false,
      filters: [{ name: t("素材文件"), extensions }],
    });
    if (!path) return null;
    validate();
    const imported=await invoke<string>("import_asset",{path});
    validate();return imported;
  }
  async function importCamera() {
    try {
      const path = await pickAsset(["mp4", "mov", "webm", "mkv"]);
      if (path)
        edit((p) => {
          if (!target) return;
          editInspectorField(p, target, "camera", "sourcePath", path);
          editInspectorField(p, target, "camera", "enabled", true);
        });
    } catch (e) {
      onError(e);
    }
  }
  function updateMediaTiming(key:"mediaSourceStart"|"mediaRate",value:number){
    if(!sticker)return;
    edit(p=>{
      const s=p.stickers?.find(v=>v.id===sticker.id);
      const source=p.sources?.find(a=>a.id===s?.mediaSourceId);
      if(!s||!source)return;
      const span=s.duration*(s.mediaRate||1);
      s[key]=key==="mediaSourceStart"?Math.min(value,Math.max(0,source.duration-1/p.fps)):value;
      if(!s.mediaFrozen)s.duration=Math.min(span,source.duration-(s.mediaSourceStart||0))/(s.mediaRate||1);
    });
  }
  async function addSticker() {
    try {
      const path = await pickAsset(["png", "jpg", "jpeg", "webp"]);
      if (!path) return;
      const s = makeSticker(path, now(), now() + 5, project?.stickers?.length || 0);
      edit((p) => {
        p.stickers = [...(p.stickers || []), s];
      });
      setSelected(s.id);
    } catch (e) {
      onError(e);
    }
  }
  function addMotion() {
    const m = makeScreenMotion(now(), duration);
    edit((p) => {
      p.screenMotions = [...(p.screenMotions || []), m];
    });
    setSelected(m.id);
  }
  function addRedaction() {
    const r = makeRedaction(now(), duration);
    edit((p) => {
      p.redactions = [...(p.redactions || []), {...r,...followReference(p,r.start)}];
    });
    setSelected(r.id);
  }
  const music = project?.music?.find((item) => item.id === selected);
  function updateMusic(patch: Partial<NonNullable<typeof music>>) {
    if (!music) return;
    const id = music.id;
    edit((p) => {
      const clip = p.music?.find((item) => item.id === id);
      if (clip) Object.assign(clip, patch);
    });
  }
  function updateArray(
    kind: "screenMotions" | "stickers" | "redactions",
    id: string,
    key: string,
    value: number | string | boolean | undefined,
  ) {
    edit((p) => {
      const item = p[kind]?.find((x) => x.id === id);
      if (!item) return;
      Object.assign(item, { [key]: value });
      // An explicit transition length replaces the one kept through edits.
      if (kind === "screenMotions" && key === "transition") delete (item as ScreenMotion).preferredLeadInDuration;
      if (kind === "screenMotions" && key === "returnDuration") delete (item as ScreenMotion).preferredReturnDuration;
    });
  }
  if (!project)
    return (
      <div className="inspector-body">
        <p className="fine-print">{t("请先导入视频或完成一次录制。")}</p>
      </div>
    );
  return (
    <div className="inspector-body">
      {panel === "intro" && (
        <>
          <Toggle
            label={t("启用开场动画")}
            value={intro.enabled}
            onChange={(v) => effectEdit("intro", "enabled", v)}
          />
          <h3>{t("开场预设")}</h3>
          <div className="effect-presets">
            {[
              { id: "converge", name: "聚拢", style: "scale(.8)" },
              { id: "sideSlide", name: "侧滑", style: "translateX(10px)" },
              {
                id: "light3D",
                name: "轻 3D",
                style: "perspective(100px) rotateY(20deg)",
              },
            ].map((s) => (
              <button
                className={intro.preset === s.id ? "selected" : ""}
                key={s.id}
                onClick={() =>
                  edit((p) => {
                    p.intro = { ...intro, enabled: true, preset: s.id };
                  })
                }
              >
                <span style={{ transform: s.style }} />
                <strong>{t(s.name)}</strong>
                {intro.preset === s.id && <Check size={11} />}
              </button>
            ))}
          </div>
          <Slider transaction={transaction}
            label={t("动画时长")}
            min={0.4}
            max={8}
            step={0.1}
            defaultValue={defaults.intro.duration} value={intro.duration}
            unit="s"
            onChange={(v) => effectEdit("intro", "duration", v)}
          />
          <CurveField
            label={t("动画曲线")}
            presets={ELEMENT_CURVE_PRESETS}
            defaultEasing="swift"
            easing={intro.motionCurve ?? "swift"}
            curve={intro.customCurve}
            onChange={(motionCurve, customCurve) =>
              edit((p) => {
                p.intro = { ...defaults.intro, ...p.intro, motionCurve, customCurve };
              })
            }
          />
          <Slider transaction={transaction}
            label={t("依次间隔")}
            min={0}
            max={1.2}
            step={0.02}
            defaultValue={.16} value={intro.stagger ?? 0.16}
            unit="s"
            onChange={(v) => effectEdit("intro", "stagger", v)}
          />
          <h3>{t("参与元素")}</h3>
          {(intro.elementOrder ?? ["screen", "camera", "stickers"]).map((element, index, order) => (
            <div className="intro-element-row" key={element}>
              <Toggle
                label={t(({ screen: "屏幕", camera: "摄像头", stickers: "贴图" } as Record<string, string>)[element] ?? element)}
                value={(intro.includedElements ?? []).includes(element)}
                onChange={(on) => {
                  const included = new Set(intro.includedElements ?? []);
                  if (on) included.add(element);
                  else included.delete(element);
                  effectEdit("intro", "includedElements", order.filter((e) => included.has(e)));
                }}
              />
              <button
                className="text-button"
                disabled={index === 0}
                title={t("提前")}
                onClick={() => {
                  const next = [...order];
                  [next[index - 1], next[index]] = [next[index], next[index - 1]];
                  effectEdit("intro", "elementOrder", next);
                }}
              >
                ↑
              </button>
            </div>
          ))}
          <p className="fine-print">
            {t("开场动画作用于现有画面，不增加时间线时长。")}
          </p>
        </>
      )}
      {panel === "camera" && (
        <>
          <InspectorSection title={t("画面显示")} defaultOpen>
            <Toggle
              label={t("显示摄像头")}
              value={camera.enabled}
              onChange={(v) => effectEdit("camera", "enabled", v)}
            />
            <button disabled={needsSource} className="button full" onClick={importCamera}>
              <Video size={15} />
              {camera.sourcePath ? t("替换摄像头素材") : t("导入摄像头视频")}
            </button>
            {camera.sourcePath && (
              <p className="asset-name">
                {camera.sourcePath.split(/[\\/]/).pop()}
              </p>
            )}
          </InspectorSection>
          {camera.sourcePath ? (
            <>
              <InspectorSection title={t("快捷预设")} defaultOpen>
                <PresetGrid
                  columns={2}
                  compact
                  ariaLabel={t("摄像头默认布局预设")}
                  activeId={
                    CAMERA_DEFAULT_PRESETS.find(
                      (p) =>
                        p.values.shape === camera.shape &&
                        Math.abs(p.values.x - camera.x) < 0.03 &&
                        Math.abs(p.values.y - camera.y) < 0.03,
                    )?.id ?? null
                  }
                  onSelect={(id) => {
                    const preset = CAMERA_DEFAULT_PRESETS.find((p) => p.id === id);
                    if (!preset) return;
                    edit((p) => {
                      if (!target) return;
                      for (const [k, v] of Object.entries(preset.values)) {
                        editInspectorField(p, target, "camera", k, v);
                      }
                      editInspectorField(p, target, "camera", "enabled", true);
                    });
                  }}
                  items={CAMERA_DEFAULT_PRESETS.map((preset) => ({
                    id: preset.id,
                    label: t(preset.label),
                    description: t(preset.description),
                  }))}
                />
              </InspectorSection>
              <InspectorSection title={t("位置与形状")} defaultOpen>
                <SegmentedField
                  label={t("画面形状")}
                  value={camera.shape}
                  onChange={(id) => effectEdit("camera", "shape", id)}
                  options={CAMERA_SHAPES.map((s) => ({ value: s.id, label: t(s.name) }))}
                />
                <Slider transaction={transaction}
                  label={t("水平位置")}
                  defaultValue={96} value={camera.x * 100}
                  max={100}
                  step={1}
                  unit="%"
                  onChange={(v) => effectEdit("camera", "x", v / 100)}
                />
                <Slider transaction={transaction}
                  label={t("垂直位置")}
                  defaultValue={47} value={camera.y * 100}
                  max={100}
                  step={1}
                  unit="%"
                  onChange={(v) => effectEdit("camera", "y", v / 100)}
                />
                <Slider transaction={transaction}
                  label={t("画面大小")}
                  defaultValue={29} value={camera.size * 100}
                  min={5}
                  max={100}
                  step={1}
                  unit="%"
                  onChange={(v) => effectEdit("camera", "size", v / 100)}
                />
                {camera.shape !== "circle" && (
                  <Slider transaction={transaction}
                    label={t("圆角")}
                    defaultValue={defaults.camera.roundness} value={camera.roundness}
                    onChange={(v) => effectEdit("camera", "roundness", v)}
                  />
                )}
                <Slider transaction={transaction}
                  label={t("不透明度")} defaultValue={100}
                  value={camera.opacity * 100}
                  max={100}
                  step={1}
                  unit="%"
                  onChange={(v) => effectEdit("camera", "opacity", v / 100)}
                />
                <Toggle
                  label={t("镜像画面")}
                  value={camera.mirrored}
                  onChange={(v) => effectEdit("camera", "mirrored", v)}
                />
                <Slider transaction={transaction} label={t("缩放时大小")} min={0.3} max={1.5} step={0.05} unit="×" defaultValue={defaults.camera.scaleDuringZoom} value={camera.scaleDuringZoom}
                  onChange={(v) => effectEdit("camera", "scaleDuringZoom", v)} />
              </InspectorSection>
              <InspectorSection title={t("边框与内容")} defaultOpen={false}>
                <Slider transaction={transaction} label={t("描边宽度")} min={0} max={18} step={0.5} defaultValue={defaults.camera.borderWidth} value={camera.borderWidth ?? 0}
                  onChange={(v) => effectEdit("camera", "borderWidth", v)} />
                <Slider transaction={transaction} label={t("阴影")} defaultValue={defaults.camera.shadowStrength} value={camera.shadowStrength ?? 0}
                  onChange={(v) => effectEdit("camera", "shadowStrength", v)} />
                <Slider transaction={transaction} label={t("内容水平位置")} defaultValue={defaults.camera.contentX} value={camera.contentX ?? 0.5}
                  onChange={(v) => effectEdit("camera", "contentX", v)} />
                <Slider transaction={transaction} label={t("内容垂直位置")} defaultValue={defaults.camera.contentY} value={camera.contentY ?? 0.5}
                  onChange={(v) => effectEdit("camera", "contentY", v)} />
                <Slider transaction={transaction} label={t("内容缩放")} min={1} max={4} step={0.05} unit="×" defaultValue={defaults.camera.contentScale} value={camera.contentScale ?? 1}
                  onChange={(v) => effectEdit("camera", "contentScale", v)} />
                {!needsSource && <Slider transaction={transaction}
                  label={t("源素材摄像头偏移")} defaultValue={0}
                  min={-10}
                  max={10}
                  step={0.05}
                  unit="s"
                  value={camera.startOffset}
                  onChange={(v) => effectEdit("camera", "startOffset", v)}
                />}
              </InspectorSection>
              <InspectorSection title={t("摄像头运镜")} defaultOpen={!!cameraMotion}>
              <button
                className="button full"
                onClick={() => {
                  const m = makeCameraMotion(now(), duration, camera);
                  edit((p) => {
                    placeCamera(p, resolveCanvasRatio(p.canvas, p.width, p.height));
                    p.cameraMotions = [...(p.cameraMotions || []), m];
                  });
                  setSelected(m.id);
                }}
              >
                <Plus size={14} />
                {t("添加摄像头运镜")}
              </button>
              <div className="effect-list">
                {project.cameraMotions?.map((m, i) => (
                  <button
                    key={m.id}
                    className={cameraMotion?.id === m.id ? "selected" : ""}
                    onClick={() => setSelected(m.id)}
                  >
                    {t("运镜 {index}", { index: i + 1 })}
                  </button>
                ))}
              </div>
              </InspectorSection>
            </>
          ) : (
            <>
              <p className="fine-print">
                {t("录制时启用摄像头，或导入视频作为独立摄像头轨道。")}
              </p>
              <button className="text-button" onClick={onOpenRecorder}>
                <Camera size={14} />
                {t("打开录制设置")}
              </button>
            </>
          )}
        </>
      )}
      {panel === "cameraMotion" && <InspectorSection title={t("摄像头运镜")} defaultOpen>
              {cameraMotion && (
                <>
                  <h3>{t("快捷预设")}</h3>
                  <PresetGrid
                    columns={2}
                    compact
                    ariaLabel={t("摄像头镜头预设")}
                    onSelect={(presetId) => {
                      const preset = CAMERA_MOTION_PRESETS.find((p) => p.id === presetId);
                      if (!preset) return;
                      edit((p) => {
                        const targetMotion = p.cameraMotions?.find((x) => x.id === cameraMotion.id);
                        if (targetMotion) Object.assign(targetMotion, preset.values);
                      });
                    }}
                    items={CAMERA_MOTION_PRESETS.map((preset) => ({
                      id: preset.id,
                      label: t(preset.label),
                      description: t(preset.description),
                    }))}
                  />
                  {(["x", "y", "size", "roundness", "opacity"] as const).map(
                    (key, i) => (
                      <Slider transaction={transaction}
                        key={key}
                        label={
                          [
                            t("目标水平位置"),
                            t("目标垂直位置"),
                            t("目标大小"),
                            t("目标圆角"),
                            t("目标不透明度"),
                          ][i]
                        }
                        min={key === "size" ? 0.05 : 0}
                        defaultValue={[.86,.82,.35,defaults.camera.roundness,1][i]} value={cameraMotion[key]}
                        onChange={(v) => cameraMotionEdit(cameraMotion.id, (m) => { m[key] = v; })}
                      />
                    ),
                  )}
                  <SelectField
                    label={t("目标形状")}
                    value={cameraMotion.shape}
                    onChange={(value) => cameraMotionEdit(cameraMotion.id, (m) => { m.shape = value; })}
                    options={[...CAMERA_SHAPES, { id: "fullscreen", name: "全屏" }].map((s) => ({
                      value: s.id,
                      label: t(s.name),
                    }))}
                  />
                  <Slider transaction={transaction} label={t("进入过渡")} min={0} max={3} step={0.05} unit="s" defaultValue={.7} value={cameraMotion.transition}
                    onChange={(v) => cameraMotionEdit(cameraMotion.id, (m) => { m.transition = v; delete m.preferredLeadInDuration; })} />
                  <Slider transaction={transaction} label={t("回归过渡")} min={0} max={3} step={0.05} unit="s" defaultValue={.7} value={cameraMotion.returnDuration}
                    onChange={(v) => cameraMotionEdit(cameraMotion.id, (m) => { m.returnDuration = v; delete m.preferredReturnDuration; })} />
                  <EasingControls easing={cameraMotion.easing} curve={cameraMotion.customCurve}
                    onChange={(easing, customCurve) => cameraMotionEdit(cameraMotion.id, (m) => { Object.assign(m, { easing, customCurve }); })} />
                  <Slider transaction={transaction}
                    label={t("开始时间")}
                    max={duration}
                    step={0.1}
                    unit="s"
                    defaultValue={0} value={cameraMotion.start}
                    onChange={(v) =>
                      edit((p) => {
                        const m = p.cameraMotions?.find(
                          (x) => x.id === cameraMotion.id,
                        );
                        if (m) m.start = v;
                      })
                    }
                  />
                  <Slider transaction={transaction}
                    label={t("保持时长")}
                    min={0.1}
                    max={Math.max(0.1, duration - cameraMotion.start)}
                    step={0.1}
                    unit="s"
                    defaultValue={Math.min(3,Math.max(.1,duration-cameraMotion.start))} value={cameraMotion.duration}
                    onChange={(v) =>
                      edit((p) => {
                        const m = p.cameraMotions?.find(
                          (x) => x.id === cameraMotion.id,
                        );
                        if (m) m.duration = v;
                      })
                    }
                  />
                  <button
                    className="text-button danger"
                    onClick={() =>
                      edit((p) => {
                        p.cameraMotions = p.cameraMotions?.filter(
                          (m) => m.id !== cameraMotion.id,
                        );
                      })
                    }
                  >
                    <Trash2 size={14} />
                    {t("删除此运镜")}
                  </button>
                </>
              )}
      </InspectorSection>}
      {panel === "cursor" && (
        <>
          <InspectorSection title={t("快捷预设")} defaultOpen>
            <PresetGrid
              columns={2}
              compact
              ariaLabel={t("光标风格预设")}
              activeId={
                !cursor.visible
                  ? "hidden"
                  : cursor.style === "touch-glass"
                    ? "touch"
                    : cursor.style === AUTOMATIC_CURSOR && cursorMotion === "rapid"
                      ? "tutorial"
                      : cursor.style === "arrow" && cursorMotion === "smooth"
                        ? "cinema"
                        : null
              }
              onSelect={(id) => {
                const preset = CURSOR_PRESETS.find((p) => p.id === id);
                if (!preset) return;
                edit((p) => {
                  if (preset.motion) p.motion = { ...motionOf(p), cursor: preset.motion };
                  if (!target) return;
                  for (const [k, v] of Object.entries(preset.cursor)) {
                    editInspectorField(p, target, "cursor", k, v);
                  }
                });
              }}
              items={CURSOR_PRESETS.map((preset) => ({
                id: preset.id,
                label: t(preset.label),
                description: t(preset.description),
              }))}
            />
          </InspectorSection>
          <InspectorSection title={t("光标样式")} defaultOpen>
          <div className="cursor-style-grid" role="radiogroup" aria-label={t("光标样式")}>
            {(() => {
              const selected = cursor.visible && cursor.style === AUTOMATIC_CURSOR;
              return (
                <button type="button" role="radio" aria-checked={selected} className={selected ? "selected" : ""}
                  title={t("跟随录制时的系统光标")} aria-label={t("系统")}
                  onClick={() => edit((p) => { if (target) { editInspectorField(p, target, "cursor", "style", AUTOMATIC_CURSOR); editInspectorField(p, target, "cursor", "visible", true); } })}>
                  <CursorGlyph style={cursorStyleDefinition("arrow")} size={30} />
                  <span>{t("系统")}</span>
                </button>
              );
            })()}
            {CURSOR_STYLES.map((style) => {
              const selected = cursor.visible && (cursor.style || DEFAULT_CURSOR_STYLE) === style.id;
              return (
                <button key={style.id} type="button" role="radio" aria-checked={selected} className={selected ? "selected" : ""}
                  title={t(style.name)} aria-label={t(style.name)}
                  onClick={() => edit((p) => { if (target) { editInspectorField(p, target, "cursor", "style", style.id); editInspectorField(p, target, "cursor", "visible", true); } })}>
                  <CursorGlyph style={style} size={30} />
                  <span>{t(style.name)}</span>
                </button>
              );
            })}
            <button type="button" role="radio" aria-checked={!cursor.visible} className={!cursor.visible ? "selected" : ""}
              title={t("始终隐藏")} aria-label={t("始终隐藏")} onClick={() => effectEdit("cursor", "visible", false)}>
              <EyeOff size={20} />
              <span>{t("始终隐藏")}</span>
            </button>
          </div>
          {(cursor.style === "touch-dot" || cursor.style === "touch-glass") && <>
            <ColorField label={t("光标颜色")} value={cursor.color || "#E5EDF2"} defaultValue="#E5EDF2"
              onChange={value => effectEdit("cursor", "color", value)}
              onCommit={value => effectEdit("cursor", "color", value)} />
            <Slider transaction={transaction} label={t("光标不透明度")} min={0} max={1} step={0.01} defaultValue={.55} value={cursor.opacity ?? 0.55} onChange={value => effectEdit("cursor", "opacity", value)} />
            {cursor.style === "touch-glass" && <Slider transaction={transaction} label={t("磨砂强度")} min={0} max={24} step={0.01} defaultValue={8} value={cursor.frost ?? 8} onChange={value => effectEdit("cursor", "frost", value)} />}
          </>}
          {/* macOS sizes the cursor as a multiple of its 44-pixel arrow at a
              1080-pixel short side; the arrow fills 26.5 of 32 sprite units. */}
          <Slider transaction={transaction}
            label={t("光标大小")}
            defaultValue={1.25}
            min={0.25}
            max={6}
            step={0.05}
            value={(cursor.size * 26.5) / (44 * 32)}
            unit="×"
            onChange={(v) => effectEdit("cursor", "size", (v * 44 * 32) / 26.5)}
          />
          </InspectorSection>
          <InspectorSection title={t("运动与隐藏")} defaultOpen>
          <SegmentedField
            label={t("光标运动")}
            value={cursor.smoothing !== false ? cursorMotion : "none"}
            defaultValue="smooth"
            onChange={(id) =>
              edit((p) => {
                p.motion = { ...motionOf(p), cursor: id };
                if (target) editInspectorField(p, target, "cursor", "smoothing", true);
              })
            }
            options={CURSOR_MOTIONS.map((m) => ({ value: m.id, label: t(m.name) }))}
          />
          {cursor.smoothing !== false && cursorMotion === "smooth" && (
            <>
              <Slider transaction={transaction} label={t("弹簧质量")} defaultValue={2.8} min={0.2} max={8} step={0.1} value={motionSettings.cursorSpringMass ?? 2.8}
                onChange={(v) => edit((p) => { p.motion = { ...motionOf(p), cursorSpringMass: v }; })} />
              <Slider transaction={transaction} label={t("弹簧刚度")} defaultValue={450} min={40} max={1200} step={10} value={motionSettings.cursorSpringStiffness ?? 450}
                onChange={(v) => edit((p) => { p.motion = { ...motionOf(p), cursorSpringStiffness: v }; })} />
              <Slider transaction={transaction} label={t("弹簧阻尼")} defaultValue={66} min={4} max={220} step={1} value={motionSettings.cursorSpringDamping ?? 66}
                onChange={(v) => edit((p) => { p.motion = { ...motionOf(p), cursorSpringDamping: v }; })} />
            </>
          )}
          {cursor.smoothing !== false && cursorMotion !== "none" && (
            <SelectField
              label={t("移动倾斜")}
              value={String(cursor.tilt || 0)}
              defaultValue="0"
              onChange={(v) => effectEdit("cursor", "tilt", Number(v))}
              options={TILT_LEVELS.map((level) => ({
                value: String(level),
                label: level ? `${level * 100}%` : t("关"),
              }))}
            />
          )}
          <Toggle
            label={t("闲置时隐藏")}
            value={cursor.hideWhenIdle}
            onChange={(v) => effectEdit("cursor", "hideWhenIdle", v)}
          />
          {cursor.hideWhenIdle && (
            <Slider transaction={transaction}
              label={t("隐藏延迟")}
              min={0.2}
              max={8}
              step={0.1}
              unit="s"
              defaultValue={defaults.cursor.idleDelay} value={cursor.idleDelay}
              onChange={(v) => effectEdit("cursor", "idleDelay", v)}
            />
          )}
          </InspectorSection>
          <InspectorSection title={t("点击效果")} defaultOpen>
          <SelectField
            label={t("点击效果样式")}
            value={cursor.clickEffect ? (cursor.clickStyle || "ripple") : "none"}
            defaultValue="ripple"
            onChange={(val) => {
              if (val === "none") {
                effectEdit("cursor", "clickEffect", false);
              } else {
                edit((p) => {
                  if (target) {
                    editInspectorField(p, target, "cursor", "clickStyle", val);
                    editInspectorField(p, target, "cursor", "clickEffect", true);
                  }
                });
              }
            }}
            options={[
              ...CLICK_STYLES.map((style) => ({ value: style.id, label: t(style.name) })),
              { value: "none", label: t("无") },
            ]}
          />
          {cursor.clickEffect && (
            <>
              <Slider transaction={transaction} label={t("效果透明度")} defaultValue={DEFAULT_CLICK_ALPHA} min={0.1} max={1} step={0.01} value={cursor.clickAlpha ?? DEFAULT_CLICK_ALPHA}
                onChange={(v) => effectEdit("cursor", "clickAlpha", v)} />
              <Slider transaction={transaction} label={t("效果范围")} defaultValue={1} min={0.5} max={2} step={0.05} unit="×" value={cursor.clickScale ?? 1}
                onChange={(v) => effectEdit("cursor", "clickScale", v)} />
            </>
          )}
          <ColorField
            label={t("点击颜色")}
            value={cursor.clickColor}
            defaultValue={defaults.cursor.clickColor}
            onChange={(value) => (editLive ? (fn: (p: Project) => void) => editLive(fn, false) : edit)((p) => { if (target) editInspectorField(p, target, "cursor", "clickColor", value); })}
            onCommit={(value) => (editLive ? (fn: (p: Project) => void) => editLive(fn, true) : edit)((p) => { if (target) editInspectorField(p, target, "cursor", "clickColor", value); })}
          />
          <Slider transaction={transaction}
            label={t("轨迹偏移")} defaultValue={0}
            min={-2}
            max={2}
            step={0.01}
            unit="s"
            value={cursor.timeOffset}
            onChange={(v) => effectEdit("cursor", "timeOffset", v)}
          />
          {!project.pointerEvents?.length && (
            <p className="fine-print">
              {t("此素材没有独立光标轨迹。使用 DogSC 录制的视频会保存光标事件；这些设置不改变已烧录在画面中的光标。")}
            </p>
          )}
          </InspectorSection>
          <button className="button full" onClick={onOpenKeyDisplay}>{t("按键与鼠标浮窗")}</button>

        </>
      )}
          {panel==="music" && music && (
            <InspectorSection title={t("音乐片段")} badge={music.name} defaultOpen>
              <Toggle label={t("静音")} value={music.muted} onChange={(v) => updateMusic({ muted: v })} />
              <Slider transaction={transaction} label={t("音量")} defaultValue={100} min={0} max={200} step={1} unit="%" value={music.volume * 100}
                onChange={(v) => updateMusic({ volume: v / 100 })} />
              <Slider transaction={transaction} label={t("淡入")} defaultValue={0} min={0} max={Math.min(10, music.duration)} step={0.1} unit="s" value={music.fadeIn}
                onChange={(v) => updateMusic({ fadeIn: v })} />
              <Slider transaction={transaction} label={t("淡出")} defaultValue={0} min={0} max={Math.min(10, music.duration)} step={0.1} unit="s" value={music.fadeOut}
                onChange={(v) => updateMusic({ fadeOut: v })} />
              <Slider transaction={transaction} label={t("开始时间")} min={0} max={Math.max(totalDuration(project), music.start) + 30} step={0.1} unit="s" defaultValue={0} value={music.start}
                onChange={(v) => updateMusic({ start: v })} />
              <Slider transaction={transaction} label={t("持续时长")} min={0.1} max={Math.max(0.1, music.sourceDuration - music.sourceStart)} step={0.1} unit="s" defaultValue={Math.max(.1,music.sourceDuration-music.sourceStart)} value={music.duration}
                onChange={(v) => updateMusic({ duration: v })} />
              <Slider transaction={transaction} label={t("素材入点")} defaultValue={0} min={0} max={Math.max(0, music.sourceDuration - 0.1)} step={0.1} unit="s" value={music.sourceStart}
                onChange={(v) => updateMusic({ sourceStart: v, duration: Math.min(music.duration, music.sourceDuration - v) })} />
              <button className="text-button danger" onClick={() => edit((p) => { p.music = (p.music || []).filter(item => item.id !== music.id); })}>
                {t("删除音乐片段")}
              </button>
            </InspectorSection>
          )}
      {panel === "keys" && <>
          {(() => {
            const hud = keystrokeHudOf(project);
            const totalKeys = resolveKeystrokes(project).length;
            const updateHud = (patch: Partial<KeystrokeHudSettings>) => {
              edit((p) => {
                p.keystrokeHud = { ...keystrokeHudOf(p), ...patch };
              });
            };
            return (
              <InspectorSection
                title={t("按键与鼠标浮窗")}
                badge={totalKeys ? undefined : t("没有录制事件")}
                enabled={hud.enabled}
                onEnabledChange={(enabled) => updateHud({ enabled })}
                defaultOpen
              >
                <PresetGrid
                  columns={2}
                  compact
                  ariaLabel={t("按键浮窗风格")}
                  activeId={hud.style}
                  onSelect={(style) =>
                    updateHud({
                      style,
                      enabled: true,
                      showMouse: style === "screencast" ? true : hud.showMouse,
                    })
                  }
                  items={KEYSTROKE_PRESETS.map((p) => ({
                    id: p.id,
                    label: t(p.label),
                    description: t(p.description),
                  }))}
                />
                <SelectField
                  label={t("显示位置")}
                  value={hud.position}
                  defaultValue="bottom-left"
                  onChange={(position) => updateHud({ position: position as KeystrokeHudPosition })}
                  options={[
                    { value: "bottom-left", label: t("左下角") },
                    { value: "bottom-right", label: t("右下角") },
                    { value: "bottom-center", label: t("底部居中") },
                    { value: "top-left", label: t("左上角") },
                    { value: "top-right", label: t("右上角") },
                  ]}
                />
                <SelectField
                  label={t("按键过滤")}
                  value={hud.filter}
                  defaultValue="shortcuts-and-mouse"
                  onChange={(filter) => updateHud({ filter: filter as KeystrokeFilter })}
                  options={[
                    { value: "shortcuts-and-mouse", label: t("快捷键与鼠标") },
                    { value: "shortcuts-only", label: t("仅组合快捷键") },
                    { value: "all", label: t("全部按键与鼠标") },
                  ]}
                />
                <Toggle
                  label={t("显示线框鼠标图标")}
                  value={hud.showMouse}
                  onChange={(showMouse) => updateHud({ showMouse })}
                />
                <Slider transaction={transaction}
                  label={t("历史条数")}
                  min={1}
                  max={5}
                  step={1}
                  defaultValue={3}
                  value={hud.maxLines}
                  onChange={(maxLines) => updateHud({ maxLines })}
                />
                <Slider transaction={transaction}
                  label={t("停留时长")}
                  min={0.5}
                  max={4}
                  step={0.1}
                  unit="s"
                  defaultValue={1.6}
                  value={hud.holdDuration}
                  onChange={(holdDuration) => updateHud({ holdDuration })}
                />
                <Slider transaction={transaction}
                  label={t("浮窗缩放")}
                  min={0.6}
                  max={2}
                  step={0.05}
                  unit="×"
                  defaultValue={1}
                  value={hud.scale}
                  onChange={(scale) => updateHud({ scale })}
                />
                <Slider transaction={transaction}
                  label={t("不透明度")}
                  min={0.25}
                  max={1}
                  step={0.02}
                  defaultValue={0.94}
                  value={hud.opacity}
                  onChange={(opacity) => updateHud({ opacity })}
                />
                <p className="fine-print">{keystrokeEmptyHint()}</p>
              </InspectorSection>
            );
          })()}
      </>}
      {panel === "sound" && (
        <>
          <InspectorSection title={t("混音预设")} defaultOpen>
            <PresetGrid
              columns={3}
              compact
              ariaLabel={t("声音混音预设")}
              activeId={
                audio.systemMuted && audio.microphoneMuted
                  ? "silent"
                  : !audio.systemMuted && !audio.microphoneMuted && Math.abs(audio.systemVolume - 0.6) < 0.08 && audio.microphoneVolume > 1.05
                    ? "voice"
                    : !audio.systemMuted && !audio.microphoneMuted && Math.abs(audio.systemVolume - 1) < 0.05 && Math.abs(audio.microphoneVolume - 1) < 0.05
                      ? "balanced"
                      : null
              }
              onSelect={(id) => {
                const preset = SOUND_PRESETS.find((p) => p.id === id);
                if (!preset) return;
                edit((p) => {
                  if (!target) return;
                  for (const [k, v] of Object.entries(preset.values)) {
                    editInspectorField(p, target, "audio", k, v);
                  }
                });
              }}
              items={SOUND_PRESETS.map((preset) => ({
                id: preset.id,
                label: t(preset.label),
                description: t(preset.description),
              }))}
            />
          </InspectorSection>
          {!!project.music?.length && <InspectorSection title={t("背景音乐")} defaultOpen>
            {project.music.map(m=><button key={m.id} className="button full" onClick={()=>onPick?.("music",m.id)}>{m.name}</button>)}
          </InspectorSection>}
          <InspectorSection title={t("系统 / 视频声音")} defaultOpen>
          <Toggle
            label={t("静音")}
            value={audio.systemMuted}
            onChange={(v) => effectEdit("audio", "systemMuted", v)}
          />
          <Slider transaction={transaction}
            label={t("音量")} defaultValue={100}
            max={200}
            step={1}
            value={audio.systemVolume * 100}
            unit="%"
            onChange={(v) => effectEdit("audio", "systemVolume", v / 100)}
          />
          </InspectorSection>
          <InspectorSection title={t("麦克风")} defaultOpen>
          <button disabled={needsSource}
            className="button full"
            onClick={async () => {
              try {
                const path = await pickAsset([
                  "wav",
                  "m4a",
                  "mp3",
                  "aac",
                  "ogg",
                ]);
                if (path) effectEdit("audio", "microphonePath", path);
              } catch (e) {
                onError(e);
              }
            }}
          >
            <Plus size={14} />
            {audio.microphonePath ? t("替换麦克风素材") : t("导入独立音频")}
          </button>
          {audio.microphonePath && (
            <p className="asset-name">
              {audio.microphonePath.split(/[\\/]/).pop()}
            </p>
          )}
          <Toggle
            label={t("麦克风静音")}
            value={audio.microphoneMuted}
            onChange={(v) => effectEdit("audio", "microphoneMuted", v)}
          />
          <Slider transaction={transaction}
            label={t("麦克风音量")} defaultValue={100}
            max={200}
            step={1}
            value={audio.microphoneVolume * 100}
            unit="%"
            onChange={(v) => effectEdit("audio", "microphoneVolume", v / 100)}
          />
          {!needsSource && <Slider transaction={transaction}
            label={t("源素材音频偏移")} defaultValue={0}
            min={-10}
            max={10}
            step={0.05}
            unit="s"
            value={audio.microphoneOffset}
            onChange={(v) => effectEdit("audio", "microphoneOffset", v)}
          />}
          <p className="fine-print">
            {t("各音轨随时间线同步剪切与变速，音量设置会应用于导出。录制文件中的已混合声音无法再次分离。")}
          </p>
          </InspectorSection>
        </>
      )}
      {panel === "screen3d" && (
        <>
          <button className="button full" onClick={addMotion}>
            <Plus size={15} />
            {t("添加屏幕 3D 片段")}
          </button>
          <div className="effect-list">
            {project.screenMotions?.map((m, i) => (
              <button
                key={m.id}
                className={motion?.id === m.id ? "selected" : ""}
                onClick={() => setSelected(m.id)}
              >
                3D {i + 1} · {m.start.toFixed(1)}s
              </button>
            ))}
          </div>
          {motion && (
            <>
              <h3>{t("快捷预设")}</h3>
              <PresetGrid
                columns={2}
                compact
                ariaLabel={t("3D 运镜预设")}
                activeId={
                  SCREEN_3D_PRESETS.find(
                    (preset) =>
                      Math.abs(motion.rotationX - preset.values.rotationX) < 1 &&
                      Math.abs(motion.rotationY - preset.values.rotationY) < 1 &&
                      Math.abs(motion.scale - preset.values.scale) < 0.03,
                  )?.id ?? null
                }
                onSelect={(presetId) => {
                  const preset = SCREEN_3D_PRESETS.find((p) => p.id === presetId);
                  if (!preset) return;
                  edit((p) => {
                    const targetMotion = p.screenMotions?.find((x) => x.id === motion.id);
                    if (targetMotion) Object.assign(targetMotion, preset.values);
                  });
                }}
                items={SCREEN_3D_PRESETS.map((preset) => ({
                  id: preset.id,
                  label: t(preset.label),
                  description: t(preset.description),
                }))}
              />
              <h3>{t("构图")}</h3>
              {(["x","y"] as const).map((key,i)=><Slider transaction={transaction} key={key} label={[t("水平位置"),t("垂直位置")][i]} defaultValue={.5} value={motion[key]} onChange={v=>updateArray("screenMotions",motion.id,key,v)}/>)}
              <Slider transaction={transaction}
                label={t("目标大小")} defaultValue={1}
                min={0.3}
                max={1.6}
                step={0.01}
                value={motion.scale}
                unit="×"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "scale", v)
                }
              />
              <h3>{t("空间姿态")}</h3>
              {(["rotationX", "rotationY", "rotationZ"] as const).map(
                (key, i) => (
                  <Slider transaction={transaction}
                    key={key}
                    label={[t("俯仰 X"), t("旋转 Y"), t("倾斜 Z")][i]} defaultValue={0}
                    min={-55}
                    max={55}
                    step={1}
                    unit="°"
                    value={motion[key]}
                    onChange={(v) =>
                      updateArray("screenMotions", motion.id, key, v)
                    }
                  />
                ),
              )}
              <Slider transaction={transaction}
                label={t("透视")}
                min={0.1}
                max={1.5}
                defaultValue={.65} value={motion.perspective}
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "perspective", v)
                }
              />
              <Slider transaction={transaction}
                label={t("开始时间")}
                max={duration}
                step={0.1}
                defaultValue={0} value={motion.start}
                unit="s"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "start", v)
                }
              />
              <Slider transaction={transaction}
                label={t("保持时长")}
                min={0.2}
                max={Math.max(0.2, duration - motion.start)}
                step={0.1}
                defaultValue={Math.min(3,Math.max(.2,duration-motion.start))} value={motion.duration}
                unit="s"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "duration", v)
                }
              />
              <Slider transaction={transaction}
                label={t("进入过渡")}
                min={0}
                max={2}
                step={0.1}
                defaultValue={.7} value={motion.transition}
                unit="s"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "transition", v)
                }
              />
              <Slider transaction={transaction}
                label={t("回归过渡")}
                min={0}
                max={2}
                step={0.1}
                defaultValue={.7} value={motion.returnDuration}
                unit="s"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "returnDuration", v)
                }
              />
              <EasingControls
                easing={motion.easing}
                curve={motion.customCurve}
                onChange={(easing, customCurve) =>
                  edit((p) => {
                    const m = p.screenMotions?.find((x) => x.id === motion.id);
                    if (m) Object.assign(m, { easing, customCurve });
                  })
                }
              />
              <FocusControls
                value={motion.focusEffect}
                onChange={(value) =>
                  edit((p) => {
                    const m = p.screenMotions?.find((x) => x.id === motion.id);
                    if (m) m.focusEffect = value;
                  })
                }
              />
              <button
                className="text-button danger"
                onClick={() =>
                  edit((p) => {
                    p.screenMotions = p.screenMotions?.filter(
                      (m) => m.id !== motion.id,
                    );
                  })
                }
              >
                <Trash2 size={14} />
                {t("删除片段")}
              </button>
            </>
          )}
        </>
      )}
      {panel === "sticker" && (
        <>
          <button className="button full" onClick={addSticker}>
            <ImagePlus size={15} />
            {t("添加图片贴图")}
          </button>
          <div className="effect-list">
            {project.stickers?.map((s, i) => (
              <button
                key={s.id}
                className={sticker?.id === s.id ? "selected" : ""}
                onClick={() => setSelected(s.id)}
              >
                {t("贴图 {index}", { index: i + 1 })}
              </button>
            ))}
          </div>
          {sticker && (
            <>
              {sticker.mediaSourceId ? <>
                <h3>{project.sources?.find(s=>s.id===sticker.mediaSourceId)?.name}</h3>
                <Slider transaction={transaction} label={t("素材起点")} min={0} max={project.sources?.find(s=>s.id===sticker.mediaSourceId)?.duration||1}
                  step={0.01} value={sticker.mediaSourceStart||0} onChange={v=>updateMediaTiming("mediaSourceStart",v)} />
                {!sticker.mediaFrozen && <><Slider transaction={transaction} label={t("播放速度")} min={0.1} max={Math.max(8,sticker.mediaRate||1)} step={0.05} defaultValue={1} value={sticker.mediaRate||1}
                  onChange={v=>updateMediaTiming("mediaRate",v)} />
                {sourceHasSound(project,sticker.mediaSourceId) && <><Toggle label={t("静音")} value={sticker.mediaMuted!==false} onChange={v=>updateArray("stickers",sticker.id,"mediaMuted",v)} />
                {sticker.mediaMuted===false && <Slider transaction={transaction} label={t("音量")} min={0} max={2} defaultValue={1} value={sticker.mediaVolume??1}
                  onChange={v=>updateArray("stickers",sticker.id,"mediaVolume",v)} />}</>}</>}
              </> : <div className="sticker-sample">
                <img src={convertFileSrc(sticker.sourcePath)} alt={t("贴图素材")} />
              </div>}
              <SelectField label={t("快速布局")} value="" placeholder={t("选择布局")}
                options={[["center",t("居中")],["left",t("左半屏")],["right",t("右半屏")],["cornerLeft",t("左下角")],["cornerRight",t("右下角")]].map(([value,label])=>({value,label}))}
                onChange={value=>edit(p=>{const item=p.stickers?.find(x=>x.id===sticker.id);if(item)overlayLayout(p,item,value)})}/>
              {(["x", "y", "width"] as const).map((key, i) => (
                <Slider transaction={transaction}
                  key={key}
                  label={[t("水平位置"), t("垂直位置"), t("宽度"), t("不透明度")][i]}
                  defaultValue={[.5,.5,.38,1][i]}
                  min={key === "width" ? 0.01 : -1} max={key==="width"?5:2}
                  value={sticker[key]}
                  onChange={(v) => updateArray("stickers", sticker.id, key, v)}
                />
              ))}
              <Slider transaction={transaction}
                label={t("旋转")} defaultValue={0}
                min={-180}
                max={180}
                step={1}
                unit="°"
                value={sticker.rotation}
                onChange={(v) =>
                  updateArray("stickers", sticker.id, "rotation", v)
                }
              />
              <MediaCropControls value={sticker.crop} onChange={crop=>edit(p=>{const s=p.stickers?.find(v=>v.id===sticker.id);if(s)s.crop=crop;})}/>
              <button className="button full" onClick={()=>edit(p=>{const s=p.stickers?.find(v=>v.id===sticker.id);if(s){Object.assign(s,{x:.5,y:.5,width:.38,rotation:0,opacity:1});delete s.crop;}})}>{t("复位素材变换")}</button>
              <MediaStyleFields value={sticker} update={(patch,commit=true)=>{
                const fn=(p:Project)=>{const item=p.stickers?.find(x=>x.id===sticker.id);if(item)Object.assign(item,patch)};
                if(editLive)editLive(fn,commit);else edit(fn);
              }}/>
              <h3>{t("背景处理")}</h3>
              <Slider transaction={transaction} label={t("背景压暗")} min={0} max={100} step={0.01} unit="%" defaultValue={0} value={(sticker.backdropDimming ?? 0) * 100}
                onChange={v => updateArray("stickers", sticker.id, "backdropDimming", v / 100)} />
              <Slider transaction={transaction} label={t("背景模糊")} min={0} max={80} step={1} defaultValue={20} value={sticker.backdropBlur}
                onChange={(v) => updateArray("stickers", sticker.id, "backdropBlur", v)} />
              <Toggle label={t("同时模糊摄像头")} value={!!sticker.backdropBlurIncludesCamera}
                onChange={(v) => updateArray("stickers", sticker.id, "backdropBlurIncludesCamera", v)} />
              <Toggle label={t("隐藏录屏画面")} value={!!sticker.hidesScreen}
                onChange={(v) => updateArray("stickers", sticker.id, "hidesScreen", v)} />
              <Toggle label={t("隐藏摄像头")} value={!!sticker.hidesCamera}
                onChange={(v) => updateArray("stickers", sticker.id, "hidesCamera", v)} />
              <Slider transaction={transaction}
                label={t("开始时间")}
                max={Math.max(totalDuration(project), sticker.start) + 30}
                step={0.1}
                unit="s"
                defaultValue={0} value={sticker.start}
                onChange={(v) =>
                  updateArray("stickers", sticker.id, "start", v)
                }
              />
              <Slider transaction={transaction}
                label={t("持续时长")}
                min={0.2}
                max={Math.max(sticker.duration, totalDuration(project) - sticker.start) + 30}
                step={0.1}
                unit="s"
                defaultValue={Math.max(.2,totalDuration(project)-sticker.start)} value={sticker.duration}
                onChange={(v) =>
                  updateArray("stickers", sticker.id, "duration", v)
                }
              />
              <button
                className="text-button danger"
                onClick={() =>
                  edit((p) => {
                    p.stickers = p.stickers?.filter((s) => s.id !== sticker.id);
                  })
                }
              >
                <Trash2 size={14} />
                {t("删除贴图")}
              </button>
            </>
          )}
        </>
      )}
      {panel === "redaction" && (
        <>
          {redaction ? (
            <>
              <InspectorSection title={t("效果预设")} defaultOpen>
                <PresetGrid
                  columns={2}
                  compact
                  ariaLabel={t("遮罩与强调预设")}
                  activeId={redaction.style}
                  onSelect={(style) => updateArray("redactions", redaction.id, "style", style)}
                  items={REDACTION_PRESETS.map((preset) => ({
                    id: preset.id,
                    label: t(preset.label),
                    description: t(preset.description),
                  }))}
                />
              </InspectorSection>

              <InspectorSection
                title={t("形状与位置")}
                modified={
                  Math.abs(redaction.x - 0.35) > 0.005 ||
                  Math.abs(redaction.y - 0.39) > 0.005 ||
                  Math.abs(redaction.width - 0.3) > 0.005 ||
                  Math.abs(redaction.height - 0.22) > 0.005 ||
                  (redaction.shape || "rect") !== "rect" ||
                  (redaction.target || "fixed") !== "fixed"
                }
                onReset={() =>
                  edit((p) => {
                    const r = p.redactions?.find((v) => v.id === redaction.id);
                    if (r) {
                      Object.assign(r, {
                        x: 0.35,
                        y: 0.39,
                        width: 0.3,
                        height: 0.22,
                        intensity: 0.55,
                        shape: "rect",
                        target: "fixed",
                        followPlane: undefined,
                        cornerRadius: 0.08,
                        spotlightDimming: 0.22,
                      });
                    }
                  })
                }
                defaultOpen
              >
                <SegmentedField
                  value={redaction.shape || "rect"}
                  defaultValue="rect"
                  onChange={(shape) =>
                    edit((p) => {
                      const r = p.redactions?.find((v) => v.id === redaction.id);
                      if (r) r.shape = shape as "rect" | "circle" | "ellipse" | "pill";
                    })
                  }
                  options={[
                    { value: "circle", label: t("圆形") },
                    { value: "ellipse", label: t("椭圆") },
                    { value: "rect", label: t("矩形") },
                    { value: "pill", label: t("胶囊") },
                  ]}
                />
                <SelectField
                  label={t("焦点跟随")}
                  value={redaction.followPlane ? "media" : redaction.target || "fixed"}
                  defaultValue="fixed"
                  onChange={(targetMode) => {
                    if(targetMode==="media" && !planeAt(project,now())) {
                      onError(t("请将播放头移到要跟随的主画面片段"));
                      return;
                    }
                    edit((p) => {
                      const r = p.redactions?.find((v) => v.id === redaction.id);
                      if (r) {
                        setMaskFollow(p,r,now(),targetMode==="media");
                        if(targetMode==="pointer")r.target="pointer";
                      }
                    });
                  }}
                  options={[
                    { value: "fixed", label: t("固定位置") },
                    { value: "media", label: t("跟随主画面素材") },
                    { value: "pointer", label: t("鼠标光标") },
                  ]}
                />
                {redaction.followPlane && <p className="fine-print">{t("位置数值基于绑定帧。旋转时按外接框调整，请逐段检查隐私遮挡。")}</p>}
                {(redaction.target || "fixed") === "fixed" && (
                  <Vec2Field
                    label={t("焦点位置")}
                    prefixX="X"
                    prefixY="Y"
                    format="percent"
                    displayScale={100}
                    min={0}
                    max={1}
                    step={0.01}
                    decimals={1}
                    value={{
                      x: redaction.x + redaction.width / 2,
                      y: redaction.y + redaction.height / 2,
                    }}
                    defaultValue={{ x: 0.5, y: 0.5 }}
                    showPad
                    onChange={(pt) =>
                      edit((p) => {
                        const r = p.redactions?.find((v) => v.id === redaction.id);
                        if (!r) return;
                        r.x = Math.max(0, Math.min(1 - r.width, pt.x - r.width / 2));
                        r.y = Math.max(0, Math.min(1 - r.height, pt.y - r.height / 2));
                      })
                    }
                  />
                )}
                {(redaction.shape || "rect") === "circle" ? (
                  <Slider transaction={transaction}
                    label={t("区域大小")}
                    min={0.04}
                    max={0.95}
                    step={0.01}
                    defaultValue={0.28}
                    value={Math.min(redaction.width, redaction.height)}
                    onChange={(size) =>
                      edit((p) => {
                        const r = p.redactions?.find((v) => v.id === redaction.id);
                        if (!r) return;
                        const cx = r.x + r.width / 2;
                        const cy = r.y + r.height / 2;
                        const aspect = (p.width || 1920) / Math.max(1, p.height || 1080);
                        const rh = Math.max(0.04, Math.min(0.95, size));
                        const rw = Math.max(0.04, Math.min(0.95, rh / aspect));
                        r.width = rw;
                        r.height = rh;
                        r.x = Math.max(0, Math.min(1 - rw, cx - rw / 2));
                        r.y = Math.max(0, Math.min(1 - rh, cy - rh / 2));
                      })
                    }
                  />
                ) : (
                  <Vec2Field
                    label={t("区域尺寸")}
                    prefixX="W"
                    prefixY="H"
                    format="percent"
                    displayScale={100}
                    min={0.02}
                    max={1}
                    step={0.01}
                    decimals={1}
                    value={{ x: redaction.width, y: redaction.height }}
                    defaultValue={{ x: 0.3, y: 0.22 }}
                    onChange={(sz) =>
                      edit((p) => {
                        const r = p.redactions?.find((v) => v.id === redaction.id);
                        if (!r) return;
                        const cx = r.x + r.width / 2;
                        const cy = r.y + r.height / 2;
                        r.width = Math.max(0.02, Math.min(1, sz.x));
                        r.height = Math.max(0.02, Math.min(1, sz.y));
                        r.x = Math.max(0, Math.min(1 - r.width, cx - r.width / 2));
                        r.y = Math.max(0, Math.min(1 - r.height, cy - r.height / 2));
                      })
                    }
                  />
                )}
                {(redaction.style === "blur" || redaction.style === "mosaic" || redaction.style === "pixelate") && (
                  <Slider transaction={transaction}
                    label={redaction.style === "blur" ? t("虚化强度") : t("马赛克粒度")}
                    min={0}
                    max={1}
                    defaultValue={0.55}
                    value={redaction.intensity}
                    onChange={(v) => updateArray("redactions", redaction.id, "intensity", v)}
                  />
                )}
                {redaction.style === "magnifier" && (
                  <Slider transaction={transaction}
                    label={t("放大倍率")}
                    min={1.25}
                    max={4}
                    step={0.05}
                    unit="×"
                    defaultValue={2.5}
                    value={1.25 + 2.75 * Math.max(0, Math.min(1, redaction.intensity))}
                    onChange={(zoomVal) =>
                      updateArray(
                        "redactions",
                        redaction.id,
                        "intensity",
                        Math.max(0, Math.min(1, (zoomVal - 1.25) / 2.75)),
                      )
                    }
                  />
                )}
                {(redaction.shape || "rect") === "rect" && (
                  <Slider transaction={transaction}
                    label={t("圆角")}
                    min={0}
                    max={0.5}
                    defaultValue={0.08}
                    value={redaction.cornerRadius ?? 0}
                    onChange={(v) => updateArray("redactions", redaction.id, "cornerRadius", v)}
                  />
                )}
                {redaction.style === "spotlight" && (
                  <Slider transaction={transaction}
                    label={t("背景压暗")}
                    defaultValue={0.22}
                    value={redaction.spotlightDimming ?? 0.22}
                    onChange={(v) => updateArray("redactions", redaction.id, "spotlightDimming", v)}
                  />
                )}
              </InspectorSection>

              <InspectorSection title={t("过渡与时间")} defaultOpen={false}>
                <SegmentedField
                  label={t("过渡")}
                  value={redaction.transitionStyle || "none"}
                  onChange={(val) => updateArray("redactions", redaction.id, "transitionStyle", val)}
                  options={[
                    { value: "none", label: t("无") },
                    { value: "linear", label: t("线性") },
                    { value: "smooth", label: t("平滑") },
                  ]}
                />
                {(redaction.transitionStyle || "none") !== "none" && (
                  <>
                    <Slider transaction={transaction} label={t("进入时长")} min={0} max={2} step={0.05} unit="s" defaultValue={0.3} value={redaction.transitionIn}
                      onChange={(v) => updateArray("redactions", redaction.id, "transitionIn", v)} />
                    <Slider transaction={transaction} label={t("退出时长")} min={0} max={2} step={0.05} unit="s" defaultValue={0.3} value={redaction.transitionOut}
                      onChange={(v) => updateArray("redactions", redaction.id, "transitionOut", v)} />
                  </>
                )}
                <Slider transaction={transaction}
                  label={t("开始时间")}
                  max={duration}
                  step={0.1}
                  defaultValue={0}
                  value={redaction.start}
                  unit="s"
                  onChange={(v) => updateArray("redactions", redaction.id, "start", v)}
                />
                <Slider transaction={transaction}
                  label={t("持续时长")}
                  min={0.2}
                  max={Math.max(0.2, duration - redaction.start)}
                  step={0.1}
                  defaultValue={Math.max(0.2, duration - redaction.start)}
                  value={redaction.duration}
                  unit="s"
                  onChange={(v) => updateArray("redactions", redaction.id, "duration", v)}
                />
              </InspectorSection>

              <button
                className="text-button danger"
                onClick={() =>
                  edit((p) => {
                    p.redactions = p.redactions?.filter(
                      (r) => r.id !== redaction.id,
                    );
                  })
                }
              >
                <Trash2 size={14} />
                {t("删除区域")}
              </button>
            </>
          ) : (
            <button className="button full" onClick={addRedaction}>
              <Scan size={15} />
              {t("添加遮罩与强调")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
/** The macOS sticker presets. */
/** How the cursor follows the pointer (macOS 光标运动). */
const CURSOR_MOTIONS = [
  { id: "smooth", name: "平滑" },
  { id: "medium", name: "适中" },
  { id: "rapid", name: "快速" },
  { id: "none", name: "线性" },
] as const;
/** The macOS camera shapes. */
const CAMERA_SHAPES = [
  { id: "square", name: "方形" },
  { id: "circle", name: "圆形" },
  { id: "horizontal", name: "横向" },
  { id: "vertical", name: "纵向" },
  { id: "original", name: "原始比例" },
];
const EASING_NAMES: Record<Easing, string> = {
  linear: "线性",
  quadratic: "二次方缓动",
  cubic: "三次方缓动",
  quintic: "五次平滑",
  spring: "弹簧",
  custom: "自定义曲线",
};
/** The ease of a clip's transitions, powered by the unified CurveField editor. */
export function EasingControls({
  easing,
  curve,
  onChange,
}: {
  easing?: Easing;
  curve?: BezierCurve;
  onChange: (easing: Easing, curve: BezierCurve) => void;
}) {
  return (
    <CurveField
      easing={easing ?? "cubic"}
      curve={curve ?? CURVES.cubic}
      onChange={onChange}
    />
  );
}
export function FocusControls({
  value,
  onChange,
  title = "随行景深虚化",
}: {
  title?: string;
  toggleLabel?: string;
  value: FocusEffect | undefined;
  onChange: (f: FocusEffect | undefined) => void;
}) {
  const fallback: FocusEffect = {
    shape: "radial",
    target: "animation",
    x: 0.5,
    y: 0.5,
    size: 0.45,
    blur: 0.35,
    softness: 0.5,
    dimming: 0.18,
    angle: 0,
  };
  return (
    <InspectorSection
      title={t(title)}
      enabled={!!value}
      onEnabledChange={(v) => onChange(v ? fallback : undefined)}
      defaultOpen={!!value}
    >
      {value && (
        <>
          <SegmentedField
            value={value.shape}
            onChange={(shape) => onChange({ ...value, shape: shape as FocusEffect["shape"] })}
            options={[
              { value: "radial", label: t("圆形") },
              { value: "ellipse", label: t("椭圆") },
              { value: "rect", label: t("矩形") },
              { value: "pill", label: t("胶囊") },
              { value: "linear", label: t("条带") },
            ]}
          />
          <SelectField
            label={t("焦点跟随")}
            value={value.target}
            onChange={(target) => onChange({ ...value, target: target as FocusEffect["target"] })}
            options={[
              { value: "animation", label: t("运镜焦点") },
              { value: "pointer", label: t("鼠标光标") },
              { value: "fixed", label: t("固定位置") },
            ]}
          />
          {value.target === "fixed" && (
            <Vec2Field
              label={t("焦点位置")}
              prefixX="X"
              prefixY="Y"
              format="percent"
              displayScale={100}
              min={0}
              max={1}
              step={0.01}
              decimals={1}
              value={{ x: value.x, y: value.y }}
              defaultValue={{ x: fallback.x, y: fallback.y }}
              showPad
              onChange={(pt) => onChange({ ...value, x: pt.x, y: pt.y })}
            />
          )}
          <Slider
            label={t("清晰范围")}
            min={0.05}
            defaultValue={fallback.size}
            value={value.size}
            onChange={(v) => onChange({ ...value, size: v })}
          />
          <Slider
            label={t("模糊强度")}
            defaultValue={fallback.blur}
            value={value.blur}
            onChange={(v) => onChange({ ...value, blur: v })}
          />
          <Slider
            label={t("边缘柔和")}
            defaultValue={fallback.softness}
            value={value.softness}
            onChange={(v) => onChange({ ...value, softness: v })}
          />
          <Slider
            label={t("暗化")}
            defaultValue={fallback.dimming}
            value={value.dimming}
            onChange={(v) => onChange({ ...value, dimming: v })}
          />
          {value.shape !== "radial" && (
            <Slider
              label={t("角度")}
              defaultValue={0}
              min={-180}
              max={180}
              step={1}
              unit="°"
              value={value.angle}
              onChange={(v) => onChange({ ...value, angle: v })}
            />
          )}
        </>
      )}
    </InspectorSection>
  );
}
