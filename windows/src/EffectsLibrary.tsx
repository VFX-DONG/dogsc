import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Bookmark,
  Check,
  Copy,
  Layers,
  Moon,
  Plus,
  Search,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import { t } from "./i18n";
import type { Project } from "./model";
import {
  applyStylePack,
  createPackCallout,
  createPackSticker,
  createPackTitleCard,
  DOODLE_STICKERS,
  drawDoodleSticker,
  exampleCustomPackJson,
  generateChapterCardsFromBookmarks,
  listStylePacks,
  parseCustomPackSpec,
  registerCustomPack,
  removeCustomPack,
  type BuiltinPackId,
  type CalloutMode,
  type DoodleStickerId,
  type PackSlot,
  type StylePack,
  type TitleVariant,
} from "./packaging";
import { useStylePackRevision } from "./packaging/useStylePackRevision";
import type { GraphicPreset } from "./effectPresets";
import { GraphicLibrary } from "./GraphicLibrary";
import { recordingMarkerRows } from "./timelineAssistModel";
import "./effectsLibrary.css";

export interface EffectsLibraryProps {
  project: Project | null;
  width?: number;
  maxWidth?: number;
  onWidthChange?: (width: number) => void;
  selectedId?: string;
  getTime: () => number;
  edit: (fn: (p: Project) => void) => void;
  onSelect: (id: string, at: number) => void;
  onPreview?: (project: Project | null) => void;
  onDropAt?: (preset: GraphicPreset, clientX: number, clientY: number) => void;
  onToast?: (message: string) => void;
}

const FX_CARD_SIZE_KEY = "dogsc.effects.cardSize.v1";

interface GalleryItem {
  key: string;
  pack: StylePack;
  slot: PackSlot;
  title: string;
  subtitle: string;
  titleVariant?: TitleVariant;
  calloutMode?: CalloutMode;
  stickerId?: DoodleStickerId;
  stickerColor?: string;
  globalAction?: boolean;
}

const SLOTS: readonly { id: PackSlot; label: string }[] = [
  { id: "pack", label: "整套" },
  { id: "title", label: "标题" },
  { id: "chapter", label: "章节" },
  { id: "chapterBar", label: "书签条" },
  { id: "subtitle", label: "字幕" },
  { id: "callout", label: "标注" },
  { id: "sticker", label: "贴纸" },
  { id: "keystroke", label: "按键" },
];

const DEMO_CHAPTERS = [
  { index: 0, start: 0, end: 2.5, title: "导入" },
  { index: 1, start: 2.5, end: 5.5, title: "剪辑" },
  { index: 2, start: 5.5, end: 8.2, title: "核心参数" },
  { index: 3, start: 8.2, end: 10, title: "导出" },
] as const;

const DEMO_KEYS = [
  { label: "Ctrl + S", kind: "shortcut" as const, alpha: 1, age: 0.4 },
];

/** Draw a subtle realistic dark or light software workspace backdrop for thumbnails. */
function paintWorkspaceBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number, light: boolean) {
  ctx.fillStyle = light ? "#eceff4" : "#12151c";
  ctx.fillRect(0, 0, w, h);
  // Subtle sidebar + editor window bars so graphic overlays are evaluated in realistic context
  ctx.fillStyle = light ? "#dfe4ec" : "#181d27";
  ctx.fillRect(0, 0, w * 0.19, h);
  ctx.fillRect(w * 0.77, 0, w * 0.23, h);
  ctx.fillStyle = light ? "#d2d9e4" : "#1e2432";
  ctx.fillRect(0, 0, w, h * 0.08);
  // Fake code / slider lines
  ctx.fillStyle = light ? "#c1cad8" : "#283042";
  for (let i = 0; i < 6; i++) {
    ctx.fillRect(w * 0.24, h * (0.18 + i * 0.095), w * (i % 2 === 0 ? 0.34 : 0.44), 10);
  }
  ctx.fillStyle = light ? "#b6c0d0" : "#2c364b";
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(w * 0.81, h * (0.2 + i * 0.12), w * 0.14, 12);
  }
}

