import { suppressContextMenu } from "./CaptureFrame";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { CaptureSource } from "./model";
import type { CaptureSettings } from "./useCaptureConfiguration";
import { prepareTransparentCaptureView } from "./CaptureFrame";
import type { CaptureCandidate, CaptureRect } from "./captureGeometry";
interface SelectionContext {
  sources: CaptureSource[];
  settings: CaptureSettings | null;
}
export function selectionContextGeometry(
  context: SelectionContext,
  position: { x: number; y: number },
  scale: number,
  width: number,
  height: number,
) {
  const local = (rect: CaptureRect): CaptureRect => ({
    x: (rect.x - position.x) / scale,
    y: (rect.y - position.y) / scale,
    width: rect.width / scale,
    height: rect.height / scale,
  });
  const candidates: CaptureCandidate[] = context.sources
    .filter(
      (source) =>
        (source.kind === "display" || source.kind === "window") &&
        source.width > 0 &&
        source.height > 0,
    )
    .map((source) => ({
      ...local({
        x: source.x || 0,
        y: source.y || 0,
        width: source.width,
        height: source.height,
      }),
      id: source.id,
      name: source.name,
      kind: source.kind as "display" | "window",
    }));
  const settings = context.settings;
  const original =
    settings?.sourceKind === "region" && settings.region
      ? local(settings.region)
      : candidates.find((source) => source.id === settings?.sourceId);
  const visible =
    original &&
    original.x < width &&
    original.y < height &&
    original.x + original.width > 0 &&
    original.y + original.height > 0;
  return {
    candidates,
    initialRect: visible
      ? {
          x: Math.max(0, original.x),
          y: Math.max(0, original.y),
          width:
            Math.min(width, original.x + original.width) -
            Math.max(0, original.x),
          height:
            Math.min(height, original.y + original.height) -
            Math.max(0, original.y),
        }
      : null,
  };
}

/** Legacy route retained for already-open windows from an older build. All
 * interaction belongs to the permanent hollow frame; no second selection UI.
 */
export default function RegionSelector() {
  const [error, setError] = useState("");
  useEffect(() => suppressContextMenu(), []);
  useEffect(() => {
    prepareTransparentCaptureView();
    void invoke("open_recorder_window")
      .then(() => getCurrentWindow().close())
      .catch(cause => setError(String(cause)));
  }, []);
  return error ? <div role="alert">{error}</div> : null;
}