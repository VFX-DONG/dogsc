import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { CaptureSource, Device } from "./model";

export interface CaptureSettings {
  sourceId: string;
  sourceKind: "display" | "window" | "region";
  fps: number;
  systemAudio: boolean;
  microphone: string | null;
  camera: string | null;
  region?: { x: number; y: number; width: number; height: number };
  /** Extra displays recorded together with `sourceId` (screen group). */
  screens?: string[];
  windowCornerRadius?: number | null;
}
export const emptyCapture: CaptureSettings = {
  sourceId: "", sourceKind: "display", fps: 30, systemAudio: true,
  microphone: null, camera: null,
};
/**
 * A launch starts from a whole display: a remembered custom region, or a window
 * that no longer exists, falls back to the display it was on (or the first one).
 * Returns null when the stored settings can be kept as they are.
 */
export function launchCapture(stored: CaptureSettings, sources: CaptureSource[]): CaptureSettings | null {
  const displays = sources.filter(source => source.kind === "display");
  if (!displays.length) return null;
  const display = (id: string) => displays.find(source => source.id === id);
  if (stored.sourceKind === "region") {
    const centre = stored.region && { x: stored.region.x + stored.region.width / 2, y: stored.region.y + stored.region.height / 2 };
    const containing = centre && displays.find(d => { const x = d.x ?? 0, y = d.y ?? 0; return centre.x >= x && centre.x < x + d.width && centre.y >= y && centre.y < y + d.height; });
    const target = display(stored.sourceId) || containing || displays[0];
    return { ...stored, sourceId: target.id, sourceKind: "display", region: undefined };
  }
  if (stored.sourceKind === "window" && !sources.some(source => source.id === stored.sourceId))
    return { ...stored, sourceId: displays[0].id, sourceKind: "display", region: undefined };
  if (stored.sourceKind === "display" && !display(stored.sourceId))
    return { ...stored, sourceId: displays[0].id, region: undefined, screens: undefined };
  // Unplugged displays leave the screen group.
  const screens = stored.screens?.filter(id => id !== stored.sourceId && display(id));
  if (stored.screens?.length && (stored.sourceKind !== "display" || screens!.length !== stored.screens.length))
    return { ...stored, screens: stored.sourceKind === "display" && screens!.length ? screens : undefined };
  return null;
}

export default function useCaptureConfiguration(native: boolean, initialize: boolean, report: (error: unknown) => void, resetOnLaunch = false) {
  const launched = useRef(false);
  const [config, setConfig] = useState<CaptureSettings>(emptyCapture);
  const [sources, setSources] = useState<CaptureSource[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [ready, setReady] = useState(!native);
  const current = useRef(config);
  const revision = useRef(0);
  const refreshGeneration = useRef(0);
  current.current = config;
  async function update(next: CaptureSettings) {
    const version = ++revision.current;
    const applied = native ? await invoke<CaptureSettings>("set_capture_settings", { settings: next }) : next;
    if (version !== revision.current) return;
    current.current = applied;
    setConfig(applied);
  }
  async function selectRegion(sourceId: string) {
    // Legacy command name, now reuses the permanent hollow frame. Each native
    // gesture commits on release and broadcasts the classified source directly.
    await invoke("open_region_selector", { sourceId });
  }
  async function refresh() {
    if (!native) return;
    const generation = ++refreshGeneration.current;
    const version = revision.current;
    const [nextSources, nextDevices, stored] = await Promise.all([
      invoke<CaptureSource[]>("list_capture_sources"), invoke<Device[]>("list_capture_devices"),
      invoke<CaptureSettings | null>("get_capture_settings"),
    ]);
    if (generation !== refreshGeneration.current) return;
    setSources(nextSources); setDevices(nextDevices);
    if (version !== revision.current) { setReady(true); return; }
    if (stored) {
      current.current = stored; setConfig(stored);
      // Only the editor's first load resets; the recorder keeps what the user is adjusting.
      const launch = resetOnLaunch && !launched.current ? launchCapture(stored, nextSources) : null;
      launched.current = true;
      if (launch) await update(launch).catch(report);
    }
    else if (initialize) {
      await update({ ...emptyCapture,
        sourceId: nextSources.find(source => source.kind === "display")?.id || "",
        microphone: nextDevices.find(device => device.kind === "audio")?.name || null,
        camera: nextDevices.find(device => device.kind === "video")?.name || null,
      });
    }
    setReady(true);
  }
  useEffect(() => {
    if (!native) return;
    let active = true;
    const subscriptions = [
      listen<CaptureSettings>("capture-settings-changed", event => {
        if (!active) return;
        ++revision.current;
        current.current = event.payload; setConfig(event.payload);
      }),
    ];
    void Promise.all(subscriptions).then(() => { if (active) return refresh(); }).catch(error => { if (active) report(error); });
    return () => { active = false; ++refreshGeneration.current; ++revision.current; subscriptions.forEach(subscription => { void subscription.then(unlisten => unlisten()); }); };
  }, [native, initialize]);
  return { config, sources, devices, ready, update, refresh, selectRegion };
}