/** Live 16:9 Canvas thumbnail rendering the real StylePack engine with hover choreography. */
const PackThumbnail = memo(function PackThumbnail({
  item,
  light,
  hovered,
}: {
  item: GalleryItem;
  light: boolean;
  hovered: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const W = 1280;
    const H = 720;
    const sx = canvas.width / W;
    const sy = canvas.height / H;
    const unit = H / 1080;
    const { pack, slot } = item;
    const animate = hovered && !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const start = performance.now();
    let raf = 0;

    const draw = (now: number) => {
      const elapsed = animate ? Math.min(1, (now - start) / 620) : 1;
      ctx.setTransform(sx, 0, 0, sy, 0, 0);
      paintWorkspaceBackdrop(ctx, W, H, light);

      if (slot === "pack") {
        // Composite miniature showcase of the whole universe!
        pack.renderTitle({
          ctx,
          width: W,
          height: H,
          unit: unit * 0.92,
          progress: 1,
          enter: elapsed,
          exiting: false,
          variant: "corner",
          isChapter: true,
          badge: "03",
          title:
            pack.id === "doodle"
              ? "避坑指南！"
              : pack.id === "zine"
                ? "材质调节"
                : pack.id === "acid"
                  ? "效率翻倍"
                  : pack.id === "gallery"
                    ? "资产工作流"
                    : pack.id === "galleryPop"
                      ? "玩出街头花样！"
                      : "核心参数",
          subtitle: pack.shortName,
        });
        pack.renderCallout({
          ctx,
          width: W,
          height: H,
          unit: unit * 0.88,
          progress: 1,
          enter: elapsed,
          mode: "pointer",
          text: pack.id === "doodle" ? "别点错这里！" : pack.id === "galleryPop" ? "爆裂重点！" : "开启加速",
          badgeNumber: 3,
          bx: W * 0.7,
          by: H * 0.34,
          tx: W * 0.87,
          ty: H * 0.44,
        });
        const sub = pack.layoutSubtitle({
          ctx,
          text: "点这里让画面 *瞬间拉满*",
          width: W,
          height: H,
          unit: unit * 0.96,
          x: 0.5,
          y: 0.72,
          maxWidth: 0.88,
          size: 52,
          weight: 800,
          align: "center",
          lineHeight: 1.25,
        });
        sub.draw();
        pack.renderChapterBar({
          ctx,
          width: W,
          height: H,
          unit: unit * 0.92,
          position: "bottom",
          time: animate ? 3.5 + elapsed * 3.8 : 6.4,
          totalDuration: 10,
          chapters: DEMO_CHAPTERS,
          opacity: 0.98,
          fontSize: 22,
        });
      } else if (slot === "title" || slot === "chapter") {
        pack.renderTitle({
          ctx,
          width: W,
          height: H,
          unit: unit * (item.titleVariant === "hero" ? 1.18 : 1.32),
          progress: 1,
          enter: elapsed,
          exiting: false,
          variant: item.titleVariant ?? (slot === "chapter" ? "corner" : "hero"),
          isChapter: slot === "chapter",
          badge: slot === "chapter" ? "03" : "NEW",
          title: slot === "chapter" ? "核心步骤" : "高效录屏指南",
          subtitle: slot === "chapter" ? "CHAPTER DEMO" : "3 分钟快速上手",
        });
      } else if (slot === "chapterBar") {
        // Zoom slightly into the bottom third so the progress bar & mascot shine clearly
        pack.renderChapterBar({
          ctx,
          width: W,
          height: H,
          unit: unit * 1.48,
          position: "bottom",
          time: animate ? 2.8 + elapsed * 4.2 : 6.3,
          totalDuration: 10,
          chapters: DEMO_CHAPTERS,
          opacity: 1,
          fontSize: 23,
        });
      } else if (slot === "subtitle") {
        const layout = pack.layoutSubtitle({
          ctx,
          text: "记住这个技巧，*效率翻倍*",
          width: W,
          height: H,
          unit: unit * 1.55,
          x: 0.5,
          y: 0.54,
          maxWidth: 0.92,
          size: 56,
          weight: 800,
          align: "center",
          lineHeight: 1.25,
        });
        layout.draw();
      } else if (slot === "callout") {
        const mode = item.calloutMode ?? "pointer";
        pack.renderCallout({
          ctx,
          width: W,
          height: H,
          unit: unit * 1.38,
          progress: 1,
          enter: elapsed,
          mode,
          text: mode === "step" ? "开启硬件加速" : mode === "bubble" ? "就是这个开关！" : "先点这里",
          badgeNumber: 2,
          bx: mode === "pointer" ? W * 0.42 : W * 0.5,
          by: H * 0.48,
          tx: W * 0.78,
          ty: H * 0.52,
        });
      } else if (slot === "sticker" && item.stickerId) {
        const pop = animate ? 0.5 + 0.5 * Math.min(1, elapsed * 1.4) : 1;
        drawDoodleSticker(ctx, item.stickerId, W * 0.5, H * 0.52, 420 * pop, {
          color: item.stickerColor,
          phase: animate ? elapsed * 1.6 : 0,
        });
      } else if (slot === "keystroke") {
        pack.renderKeystroke({
          ctx,
          width: W,
          height: H,
          unit: unit * 1.5,
          position: "bottom-center",
          scale: 1.75,
          opacity: 1,
          showMouse: false,
          items: [{ ...DEMO_KEYS[0], age: animate ? elapsed * 0.4 : 0.4 }],
        });
      }

      if (animate && elapsed < 1) {
        raf = requestAnimationFrame(draw);
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [item, light, hovered]);

  return <canvas ref={ref} width={360} height={202} aria-hidden="true" />;
});

export default function EffectsLibrary({
  project,
  width = 320,
  maxWidth = 560,
  onWidthChange,
  selectedId,
  getTime,
  edit,
  onSelect,
  onPreview,
  onDropAt,
  onToast,
}: EffectsLibraryProps) {
  const [graphics, setGraphics] = useState(false);
  const packRevision = useStylePackRevision();
  const packs = useMemo(() => listStylePacks(), [packRevision]);
  const [packFilter, setPackFilter] = useState<string>("all");
  const [slot, setSlot] = useState<PackSlot>("pack");
  const [query, setQuery] = useState("");
  const [light, setLight] = useState(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [cardSize, setCardSize] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(FX_CARD_SIZE_KEY));
      if (Number.isFinite(saved) && saved >= 120 && saved <= 340) return saved;
    } catch { /* ignore */ }
    return 184;
  });
  const resizeRef = useRef<{ startX: number; width: number } | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customBase, setCustomBase] = useState<BuiltinPackId>("marker");
  const [customName, setCustomName] = useState("");
  const [customAccent, setCustomAccent] = useState("#FF4DB8");
  const [jsonInput, setJsonInput] = useState("");
  const [customError, setCustomError] = useState("");

  useEffect(() => {
    if (packFilter !== "all" && !packs.some(pack => pack.id === packFilter)) setPackFilter("all");
  }, [packs, packFilter]);

  const selectedOverlay = useMemo(
    () => project?.overlays?.find((o) => o.id === selectedId),
    [project?.overlays, selectedId],
  );
  const bookmarkCount = useMemo(() => recordingMarkerRows(project).length, [project]);

  const items = useMemo<GalleryItem[]>(() => {
    const visiblePacks = packFilter === "all" ? packs : packs.filter((p) => p.id === packFilter);
    const list: GalleryItem[] = [];
    if (slot === "sticker") {
      const hostPack = visiblePacks[0] ?? packs[0];
      for (const st of DOODLE_STICKERS) {
        list.push({
          key: `sticker:${st.id}`,
          pack: hostPack,
          slot: "sticker",
          title: st.label,
          subtitle: st.description,
          stickerId: st.id,
          stickerColor: st.defaultColor,
        });
      }
      const q = query.trim().toLowerCase();
      if (!q) return list;
      return list.filter((it) => `${it.title} ${it.subtitle}`.toLowerCase().includes(q));
    }
    for (const pack of visiblePacks) {
      if (slot === "pack") {
        list.push({
          key: `pack:${pack.id}`,
          pack,
          slot: "pack",
          title: pack.name,
          subtitle: pack.tagline,
          globalAction: true,
        });
      } else if (slot === "title") {
        list.push(
          {
            key: `title-hero:${pack.id}`,
            pack,
            slot: "title",
            title: `${pack.shortName} · ${t("居中大片")}`,
            subtitle: t("开场主标题 / 结论冲击"),
            titleVariant: "hero",
          },
          {
            key: `title-corner:${pack.id}`,
            pack,
            slot: "title",
            title: `${pack.shortName} · ${t("角落轻标题")}`,
            subtitle: t("边演示边亮主题"),
            titleVariant: "corner",
          },
        );
      } else if (slot === "chapter") {
        list.push({
          key: `chapter:${pack.id}`,
          pack,
          slot: "chapter",
          title: `${pack.name} · ${t("章节卡")}`,
          subtitle: t("自动对齐书签 · 可单张解绑"),
          titleVariant: "corner",
        });
      } else if (slot === "chapterBar") {
        list.push({
          key: `bar:${pack.id}`,
          pack,
          slot: "chapterBar",
          title: `${pack.name} · ${t("书签进度条")}`,
          subtitle: t("应用到全局章节条"),
          globalAction: true,
        });
      } else if (slot === "subtitle") {
        list.push({
          key: `sub:${pack.id}`,
          pack,
          slot: "subtitle",
          title: `${pack.name} · ${t("字幕特效")}`,
          subtitle: t("支持 *重点词* 招牌高亮"),
          globalAction: true,
        });
      } else if (slot === "callout") {
        const modes: Array<{ mode: CalloutMode; label: string; desc: string }> = [
          { mode: "pointer", label: t("圈点指向"), desc: t("自动吸附最近点击") },
          { mode: "step", label: t("步骤编号"), desc: t("清晰序号提示") },
          { mode: "bubble", label: t("气泡提示"), desc: t("画面旁白 / 避坑提醒") },
        ];
        for (const m of modes) {
          list.push({
            key: `callout-${m.mode}:${pack.id}`,
            pack,
            slot: "callout",
            title: `${pack.shortName} · ${m.label}`,
            subtitle: m.desc,
            calloutMode: m.mode,
          });
        }
      } else if (slot === "keystroke") {
        list.push({
          key: `keys:${pack.id}`,
          pack,
          slot: "keystroke",
          title: `${pack.name} · ${t("按键浮窗")}`,
          subtitle: t("跟随录制快捷键自动弹出"),
          globalAction: true,
        });
      }
    }

    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((it) =>
      `${it.title} ${it.subtitle} ${it.pack.name} ${it.pack.tagline}`.toLowerCase().includes(q),
    );
  }, [packs, packFilter, slot, query]);

  function isItemActive(item: GalleryItem): boolean {
    if (!project) return false;
    if (item.slot === "pack") return project.activePackId === item.pack.id;
    if (item.slot === "chapterBar") return Boolean(project.chapterBar?.enabled && project.chapterBar?.packId === item.pack.id);
    if (item.slot === "subtitle") return project.subtitleStyle?.packId === item.pack.id;
    if (item.slot === "keystroke") return Boolean(project.keystrokeHud?.enabled && project.keystrokeHud?.packId === item.pack.id);
    return false;
  }

  function applyItem(item: GalleryItem) {
    if (!project) return;
    const { pack } = item;

    if (item.slot === "pack") {
      // Mode A: direct full-project switch (one click, undoable via Ctrl+Z)
      edit((p) => applyStylePack(p, pack.id));
      onToast?.(t("已切换为「{name}」整套包装（Ctrl+Z 可撤销）", { name: t(pack.name) }));
      return;
    }

    if (item.slot === "chapterBar") {
      edit((p) => {
        p.chapterBar = {
          enabled: true,
          position: p.chapterBar?.position ?? "bottom",
          style: p.chapterBar?.style ?? "bilibili",
          opacity: p.chapterBar?.opacity ?? 0.96,
          fontSize: p.chapterBar?.fontSize ?? 21,
          ...(p.chapterBar ?? {}),
          packId: pack.id,
          fillColor: pack.palette.accent,
        };
      });
      onToast?.(t("已开启「{name}」书签进度条", { name: t(pack.name) }));
      return;
    }

    if (item.slot === "subtitle") {
      edit((p) => {
        p.subtitleStyle = {
          ...(p.subtitleStyle ?? {}),
          packId: pack.id,
          packAccent: pack.palette.accent,
          font: pack.font,
        };
        for (const cue of p.subtitles ?? []) {
          if (!cue.style) continue;
          delete cue.style.packId;
          delete cue.style.packAccent;
          if (!Object.keys(cue.style).length) delete cue.style;
        }
      });
      onToast?.(t("全片字幕已应用「{name}」包装", { name: t(pack.name) }));
      return;
    }

    if (item.slot === "keystroke") {
      edit((p) => {
        p.keystrokeHud = {
          enabled: true,
          style: p.keystrokeHud?.style ?? "screencast",
          position: p.keystrokeHud?.position ?? "bottom-left",
          filter: p.keystrokeHud?.filter ?? "shortcuts-and-mouse",
          showMouse: p.keystrokeHud?.showMouse ?? true,
          maxLines: p.keystrokeHud?.maxLines ?? 3,
          holdDuration: p.keystrokeHud?.holdDuration ?? 1.6,
          scale: p.keystrokeHud?.scale ?? 1,
          opacity: p.keystrokeHud?.opacity ?? 0.95,
          ...(p.keystrokeHud ?? {}),
          packId: pack.id,
          packAccent: pack.palette.accent,
        };
      });
      onToast?.(t("已开启「{name}」按键提示样式", { name: t(pack.name) }));
      return;
    }

    // Independent timeline objects (title / chapter / callout)
    const time = getTime();
    let createdId = "";
    let createdAt = time;
    edit((p) => {
      if (item.slot === "title" || item.slot === "chapter") {
        // When adding a chapter card near an existing bookmark, bind to it automatically!
        let nearestMarkerId: string | undefined;
        let markerTitle: string | undefined;
        let markerBadge: string | undefined;
        if (item.slot === "chapter") {
          const rows = recordingMarkerRows(p);
          const near = rows.find((r) => Math.abs(r.outputTime - time) < 2.0);
          if (near) {
            nearestMarkerId = near.markerId;
            const raw = p.markers.find((m) => m.id === near.markerId);
            const idx = rows.indexOf(near) + 1;
            markerBadge = String(idx).padStart(2, "0");
            markerTitle = (raw?.name || near.label || "").trim() || undefined;
          }
        }
        const card = createPackTitleCard(p, time, pack.id, {
          isChapter: item.slot === "chapter",
          variant: item.titleVariant ?? (item.slot === "chapter" ? "corner" : "hero"),
          markerId: nearestMarkerId,
          badge: markerBadge,
          title: markerTitle,
        });
        (p.overlays ??= []).push(card);
        createdId = card.id;
        createdAt = card.start;
      } else if (item.slot === "callout") {
        const callout = createPackCallout(p, time, pack.id, {
          mode: item.calloutMode ?? "pointer",
        });
        (p.overlays ??= []).push(callout);
        createdId = callout.id;
        createdAt = callout.start;
      } else if (item.slot === "sticker" && item.stickerId) {
        const sticker = createPackSticker(p, time, item.stickerId, {
          color: item.stickerColor,
          label: t(item.title),
        });
        (p.overlays ??= []).push(sticker);
        createdId = sticker.id;
        createdAt = sticker.start;
      }
    });
    if (createdId) onSelect(createdId, createdAt);
  }

  function replaceSelectedWith(item: GalleryItem) {
    if (!project || !selectedOverlay) return;
    const id = selectedOverlay.id;
    edit((p) => {
      const target = p.overlays?.find((o) => o.id === id);
      if (!target) return;
      target.packId = item.pack.id;
      target.accentColor = item.pack.palette.accent;
      if (target.kind === "titleCard" && item.titleVariant) {
        target.packVariant = item.titleVariant;
      }
      if (target.kind === "callout") {
        if (item.slot === "sticker" && item.stickerId) {
          target.packMode = "sticker";
          target.doodleStickerId = item.stickerId;
          target.accentColor = item.stickerColor || target.accentColor;
          target.text = t(item.title);
        } else if (item.calloutMode) {
          target.packMode = item.calloutMode;
        }
        delete target.graphic;
      }
    });
    onToast?.(t("已为选中对象切换为「{name}」风格", { name: t(item.pack.name) }));
  }

  function canReplaceSelected(item: GalleryItem): boolean {
    if (!selectedOverlay || item.globalAction) return false;
    if (selectedOverlay.kind === "titleCard") return item.slot === "title" || item.slot === "chapter";
    if (selectedOverlay.kind === "callout") return item.slot === "callout" || item.slot === "sticker";
    return false;
  }

  function handleGenerateChapters() {
    if (!project) return;
    const targetPackId = packFilter !== "all" ? packFilter : project.activePackId || "marker";
    let result = { created: 0, skipped: 0, firstId: "", firstAt: 0 };
    edit((p) => {
      const gen = generateChapterCardsFromBookmarks(p, targetPackId);
      result = {
        created: gen.created.length,
        skipped: gen.skipped,
        firstId: gen.created[0]?.id ?? "",
        firstAt: gen.created[0]?.start ?? 0,
      };
    });
    if (result.created > 0) {
      onToast?.(t("已按书签生成 {count} 张联动章节卡", { count: result.created }));
      if (result.firstId) onSelect(result.firstId, result.firstAt);
    } else if (result.skipped > 0) {
      onToast?.(t("所有书签均已绑定章节卡"));
    } else {
      onToast?.(t("请先按 M 添加书签，再一键生成章节卡"));
    }
  }

  function saveDerivedPack() {
    setCustomError("");
    const name = customName.trim();
    if (!name) {
      setCustomError(t("请填写新风格名称"));
      return;
    }
    const slug = `custom-${Date.now().toString(36)}`;
    try {
      const created = registerCustomPack({
        version: 1,
        id: slug,
        name,
        shortName: name.slice(0, 4),
        basePack: customBase,
        accent: customAccent,
      });
      setCustomName("");
      setPackFilter(created.id);
      onToast?.(t("已保存自定义风格「{name}」", { name: created.name }));
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : String(err));
    }
  }

  function importJsonPack() {
    setCustomError("");
    try {
      const spec = parseCustomPackSpec(jsonInput);
      const created = registerCustomPack(spec);
      setJsonInput("");
      setPackFilter(created.id);
      onToast?.(t("已导入风格包「{name}」", { name: created.name }));
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="fx-library fx-gallery" aria-label={t("包装特效库")}>
      {graphics ? <GraphicLibrary project={project} getTime={getTime} edit={edit} selectedId={selectedId}
        onPreview={onPreview} onDropAt={onDropAt} onSelect={onSelect} onToast={onToast}
        onBack={() => setGraphics(false)} /> : <>
      <div className="fx-gallery-head">
      {/* Search + Light/Dark backdrop toggle + Custom Pack Extension toggle */}
      <div className="fx-search-bar">
        <button type="button" className="fx-chip" aria-label={t("图文特效库")}
          title={t("AI 生成、保存与导入")} onClick={() => setGraphics(true)}>
          <Sparkles size={12} />{t("图文")}
        </button>
        <div className="fx-search-box">
          <Search size={12} aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("搜索风格、标题、字幕…")}
            aria-label={t("搜索风格、标题、字幕")}
          />
        </div>
        <button
          type="button"
          className="fx-icon-btn"
          title={light ? t("切回深色录屏预览底") : t("切为浅色录屏预览底")}
          aria-pressed={light}
          onClick={() => setLight((v) => !v)}
        >
          {light ? <Moon size={13} /> : <Sun size={13} />}
        </button>
        <button
          type="button"
          className="fx-icon-btn"
          title={t("扩展自定义风格包")}
          aria-pressed={customOpen}
          onClick={() => setCustomOpen((v) => !v)}
        >
          <Plus size={13} />
        </button>
      </div>

      {/* Style Universe Filter Strip (Dynamic from Registry — L1/L2 custom packs appear automatically!) */}
      <div className="fx-universe-strip" role="group" aria-label={t("按风格筛选")}>
        <button
          type="button"
          className={`fx-chip ${packFilter === "all" ? "is-active" : ""}`}
          onClick={() => setPackFilter("all")}
        >
          {t("全部")}
        </button>
        {packs.map((pack) => (
          <button
            key={pack.id}
            type="button"
            className={`fx-chip ${packFilter === pack.id ? "is-active" : ""}`}
            onClick={() => setPackFilter(pack.id)}
          >
            <i className="fx-dot" style={{ background: pack.palette.accent }} aria-hidden />
            {t(pack.shortName)}
          </button>
        ))}
      </div>

      {/* 7 Object Purpose Pills (Replaces clunky dropdown!) */}
      <div className="fx-slot-strip" role="tablist" aria-label={t("按包装用途筛选")}>
        {SLOTS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={slot === s.id}
            className={`fx-slot-pill ${slot === s.id ? "is-active" : ""}`}
            onClick={() => setSlot(s.id)}
          >
            {t(s.label)}
          </button>
        ))}
      </div>

      {/* Contextual Director Shortcut: One-click bookmark-bound chapter cards */}
      {slot === "chapter" && (
        <button
          type="button"
          className="fx-director-cta"
          disabled={!project || bookmarkCount === 0}
          onClick={handleGenerateChapters}
        >
          <Bookmark size={13} aria-hidden />
          <span>
            {bookmarkCount > 0
              ? t("按 {count} 个书签一键生成章节卡", { count: bookmarkCount })
              : t("先按 M 添加书签，即可一键生成章节卡")}
          </span>
        </button>
      )}

      {/* One-line contextual hint for direct-apply slots */}
      {slot === "pack" && (
        <div className="fx-inline-tip">
          <Layers size={12} aria-hidden />
          <span>{t("点击即刻切换全片包装（字幕 · 书签条 · 按键 · 图文），保留全部内容。")}</span>
        </div>
      )}
      {slot === "subtitle" && (
        <div className="fx-inline-tip">
          <Sparkles size={12} aria-hidden />
          <span>{t("字幕中用 *重点词* 包裹即可触发该风格招牌高亮（每句一个）。")}</span>
        </div>
      )}

      {/* Optional L1 / L2 Custom Style Pack Drawer */}
      {customOpen && (
        <div className="fx-custom-drawer">
          <div className="fx-custom-title">{t("派生 / 导入自定义风格")}</div>
          <div className="fx-custom-row">
            <select
              value={customBase}
              aria-label={t("基底风格")}
              onChange={(e) => setCustomBase(e.target.value as BuiltinPackId)}
            >
              <option value="acid">{t("街头酸性")}</option>
              <option value="doodle">{t("涂鸦小剧场")}</option>
              <option value="zine">{t("潮漫手册")}</option>
              <option value="marker">{t("荧光马克笔")}</option>
              <option value="gallery">{t("Gallery 正式")}</option>
              <option value="galleryPop">{t("Gallery 涂鸦")}</option>
            </select>
            <input
              type="color"
              className="fx-color-pick"
              value={customAccent}
              aria-label={t("强调色")}
              onChange={(e) => setCustomAccent(e.target.value)}
            />
          </div>
          <div className="fx-custom-row">
            <input
              type="text"
              value={customName}
              maxLength={24}
              placeholder={t("命名新变体，如：电光粉马克笔")}
              onChange={(e) => setCustomName(e.target.value)}
            />
            <button type="button" className="fx-btn-primary" onClick={saveDerivedPack}>
              {t("保存")}
            </button>
          </div>
          <details className="fx-json-details">
            <summary>{t("JSON 风格包导入（L2 扩展）")}</summary>
            <textarea
              rows={4}
              value={jsonInput}
              placeholder={t("粘贴风格包 JSON…")}
              onChange={(e) => setJsonInput(e.target.value)}
            />
            <div className="fx-custom-row">
              <button
                type="button"
                onClick={() => {
                  const sample = exampleCustomPackJson();
                  setJsonInput(sample);
                  void navigator.clipboard?.writeText(sample).catch(() => {});
                }}
              >
                <Copy size={12} /> {t("填入示例")}
              </button>
              <button type="button" className="fx-btn-primary" disabled={!jsonInput.trim()} onClick={importJsonPack}>
                {t("导入")}
              </button>
            </div>
          </details>
          {customError && <div className="fx-custom-error">{customError}</div>}
        </div>
      )}

      {/* High-craft 16:9 Live Preview Cards */}
      </div>
      <div className="fx-gallery-scroll">
      <div
        className="fx-gallery-grid"
        style={{ ["--fx-card-size" as string]: `${cardSize}px` }}
      >
        {items.map((item) => {
          const active = isItemActive(item);
          const replaceable = canReplaceSelected(item);
          return (
            <article
              key={item.key}
              className={`fx-card ${active ? "is-active" : ""}`}
              style={{ ["--pack-accent" as string]: item.pack.palette.accent }}
              onMouseEnter={() => setHoveredKey(item.key)}
              onMouseLeave={() => setHoveredKey((cur) => (cur === item.key ? null : cur))}
            >
              <button
                type="button"
                className="fx-card-main"
                disabled={!project}
                onClick={() => applyItem(item)}
              >
                <div className="fx-card-canvas">
                  <PackThumbnail item={item} light={light} hovered={hoveredKey === item.key} />
                  {active && (
                    <span className="fx-badge-active">
                      <Check size={10} /> {t("使用中")}
                    </span>
                  )}
                  <span className="fx-badge-action">
                    {item.globalAction ? t("点击应用") : t("+ 添加")}
                  </span>
                </div>
                <div className="fx-card-meta">
                  <div className="fx-card-title">
                    <i className="fx-dot" style={{ background: item.pack.palette.accent }} aria-hidden />
                    <span>{t(item.title)}</span>
                  </div>
                  <div className="fx-card-sub">{t(item.subtitle)}</div>
                </div>
              </button>

              {(replaceable || (item.pack.custom && item.slot === "pack")) && (
                <div className="fx-card-actions">
                  {replaceable && (
                    <button
                      type="button"
                      className="fx-mini-action"
                      title={t("原地替换为当前风格，保留内容与位置")}
                      onClick={() => replaceSelectedWith(item)}
                    >
                      <ArrowLeftRight size={11} /> {t("换肤")}
                    </button>
                  )}
                  {item.pack.custom && item.slot === "pack" && (
                    <button
                      type="button"
                      className="fx-mini-action is-danger"
                      title={t("删除此自定义风格")}
                      onClick={() => {
                        try {
                          removeCustomPack(item.pack.id);
                        } catch (error) {
                          onToast?.(String(error));
                          return;
                        }
                        if (packFilter === item.pack.id) setPackFilter("all");
                      }}
                    >
                      <Trash2 size={11} /> {t("删除")}
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {!items.length && (
        <div className="fx-empty-note">{t("没有匹配的风格包装，试试清空搜索词。")}</div>
      )}
      </div>

      {/* Bottom Preview Card Size Slider — matches MaterialLibrary 1:1 */}
      <div className="material-size-control fx-size-control">
        <input
          className="material-library-size-slider"
          type="range"
          aria-label={t("特效预览尺寸")}
          title={t("特效预览尺寸")}
          min={120}
          max={320}
          step={16}
          value={cardSize}
          onChange={(e) => {
            const next = Number(e.target.value);
            setCardSize(next);
            try { localStorage.setItem(FX_CARD_SIZE_KEY, String(next)); } catch { /* ignore */ }
          }}
        />
      </div>

      </>}
      {/* Shared Right-Edge Resizer — matches MaterialLibrary 1:1 */}
      {onWidthChange && (
        <div
          className="material-library-resizer"
          role="separator"
          aria-label={t("调整特效库宽度")}
          aria-orientation="vertical"
          aria-valuemin={220}
          aria-valuemax={maxWidth}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            resizeRef.current = { startX: event.clientX, width };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!resizeRef.current) return;
            event.preventDefault();
            onWidthChange(resizeRef.current.width + event.clientX - resizeRef.current.startX);
          }}
          onPointerUp={(event) => {
            resizeRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          }}
          onPointerCancel={() => {
            resizeRef.current = null;
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              onWidthChange(width - 20);
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              onWidthChange(width + 20);
            }
          }}
        />
      )}
    </section>
  );
}
