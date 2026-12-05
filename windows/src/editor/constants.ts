import {
  ArrowRightLeft,
  Clapperboard,
  Image,
  MousePointer2,
  Scan,
  Type,
  Video,
  Volume2,
  type LucideIcon,
} from "lucide-react";

export type Panel =
  | "canvas"
  | "intro"
  | "motion"
  | "cursor"
  | "camera"
  | "sound"
  | "screen3d"
  | "sticker"
  | "redaction"
  | "subtitle"
  | "transition";

export type Modal = "recorder" | "export" | "timeline-save" | "settings" | "memo" | null;

export const EDITOR_TOOLS: { id: Panel; name: string; icon: LucideIcon }[] = [
  { id: "canvas", name: "画面", icon: Image },
  { id: "intro", name: "开场", icon: Clapperboard },
  { id: "motion", name: "运镜", icon: Scan },
  { id: "cursor", name: "光标", icon: MousePointer2 },
  { id: "camera", name: "摄像头", icon: Video },
  { id: "sound", name: "声音", icon: Volume2 },
  { id: "subtitle", name: "字幕", icon: Type },
  { id: "transition", name: "转场", icon: ArrowRightLeft },
];

export const PRESET_DEFINITIONS = [
  { id: "minimal", name: "简洁画面" },
  { id: "warm", name: "暖色演示" },
  { id: "dark", name: "深色工作台" },
  { id: "save", name: "保存当前预设" },
  { id: "saved", name: "应用我的预设" },
] as const;

export async function generateBrowserThumbnails(
  url: string,
  onDone: (frames: string[]) => void,
) {
  const v = document.createElement("video");
  v.src = url;
  v.muted = true;
  v.preload = "auto";
  try {
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve();
      v.onerror = reject;
    });
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = Math.max(
      1,
      Math.round((160 * v.videoHeight) / v.videoWidth),
    );
    const frames: string[] = [];
    for (let i = 0; i < 12; i++) {
      await new Promise<void>((resolve) => {
        v.onseeked = () => resolve();
        v.currentTime = Math.max(0.001, (v.duration * i) / 12);
      });
      canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL("image/jpeg", 0.65));
    }
    onDone(frames);
  } catch {
  } finally {
    v.removeAttribute("src");
    v.load();
  }
}
