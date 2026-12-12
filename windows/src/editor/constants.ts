import {
  FileText,
  MousePointer2,
  Palette,
  SlidersHorizontal,
  Video,
  Volume2,
  type LucideIcon,
} from "lucide-react";

export type Panel =
  | "selection"
  | "music"
  | "cameraMotion"
  | "keys"
  | "batch"
  | "gap"
  | "canvas"
  | "transform"
  | "intro"
  | "motion"
  | "cursor"
  | "camera"
  | "sound"
  | "text"
  | "screen3d"
  | "sticker"
  | "redaction"
  | "subtitle"
  | "overlay"
  | "transition";

export type Modal = "recorder" | "export" | "timeline-save" | "settings" | "memo" | null;

/**
 * 6-slot inspector rail:
 * 1 dynamic focus slot (current timeline selection) + 5 global stage/library slots.
 */
export const EDITOR_TOOLS: {
  id: Panel;
  name: string;
  icon: LucideIcon;
  dividerBefore?: boolean;
}[] = [
  { id: "selection", name: "当前选中", icon: SlidersHorizontal },
  { id: "canvas", name: "舞台", icon: Palette, dividerBefore: true },
  { id: "cursor", name: "光标", icon: MousePointer2 },
  { id: "camera", name: "摄像头", icon: Video },
  { id: "sound", name: "声音", icon: Volume2 },
  { id: "text", name: "文本", icon: FileText },
];

export interface StageThemePreset {
  id: "aurora" | "minimal" | "warm" | "dark" | "clean";
  name: string;
  description: string;
  swatch: string;
  swatchFrame: boolean;
  canvas: {
    aspectRatio: string;
    background: string;
    backgroundStyle?: string;
    padding: number;
    cornerRadius: number;
    shadow: number;
    frameStyle: string;
  };
}

export const STAGE_THEME_PRESETS: readonly StageThemePreset[] = [
  {
    id: "aurora",
    name: "极光窗口",
    description: "渐变光晕 + 浅色窗口",
    swatch: "linear-gradient(135deg, #2d4c7c 0%, #5c4382 55%, #1d354c 100%)",
    swatchFrame: true,
    canvas: {
      aspectRatio: "16:9",
      background: "linear-gradient(135deg, #2d4c7c, #5c4382)",
      backgroundStyle: "gradient",
      padding: 68,
      cornerRadius: 16,
      shadow: 28,
      frameStyle: "windowLight",
    },
  },
  {
    id: "dark",
    name: "深色工作台",
    description: "炭灰舞台 + 深色窗口",
    swatch: "linear-gradient(135deg, #242a30 0%, #15191e 100%)",
    swatchFrame: true,
    canvas: {
      aspectRatio: "16:9",
      background: "#242a30",
      backgroundStyle: "solid",
      padding: 68,
      cornerRadius: 16,
      shadow: 28,
      frameStyle: "windowDark",
    },
  },
  {
    id: "warm",
    name: "暖色演示",
    description: "暖沙渐变 + 柔和投影",
    swatch: "linear-gradient(135deg, #eed9bd 0%, #d9b8af 100%)",
    swatchFrame: true,
    canvas: {
      aspectRatio: "16:9",
      background: "linear-gradient(135deg, #eed9bd, #d9b8af)",
      backgroundStyle: "gradient",
      padding: 70,
      cornerRadius: 18,
      shadow: 24,
      frameStyle: "windowLight",
    },
  },
  {
    id: "minimal",
    name: "简洁画面",
    description: "浅雾留白 + 无外框",
    swatch: "linear-gradient(135deg, #e8edea 0%, #d8e1dc 100%)",
    swatchFrame: true,
    canvas: {
      aspectRatio: "16:9",
      background: "#e8edea",
      backgroundStyle: "solid",
      padding: 24,
      cornerRadius: 10,
      shadow: 16,
      frameStyle: "none",
    },
  },
  {
    id: "clean",
    name: "纯净无框",
    description: "零边距原生直出",
    swatch: "#13171d",
    swatchFrame: false,
    canvas: {
      aspectRatio: "16:9",
      background: "#13171d",
      backgroundStyle: "solid",
      padding: 0,
      cornerRadius: 0,
      shadow: 0,
      frameStyle: "none",
    },
  },
];

export const PRESET_DEFINITIONS = [
  { id: "aurora", name: "极光窗口" },
  { id: "minimal", name: "简洁画面" },
  { id: "warm", name: "暖色演示" },
  { id: "dark", name: "深色工作台" },
  { id: "clean", name: "纯净无框" },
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
