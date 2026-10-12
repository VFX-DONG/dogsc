import { NumberSlider } from "./ui/NumberSlider";
import { ColorField } from "./ui/ColorField";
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
  uid,
  type Project,
  type ScreenMotion,
  type Sticker,
  type Redaction,
  type FocusEffect,
} from "./model";
import { sourceProject } from "./projectSources";
import { makeCameraMotion, makeRedaction, makeScreenMotion, makeSticker } from "./effectFactory";
import { CLICK_STYLES, CURSOR_STYLES, DEFAULT_CLICK_ALPHA, DEFAULT_CURSOR_STYLE, TILT_LEVELS } from "./cursorStyles";
import { CursorGlyph } from "./CursorSprite";
import { useEffect, useMemo, useState } from "react";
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

/** Shared numeric control: slider, typed value, label scrubbing and reset. */
export const Slider = NumberSlider;
function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="toggle-track" />
    </label>
  );
}
export default function EffectInspector({
  panel,
  project,
  edit,
  time,
  sourceId,
  getTime,
  onError,
  onOpenRecorder,
  selection,
  editLive,
}: {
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
  selection?: string;
}) {
  const now = () => getTime?.() ?? time ?? 0;
  const [selected, setSelected] = useState("");
  useEffect(() => {
    if (selection) setSelected(selection);
  }, [selection]);
  const duration = totalDuration(project);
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
  const effectEdit = (
    kind: "camera" | "cursor" | "intro" | "audio",
    key: string,
    value: unknown,
  ) =>
    edit((p) => {
      if (target) editInspectorField(p, target, kind, key, value);
    });
  const motion =
    project?.screenMotions?.find((m) => m.id === selected) ||
    project?.screenMotions?.at(-1);
  const sticker =
    project?.stickers?.find((m) => m.id === selected) ||
    project?.stickers?.at(-1);
  const redaction =
    project?.redactions?.find((m) => m.id === selected) ||
    project?.redactions?.at(-1);
  const cameraMotion =
    project?.cameraMotions?.find((m) => m.id === selected) ||
    project?.cameraMotions?.at(-1);
  async function pickAsset(extensions: string[]) {
    if (!isNative()) {
      onError(t("素材导入需要 Windows 桌面应用"));
      return null;
    }
    const path = await open({
      multiple: false,
      filters: [{ name: t("素材文件"), extensions }],
    });
    if (!path) return null;
    return invoke<string>("import_asset", { path });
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
  async function addSticker() {
    try {
      const path = await pickAsset(["png", "jpg", "jpeg", "webp"]);
      if (!path) return;
      const s = makeSticker(path, now(), duration, project?.stickers?.length || 0);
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
      p.redactions = [...(p.redactions || []), r];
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
    value: number | string,
  ) {
    edit((p) => {
      const item = p[kind]?.find((x) => x.id === id);
      if (item) Object.assign(item, { [key]: value });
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
          <Slider
            label={t("动画时长")}
            min={0.2}
            max={Math.min(5, duration)}
            step={0.1}
            value={intro.duration}
            unit="s"
            onChange={(v) => effectEdit("intro", "duration", v)}
          />
          <p className="fine-print">
            {t("开场动画作用于现有画面，不增加时间线时长。")}
          </p>
        </>
      )}
      {panel === "camera" && (
        <>
          <Toggle
            label={t("显示摄像头")}
            value={camera.enabled}
            onChange={(v) => effectEdit("camera", "enabled", v)}
          />
          <button className="button full" onClick={importCamera}>
            <Video size={15} />
            {camera.sourcePath ? t("替换摄像头素材") : t("导入摄像头视频")}
          </button>
          {camera.sourcePath ? (
            <>
              <p className="asset-name">
                {camera.sourcePath.split(/[\\/]/).pop()}
              </p>
              <h3>{t("画面形状")}</h3>
              <div className="segmented">
                {[
                  { id: "circle", name: "圆形" },
                  { id: "rounded", name: "圆角" },
                  { id: "square", name: "方形" },
                ].map((s) => (
                  <button
                    key={s.id}
                    className={camera.shape === s.id ? "selected" : ""}
                    onClick={() => effectEdit("camera", "shape", s.id)}
                  >
                    {t(s.name)}
                  </button>
                ))}
              </div>
              <h3>{t("位置与大小")}</h3>
              <Slider
                label={t("水平位置")}
                value={camera.x * 100}
                max={100}
                step={1}
                unit="%"
                onChange={(v) => effectEdit("camera", "x", v / 100)}
              />
              <Slider
                label={t("垂直位置")}
                value={camera.y * 100}
                max={100}
                step={1}
                unit="%"
                onChange={(v) => effectEdit("camera", "y", v / 100)}
              />
              <Slider
                label={t("画面大小")}
                value={camera.size * 100}
                min={5}
                max={60}
                step={1}
                unit="%"
                onChange={(v) => effectEdit("camera", "size", v / 100)}
              />
              {camera.shape !== "circle" && (
                <Slider
                  label={t("圆角")}
                  value={camera.roundness}
                  onChange={(v) => effectEdit("camera", "roundness", v)}
                />
              )}
              <Slider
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
              <h3>{t("时间同步")}</h3>
              <Slider
                label={t("素材偏移")} defaultValue={0}
                min={-10}
                max={10}
                step={0.05}
                unit="s"
                value={camera.startOffset}
                onChange={(v) => effectEdit("camera", "startOffset", v)}
              />
              <h3>{t("摄像头运镜")}</h3>
              <button
                className="button full"
                onClick={() => {
                  const m = makeCameraMotion(now(), duration, camera);
                  edit((p) => {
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
              {cameraMotion && (
                <>
                  {(["x", "y", "size", "roundness", "opacity"] as const).map(
                    (key, i) => (
                      <Slider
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
                        value={cameraMotion[key]}
                        onChange={(v) =>
                          edit((p) => {
                            const m = p.cameraMotions?.find(
                              (x) => x.id === cameraMotion.id,
                            );
                            if (m) m[key] = v;
                          })
                        }
                      />
                    ),
                  )}
                  <Slider
                    label={t("开始时间")}
                    max={duration}
                    step={0.1}
                    unit="s"
                    value={cameraMotion.start}
                    onChange={(v) =>
                      edit((p) => {
                        const m = p.cameraMotions?.find(
                          (x) => x.id === cameraMotion.id,
                        );
                        if (m) m.start = v;
                      })
                    }
                  />
                  <Slider
                    label={t("保持时长")}
                    min={0.1}
                    max={Math.max(0.1, duration - cameraMotion.start)}
                    step={0.1}
                    unit="s"
                    value={cameraMotion.duration}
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
                    {t("删除摄像头运镜")}
                  </button>
                </>
              )}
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
      {panel === "cursor" && (
        <>
          <h3>{t("光标样式")}</h3>
          <div className="cursor-style-grid" role="radiogroup" aria-label={t("光标样式")}>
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
          <Slider
            label={t("光标大小")}
            min={8}
            max={96}
            step={1}
            value={cursor.size}
            unit="px"
            onChange={(v) => effectEdit("cursor", "size", v)}
          />
          <Toggle
            label={t("平滑移动")}
            value={cursor.smoothing}
            onChange={(v) => effectEdit("cursor", "smoothing", v)}
          />
          <div className="property-label">{t("移动倾斜")}<span>{t("移动时光标随方向轻微倾斜")}</span></div>
          <div className="segmented cursor-tilt" role="radiogroup" aria-label={t("移动倾斜")}>
            {TILT_LEVELS.map((level) => (
              <button key={level} type="button" role="radio" aria-checked={(cursor.tilt || 0) === level}
                className={(cursor.tilt || 0) === level ? "selected" : ""} onClick={() => effectEdit("cursor", "tilt", level)}>
                {level ? `${level * 100}%` : t("关")}
              </button>
            ))}
          </div>
          <Toggle
            label={t("闲置时隐藏")}
            value={cursor.hideWhenIdle}
            onChange={(v) => effectEdit("cursor", "hideWhenIdle", v)}
          />
          {cursor.hideWhenIdle && (
            <Slider
              label={t("隐藏延迟")}
              min={0.2}
              max={8}
              step={0.1}
              unit="s"
              value={cursor.idleDelay}
              onChange={(v) => effectEdit("cursor", "idleDelay", v)}
            />
          )}
          <h3>{t("点击效果")}</h3>
          <div className="segmented click-style" role="radiogroup" aria-label={t("点击效果样式")}>
            {CLICK_STYLES.map((style) => {
              const selected = cursor.clickEffect && (cursor.clickStyle || "ripple") === style.id;
              return (
                <button key={style.id} type="button" role="radio" aria-checked={selected} className={selected ? "selected" : ""}
                  onClick={() => edit((p) => { if (target) { editInspectorField(p, target, "cursor", "clickStyle", style.id); editInspectorField(p, target, "cursor", "clickEffect", true); } })}>
                  {t(style.name)}
                </button>
              );
            })}
            <button type="button" role="radio" aria-checked={!cursor.clickEffect} className={!cursor.clickEffect ? "selected" : ""}
              onClick={() => effectEdit("cursor", "clickEffect", false)}>{t("无")}</button>
          </div>
          {cursor.clickEffect && (
            <>
              <Slider label={t("效果透明度")} defaultValue={DEFAULT_CLICK_ALPHA} min={0.1} max={1} step={0.01} value={cursor.clickAlpha ?? DEFAULT_CLICK_ALPHA}
                onChange={(v) => effectEdit("cursor", "clickAlpha", v)} />
              <Slider label={t("效果范围")} defaultValue={1} min={0.5} max={2} step={0.05} unit="×" value={cursor.clickScale ?? 1}
                onChange={(v) => effectEdit("cursor", "clickScale", v)} />
            </>
          )}
          <label className="color-row">
            {t("点击颜色")}
            <ColorField label={t("点击颜色")} value={cursor.clickColor}
              onLive={(value) => (editLive ? (fn: (p: Project) => void) => editLive(fn, false) : edit)((p) => { if (target) editInspectorField(p, target, "cursor", "clickColor", value); })}
              onCommit={(value) => (editLive ? (fn: (p: Project) => void) => editLive(fn, true) : edit)((p) => { if (target) editInspectorField(p, target, "cursor", "clickColor", value); })} />
          </label>
          <Slider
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
        </>
      )}
      {panel === "sound" && (
        <>
          {music && (
            <section className="music-clip-settings">
              <h3><Music size={14} />{t("音乐片段")}<span className="fine-print">{music.name}</span></h3>
              <Toggle label={t("静音")} value={music.muted} onChange={(v) => updateMusic({ muted: v })} />
              <Slider label={t("音量")} defaultValue={100} min={0} max={200} step={1} unit="%" value={music.volume * 100}
                onChange={(v) => updateMusic({ volume: v / 100 })} />
              <Slider label={t("淡入")} defaultValue={0} min={0} max={Math.min(10, music.duration)} step={0.1} unit="s" value={music.fadeIn}
                onChange={(v) => updateMusic({ fadeIn: v })} />
              <Slider label={t("淡出")} defaultValue={0} min={0} max={Math.min(10, music.duration)} step={0.1} unit="s" value={music.fadeOut}
                onChange={(v) => updateMusic({ fadeOut: v })} />
              <Slider label={t("开始时间")} min={0} max={Math.max(0, duration - 0.1)} step={0.1} unit="s" value={music.start}
                onChange={(v) => updateMusic({ start: v })} />
              <Slider label={t("持续时长")} min={0.1} max={Math.max(0.1, music.sourceDuration - music.sourceStart)} step={0.1} unit="s" value={music.duration}
                onChange={(v) => updateMusic({ duration: v })} />
              <Slider label={t("素材入点")} defaultValue={0} min={0} max={Math.max(0, music.sourceDuration - 0.1)} step={0.1} unit="s" value={music.sourceStart}
                onChange={(v) => updateMusic({ sourceStart: v, duration: Math.min(music.duration, music.sourceDuration - v) })} />
              <button className="text-button danger" onClick={() => edit((p) => { p.music = (p.music || []).filter(item => item.id !== music.id); })}>
                {t("删除音乐片段")}
              </button>
            </section>
          )}
          <h3>
            <Volume2 size={14} />
            {t("系统 / 视频声音")}
          </h3>
          <Toggle
            label={t("静音")}
            value={audio.systemMuted}
            onChange={(v) => effectEdit("audio", "systemMuted", v)}
          />
          <Slider
            label={t("音量")} defaultValue={100}
            max={200}
            step={1}
            value={audio.systemVolume * 100}
            unit="%"
            onChange={(v) => effectEdit("audio", "systemVolume", v / 100)}
          />
          <h3>
            <Mic size={14} />
            {t("麦克风")}
          </h3>
          <button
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
          <Slider
            label={t("麦克风音量")} defaultValue={100}
            max={200}
            step={1}
            value={audio.microphoneVolume * 100}
            unit="%"
            onChange={(v) => effectEdit("audio", "microphoneVolume", v / 100)}
          />
          <Slider
            label={t("音频偏移")} defaultValue={0}
            min={-10}
            max={10}
            step={0.05}
            unit="s"
            value={audio.microphoneOffset}
            onChange={(v) => effectEdit("audio", "microphoneOffset", v)}
          />
          <p className="fine-print">
            {t("各音轨随时间线同步剪切与变速，音量设置会应用于导出。录制文件中的已混合声音无法再次分离。")}
          </p>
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
              <h3>{t("构图")}</h3>
              <Slider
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
                  <Slider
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
              <Slider
                label={t("透视")}
                min={0.1}
                max={1.5}
                value={motion.perspective}
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "perspective", v)
                }
              />
              <Slider
                label={t("开始时间")}
                max={duration}
                step={0.1}
                value={motion.start}
                unit="s"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "start", v)
                }
              />
              <Slider
                label={t("保持时长")}
                min={0.2}
                max={Math.max(0.2, duration - motion.start)}
                step={0.1}
                value={motion.duration}
                unit="s"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "duration", v)
                }
              />
              <Slider
                label={t("进入过渡")}
                min={0}
                max={2}
                step={0.1}
                value={motion.transition}
                unit="s"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "transition", v)
                }
              />
              <Slider
                label={t("回归过渡")}
                min={0}
                max={2}
                step={0.1}
                value={motion.returnDuration}
                unit="s"
                onChange={(v) =>
                  updateArray("screenMotions", motion.id, "returnDuration", v)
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
              <div className="sticker-sample">
                <img src={convertFileSrc(sticker.sourcePath)} alt={t("贴图素材")} />
              </div>
              {(["x", "y", "width", "opacity"] as const).map((key, i) => (
                <Slider
                  key={key}
                  label={[t("水平位置"), t("垂直位置"), t("宽度"), t("不透明度")][i]}
                  min={key === "width" ? 0.02 : 0}
                  value={sticker[key]}
                  onChange={(v) => updateArray("stickers", sticker.id, key, v)}
                />
              ))}
              <Slider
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
              <label className="select-row">
                {t("动画")}
                <select
                  value={sticker.animation}
                  onChange={(e) =>
                    updateArray(
                      "stickers",
                      sticker.id,
                      "animation",
                      e.target.value,
                    )
                  }
                >
                  {[
                    { id: "none", name: "无" },
                    { id: "pop", name: "弹出" },
                    { id: "fade", name: "淡入淡出" },
                    { id: "slideLeft", name: "左侧滑入" },
                    { id: "slideUp", name: "上方滑入" },
                  ].map((a) => (
                    <option key={a.id} value={a.id}>
                      {t(a.name)}
                    </option>
                  ))}
                </select>
              </label>
              <Slider
                label={t("开始时间")}
                max={duration}
                step={0.1}
                unit="s"
                value={sticker.start}
                onChange={(v) =>
                  updateArray("stickers", sticker.id, "start", v)
                }
              />
              <Slider
                label={t("持续时长")}
                min={0.2}
                max={Math.max(0.2, duration - sticker.start)}
                step={0.1}
                unit="s"
                value={sticker.duration}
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
          <button className="button full" onClick={addRedaction}>
            <Scan size={15} />
            {t("添加柔化区域")}
          </button>
          <div className="effect-list">
            {project.redactions?.map((r, i) => (
              <button
                key={r.id}
                className={redaction?.id === r.id ? "selected" : ""}
                onClick={() => setSelected(r.id)}
              >
                {t("区域 {index}", { index: i + 1 })}
              </button>
            ))}
          </div>
          {redaction && (
            <>
              <h3>{t("柔化方式")}</h3>
              <div className="segmented">
                {[
                  { id: "blur", name: "模糊" },
                  { id: "mosaic", name: "马赛克" },
                  { id: "solid", name: "纯黑" },
                ].map((s) => (
                  <button
                    key={s.id}
                    className={redaction.style === s.id ? "selected" : ""}
                    onClick={() =>
                      updateArray("redactions", redaction.id, "style", s.id)
                    }
                  >
                    {t(s.name)}
                  </button>
                ))}
              </div>
              <h3>{t("区域位置")}</h3>
              {(["x", "y", "width", "height", "intensity"] as const).map(
                (key, i) => (
                  <Slider
                    key={key}
                    label={[t("左侧位置"), t("顶部位置"), t("宽度"), t("高度"), t("强度")][i]}
                    min={["width", "height"].includes(key) ? 0.01 : 0}
                    max={
                      key === "width"
                        ? 1 - redaction.x
                        : key === "height"
                          ? 1 - redaction.y
                          : key === "x"
                            ? 1 - redaction.width
                            : key === "y"
                              ? 1 - redaction.height
                              : 1
                    }
                    value={redaction[key]}
                    onChange={(v) =>
                      updateArray("redactions", redaction.id, key, v)
                    }
                  />
                ),
              )}
              <Slider
                label={t("开始时间")}
                max={duration}
                step={0.1}
                value={redaction.start}
                unit="s"
                onChange={(v) =>
                  updateArray("redactions", redaction.id, "start", v)
                }
              />
              <Slider
                label={t("持续时长")}
                min={0.2}
                max={Math.max(0.2, duration - redaction.start)}
                step={0.1}
                value={redaction.duration}
                unit="s"
                onChange={(v) =>
                  updateArray("redactions", redaction.id, "duration", v)
                }
              />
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
          )}
        </>
      )}
    </div>
  );
}
export function FocusControls({
  value,
  onChange,
}: {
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
    <>
      <h3>{t("聚焦柔化")}</h3>
      <Toggle
        label={t("弱化焦点之外的画面")}
        value={!!value}
        onChange={(v) => onChange(v ? fallback : undefined)}
      />
      {value && (
        <>
          <div className="segmented">
            <button
              className={value.shape === "radial" ? "selected" : ""}
              onClick={() => onChange({ ...value, shape: "radial" })}
            >
              {t("径向")}
            </button>
            <button
              className={value.shape === "linear" ? "selected" : ""}
              onClick={() => onChange({ ...value, shape: "linear" })}
            >
              {t("线性")}
            </button>
          </div>
          <label className="select-row">
            {t("焦点跟随")}
            <select
              value={value.target}
              onChange={(e) => onChange({ ...value, target: e.target.value })}
            >
              <option value="animation">{t("运镜焦点")}</option>
              <option value="pointer">{t("鼠标光标")}</option>
              <option value="fixed">{t("固定位置")}</option>
            </select>
          </label>
          {value.target === "fixed" && (
            <>
              <Slider
                label={t("焦点 X")}
                value={value.x}
                onChange={(v) => onChange({ ...value, x: v })}
              />
              <Slider
                label={t("焦点 Y")}
                value={value.y}
                onChange={(v) => onChange({ ...value, y: v })}
              />
            </>
          )}
          <Slider
            label={t("清晰范围")}
            min={0.05}
            value={value.size}
            onChange={(v) => onChange({ ...value, size: v })}
          />
          <Slider
            label={t("模糊强度")}
            value={value.blur}
            onChange={(v) => onChange({ ...value, blur: v })}
          />
          <Slider
            label={t("边缘柔和")}
            value={value.softness}
            onChange={(v) => onChange({ ...value, softness: v })}
          />
          <Slider
            label={t("暗化")}
            value={value.dimming}
            onChange={(v) => onChange({ ...value, dimming: v })}
          />
          {value.shape === "linear" && (
            <Slider
              label={t("方向")} defaultValue={0}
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
    </>
  );
}
