import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  GripHorizontal,
  LockKeyhole,
  Monitor,
  AppWindow,
  Scan,
} from "lucide-react";
import type { CaptureRect } from "./captureGeometry";
import { t } from "./i18n";
import "./capture-frame.css";

export interface CaptureFrameState {
  rect: CaptureRect;
  sourceId: string;
  sourceKind: "display" | "window" | "region";
  sourceName: string;
  locked: boolean;
  recordingState: "idle" | "recording" | "paused";
  borderWidth: number;
  cornerRadius?: number;
}
export type FrameDragDirection =
  | "Move"
  | "North"
  | "South"
  | "East"
  | "West"
  | "NorthEast"
  | "NorthWest"
  | "SouthEast"
  | "SouthWest";
const edges: [FrameDragDirection, string, string][] = [
  ["North", "n", "上"],
  ["NorthEast", "ne", "右上"],
  ["East", "e", "右"],
  ["SouthEast", "se", "右下"],
  ["South", "s", "下"],
  ["SouthWest", "sw", "左下"],
  ["West", "w", "左"],
  ["NorthWest", "nw", "左上"],
];

/** The capture border and region overlay are tools, not web pages: no browser context menu. */
export function suppressContextMenu(target: Pick<Document, "addEventListener" | "removeEventListener"> = document) {
  const block = (event: Event) => event.preventDefault();
  target.addEventListener("contextmenu", block, { capture: true });
  return () => target.removeEventListener("contextmenu", block, { capture: true });
}

export function prepareTransparentCaptureView() {
  document.documentElement.style.background = "transparent";
  document.documentElement.style.boxShadow = "none";
  document.documentElement.style.border = "0";
  document.body.style.background = "transparent";
  document.body.style.boxShadow = "none";
  document.body.style.border = "0";
  document.body.style.minWidth = "0";
  document.body.style.minHeight = "0";
  document.body.style.overflow = "hidden";
  const root = document.getElementById("root");
  if (root) {
    root.style.background = "transparent";
    root.style.boxShadow = "none";
    root.style.border = "0";
    root.style.minWidth = "0";
    root.style.minHeight = "0";
  }
}

/** Pure view shared by native integration and handler regression tests. */
export function CaptureFrameView({
  state,
  onDrag,
  error = "",
}: {
  state: CaptureFrameState | null;
  onDrag: (direction: FrameDragDirection, pointer?: { x: number; y: number }) => void;
  error?: string;
}) {
  // Treat pause as locked even if an older event accidentally carries locked:false.
  const locked = !state || state.locked || state.recordingState !== "idle";
  const recording =
    state?.recordingState === "recording" || state?.recordingState === "paused";
  const Icon =
    state?.sourceKind === "window"
      ? AppWindow
      : state?.sourceKind === "region"
        ? Scan
        : Monitor;
  const status =
    state?.recordingState === "paused"
      ? t("已暂停 · 范围锁定")
      : state?.recordingState === "recording"
        ? t("录制中 · 范围锁定")
        : t("拖动边缘调整 · 拖到屏幕顶边或窗口标题栏自动吸附");
  // A whole-display recording has the frame inside the captured area. Draw
  // nothing then, so the border can never end up in the video.
  if (recording && state?.sourceKind === "display")
    return <div className="capture-frame is-hidden" data-recording-state={state.recordingState} aria-hidden="true" />;
  return (
    <div
      className={`capture-frame ${locked ? "is-locked" : "is-editable"}${recording ? " is-recording" : ""}`}
      data-recording-state={state?.recordingState || "loading"}
      onContextMenu={(event) => event.preventDefault()}
      aria-label={t("录制范围")}
      style={
        {
          "--capture-border": `${state?.borderWidth || 8}px`,
          "--capture-radius": `${(state?.cornerRadius || 0)/(window.devicePixelRatio||1)}px`,
        } as React.CSSProperties
      }
    >
      <div className="capture-frame-outline" />
      {!locked &&
        edges.map(([direction, position, label]) => (
          <button
            key={direction}
            type="button"
            className={`capture-frame-edge handle-${position}`}
            aria-label={t("调整录制范围{edge}边缘", { edge: t(label) })}
            title={t("拖动{edge}边缘调整范围，松手立即生效", { edge: t(label) })}
            onPointerDown={(event) => {
              if (event.button === 0) {
                event.preventDefault();
                onDrag(direction, { x: event.clientX, y: event.clientY });
              }
            }}
            onClick={(event) => {
              if (event.detail === 0) onDrag(direction);
            }}
          />
        ))}
      {!(recording && state?.sourceKind === "region") && <button
        type="button"
        className="capture-frame-label"
        disabled={locked}
        title={error || `${state?.sourceName || t("正在读取范围")} · ${status}`}
        aria-label={locked ? status : t("移动录制范围")}
        onPointerDown={(event) => {
          if (!locked && event.button === 0) {
            event.preventDefault();
            onDrag("Move", { x: event.clientX, y: event.clientY });
          }
        }}
        onClick={(event) => {
          if (!locked && event.detail === 0) onDrag("Move");
        }}
      >
        <Icon size={13} />
        <span>{state?.sourceName || t("正在读取范围")}</span>
        <small>
          {state ? `${state.rect.width} × ${state.rect.height}` : ""}
        </small>
        {locked ? <LockKeyhole size={12} /> : <GripHorizontal size={14} />}
      </button>}
      {error && (
        <div className="capture-frame-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export default function CaptureFrame() {
  const [state, setState] = useState<CaptureFrameState | null>(null);
  const [error, setError] = useState("");
  const current = useRef(state),
    dragging = useRef(false);
  current.current = state;
  useEffect(() => suppressContextMenu(), []);
  useEffect(() => {
    prepareTransparentCaptureView();
    let active = true,
      revision = 0;
    const subscription = listen<CaptureFrameState>(
      "capture-frame-state",
      (event) => {
        if (active) {
          ++revision;
          current.current = event.payload;
          setState(event.payload);
          setError("");
        }
      },
    );
    void subscription
      .then(async () => {
        const before = revision;
        const initial = await invoke<CaptureFrameState>(
          "get_capture_frame_state",
        );
        if (active && before === revision) {
          current.current = initial;
          setState(initial);
        }
      })
      .catch((cause) => {
        if (active) setError(String(cause));
      });
    return () => {
      active = false;
      void subscription.then((unlisten) => unlisten());
    };
  }, []);
  async function drag(direction: FrameDragDirection, pointer?: { x: number; y: number }) {
    const latest = current.current;
    if (
      !latest ||
      latest.locked ||
      latest.recordingState !== "idle" ||
      dragging.current
    )
      return;
    dragging.current = true;
    setError("");
    try {
      await invoke("begin_capture_frame_drag", { direction, pointer: pointer || null });
    } catch (cause) {
      setError(String(cause));
    } finally {
      dragging.current = false;
    }
  }
  return (
    <CaptureFrameView
      state={state}
      error={error}
      onDrag={(direction, pointer) => void drag(direction, pointer)}
    />
  );
}
