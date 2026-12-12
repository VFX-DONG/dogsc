import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Copy, Download, Highlighter, Layers, Plus, Search, Sparkles, Type, Upload } from "lucide-react";
import { ChapterSuggestions } from "./ChapterSuggestions";
import { selectRows, type Modifiers, type TextTab, type TextMenu } from "../textObjects";
import { TextObjectMenu } from "./TextObjectMenu";
import { chapterBarOf, copyDirectoryText, formatChapterDirectory } from "../../chapterBar";
import { t } from "../../i18n";
import { timecode, totalDuration, uid, type Project } from "../../model";
import {
  generateChapterCardsFromBookmarks,
  listStylePacks,
  toggleSubtitleHighlightRange,
} from "../../packaging";
import { type Subtitle } from "../../subtitles";
import { recordingMarkerRows } from "../../timelineAssistModel";
import {
  EmptyState,
  InspectorHeader,
  SegmentedField,
  ToolbarButton,
  useInspectorScroll,
} from "../../ui/inspector";

import { TextRail } from "./TextRail";
import type { TimingTarget } from "./textTiming";
import { useTextTiming } from "./useTextTiming";

export interface TextTools {
  markerColor?: string;
  tab: TextTab;
  openTab: (tab: TextTab) => void;
  query: string;
  setQuery: (value: string) => void;
  subtitleIds: string[];
  markerIds: string[];
  anchors: Partial<Record<TextTab, string>>;
  select: (tab: TextTab, ids: string[], anchor?: string) => void;
  menu: TextMenu | null;
  setMenu: (menu: TextMenu | null) => void;
  remove: (tab: TextTab, ids: string[], empty?: boolean) => Promise<void>;
  convert: (tab: TextTab, ids: string[], keep: boolean) => void;
  atomic: (fn: (p: Project) => void) => void;
  showNames: boolean;
  setShowNames: (show: boolean) => void;
  setColor: (color: string) => void;
  pause: () => void;
  details: (id: string, at: number, batch: boolean) => void;
  clock: ReturnType<typeof import("../../playbackClock").createPlaybackClock>;
  playing: boolean;
  snap: boolean;
  seekVersion: number;
  focus: { id: string; tab: TextTab; revealOnly?: boolean } | null;
  consumeFocus: () => void;
  insertAt: (time: number) => void;
  cancelLive: () => void;
}

export interface TextPanelProps {
  onKeys?:()=>void;
  tools: TextTools;
  project: Project | null;
  native: boolean;
  markerColors: readonly string[];
  edit: (fn: (p: Project) => void) => void;
  editLive: (fn: (p: Project) => void, commit: boolean) => void;
  onSeek: (time: number) => void;
  onAddSubtitle: () => void;
  onAddMarker: () => void;
  onImportSrt: () => void;
  onExportSrt: () => void;
  onToast: (message: string) => void;
}

function compactStamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 1e-6));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/**
 * Right-rail "文本" panel for high-density batch management of Subtitles and Bookmarks.
 * Sorted chronologically by start time; compact index + timestamp on the left,
 * full-width editable text on the right, and all secondary actions tucked into ContextMenu.
 */
export function TextPanel({
  tools, onKeys,
  project,
  native,
  markerColors,
  edit,
  editLive,
  onSeek,
  onAddSubtitle,
  onAddMarker,
  onImportSrt,
  onExportSrt,
  onToast,
}: TextPanelProps) {
  const { tab, query, setQuery, menu } = tools;
  const [suggesting,setSuggesting]=useState(false);
  useLayoutEffect(()=>setSuggesting(false),[tab,project?.id,project?.timelineLibrary?.activeId]);
  const selected = tab === "bookmarks" ? tools.markerIds : tools.subtitleIds;
  const scroll = useInspectorScroll(`text-${project?.id}-${project?.timelineLibrary?.activeId}-${tab}`);
  const duration = project ? totalDuration(project) : 0;

  const sortedSubtitles = useMemo(
    () =>
      [...((project?.subtitles as Subtitle[] | undefined) || [])].sort(
        (a, b) => a.start - b.start,
      ),
    [project?.subtitles],
  );

  const sortedMarkers = useMemo(
    () => recordingMarkerRows(project),
    [project],
  );

  const filteredSubtitles = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedSubtitles;
    return sortedSubtitles.filter(
      (item) => item.text.toLowerCase().includes(q) || timecode(item.start).includes(q),
    );
  }, [sortedSubtitles, query]);

  const filteredMarkers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedMarkers;
    return sortedMarkers.filter((row) => {
      const m = project?.markers.find((x) => x.id === row.markerId);
      const name = (m?.name || row.label).toLowerCase();
      return name.includes(q) || row.timestamp.includes(q);
    });
  }, [sortedMarkers, project?.markers, query]);

  const updateSubtitle = (id: string, patch: Partial<Subtitle>, commit: boolean) => {
    editLive((p) => {
      const target = (p.subtitles as Subtitle[] | undefined)?.find((s) => s.id === id);
      if (target) Object.assign(target, patch);
    }, commit);
  };

  const rows = useMemo<TimingTarget[]>(() => tab === "subtitles"
    ? filteredSubtitles.map(({ id, start, duration }) => ({ id, start, duration }))
    : filteredMarkers.map(row => ({ id: row.markerId, start: row.outputTime })),
    [tab, filteredSubtitles, filteredMarkers]);
  const timing = useTextTiming(scroll.ref, rows, { project, tools, edit, editLive }, tab);
  const dirtyField = useRef(false);
  const commitField = () => {
    if (!dirtyField.current) return;
    dirtyField.current = false;
    editLive(() => {}, true);
  };
  const order = [...new Set(rows.map(row => row.id))];
  const select = (id: string, keys: Modifiers) => {
    const anchor = tools.anchors[tab] ?? selected[0];
    tools.select(tab, selectRows(order, selected, anchor, id, keys), keys.shiftKey ? anchor : id);
  };
  const pendingFocus = useRef<TextTools["focus"]>(null);
  useLayoutEffect(() => {
    if (tools.focus) {
      pendingFocus.current = tools.focus;
      setQuery("");
      tools.consumeFocus();
    }
    const request = pendingFocus.current;
    if (!request || query || tab !== request.tab) return;
    const index = rows.findIndex(row => row.id === request.id);
    const input = scroll.ref.current?.querySelectorAll<HTMLElement>(".text-compact-input")[index];
    if (!input) return;
    pendingFocus.current = null;
    if (!request.revealOnly) input.focus({ preventScroll: true });
    input.scrollIntoView({ block: "nearest" });
  }, [tools.focus, tab, query, rows]);
  const previousMenu = useRef(menu);
  useLayoutEffect(() => {
    if (previousMenu.current && !menu && document.activeElement === document.body)
      scroll.ref.current?.focus({ preventScroll: true });
    previousMenu.current = menu;
  }, [menu]);
  const context = (e: React.MouseEvent, row?: TimingTarget) => {
    e.preventDefault(); e.stopPropagation();
    if (row && !selected.includes(row.id)) select(row.id, {});
    if (!row) tools.select(tab, []);
    tools.setMenu({ x: e.clientX, y: e.clientY, id: row?.id, time: row?.start });
  };
  const rowProps = (index: number) => {
    const row = rows[index];
    return {
      className: "text-compact-row" + (selected.includes(row.id) ? " is-selected" : ""),
      onContextMenu: (e: React.MouseEvent) => context(e, row),
      onPointerDownCapture: (e: React.PointerEvent) => {
        if (e.button === 2) { e.preventDefault(); return; }
        if (e.button !== 0) return;
        const target = e.target as HTMLElement;
        if (e.ctrlKey || e.metaKey || e.shiftKey) {
          e.preventDefault();
          scroll.ref.current?.focus({ preventScroll: true });
          if (!target.closest("[data-time-index]")) select(row.id, e);
        } else {
          select(row.id, {});
          if (!target.closest("button,input,textarea")) scroll.ref.current?.focus({ preventScroll: true });
        }
      },
      onClickCapture: (e: React.MouseEvent) => {
        if ((e.ctrlKey || e.metaKey || e.shiftKey) && !(e.target as HTMLElement).closest("[data-time-index]")) {
          e.preventDefault(); e.stopPropagation();
        }
      },
    };
  };
  const listKeys = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.defaultPrevented || (e.target as HTMLElement).closest('[role="menu"]')) return;
    if ((e.target as HTMLElement).matches("input,textarea")) {
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation(); scroll.ref.current?.focus({ preventScroll: true });
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") tools.select(tab, order, order[0]);
    else if (e.key === "Escape") tools.select(tab, []);
    else if (e.key === "Delete" || e.key === "Backspace") void tools.remove(tab, selected);
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  const insertSubtitleAfter = (item: Subtitle) => tools.insertAt(item.start + item.duration);
  const timeControl = (index: number, number: number, color?: string) => {
    const row = rows[index];
    if (timing.precise?.id === row.id && timing.precise.start === row.start) return (
      <input className="text-precise-time" autoFocus aria-label={t("起始时间")}
        defaultValue={row.start.toFixed(3)} onFocus={e => e.target.select()}
        onBlur={e => timing.submit(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Escape") { e.stopPropagation(); e.currentTarget.value = ""; e.currentTarget.blur(); }
          if (e.key === "Enter") e.currentTarget.blur();
        }} />
    );
    return (
      <button type="button" className="text-compact-meta" data-time-index={index}
        title={timecode(row.start) + " · " + (row.duration !== undefined ? t("滚轮调整时长") + " " + row.duration.toFixed(3) + "s" : t("滚轮移动书签")) + "\n" + t("单击跳转，拖动调整起点，双击输入时间。Shift 精调，Ctrl 粗调，Esc 取消")}
        onClick={e => timing.click(() => {
          if (e.ctrlKey || e.metaKey || e.shiftKey) select(row.id, e);
          else { select(row.id, {}); onSeek(row.start); }
          scroll.ref.current?.focus({ preventScroll: true });
        })}
        onDoubleClick={() => timing.setPrecise(row)}
        onKeyDown={e => { if (e.key === "F2") timing.setPrecise(row); }}>
        <span className="text-compact-idx">
          {color && <i className="text-marker-dot" style={{ background: color }} aria-hidden />}
          {number}
        </span>
        <time>{compactStamp(row.start)}</time>
      </button>
    );
  };

  const splitSubtitle = (item: Subtitle) => {
    if (item.duration < 0.6) return;
    const half = Number((item.duration / 2).toFixed(2));
    const lines = item.text.split("\n");
    let firstText = item.text;
    let secondText = "";
    if (lines.length >= 2) {
      const mid = Math.ceil(lines.length / 2);
      firstText = lines.slice(0, mid).join("\n");
      secondText = lines.slice(mid).join("\n");
    } else if (item.text.length >= 4) {
      const mid = Math.ceil(item.text.length / 2);
      firstText = item.text.slice(0, mid).trim();
      secondText = item.text.slice(mid).trim();
    }
    const second: Subtitle = {
      id: uid(),
      start: Number((item.start + half).toFixed(3)),
      duration: Number((item.duration - half).toFixed(3)),
      text: secondText,
      transition: 0,
      ...(item.style ? { style: { ...item.style } } : {}),
    };
    tools.atomic((p) => {
      const list = (p.subtitles as Subtitle[] | undefined) || [];
      const target = list.find((s) => s.id === item.id);
      if (target) {
        target.duration = half;
        target.text = firstText;
      }
      p.subtitles = [...list, second];
    });
    pendingFocus.current = { id: second.id, tab: "subtitles" };
    tools.select("subtitles", [second.id]); onSeek(second.start);
  };

  const mergeSubtitleWithNext = (item: Subtitle) => {
    const idx = sortedSubtitles.findIndex((s) => s.id === item.id);
    if (idx < 0 || idx + 1 >= sortedSubtitles.length) return;
    const next = sortedSubtitles[idx + 1];
    const combinedEnd = Math.max(item.start + item.duration, next.start + next.duration);
    const mergedText = [item.text.trim(), next.text.trim()].filter(Boolean).join(" ");
    tools.atomic((p) => {
      const list = (p.subtitles as Subtitle[] | undefined) || [];
      const target = list.find((s) => s.id === item.id);
      if (target) {
        target.duration = Number(Math.max(0.3, combinedEnd - target.start).toFixed(3));
        target.text = mergedText;
      }
      p.subtitles = list.filter((s) => s.id !== next.id);
    });
  };

  const copyChapterDirectory = () => {
    const text = formatChapterDirectory(project);
    if (!text) return;
    void copyDirectoryText(text).then(()=>onToast(t("已复制章节目录")),error=>onToast(t("复制失败：{a}",{a:String(error)})));
  };

  const cueIndex = sortedSubtitles.findIndex(s => s.id === menu?.id);
  const cue = sortedSubtitles[cueIndex];
  const total = tab === "subtitles" ? sortedSubtitles.length : new Set(sortedMarkers.map(row => row.markerId)).size;
  const packs = useMemo(() => listStylePacks(), []);
  const chBar = chapterBarOf(project);
  const activeSubtitlePack = project?.subtitleStyle?.packId;
  const focusedSubtitleRef = useRef<{ id: string; el: HTMLTextAreaElement } | null>(null);

  const highlightFocusedSubtitle = () => {
    const activeEl = focusedSubtitleRef.current;
    const targetId = activeEl?.id || selected[0];
    if (!targetId) return;
    const item = sortedSubtitles.find((s) => s.id === targetId);
    if (!item) return;
    const el = activeEl?.id === targetId ? activeEl.el : null;
    const selStart = el ? el.selectionStart ?? item.text.length : 0;
    const selEnd = el ? el.selectionEnd ?? item.text.length : 0;
    const next = toggleSubtitleHighlightRange(item.text, selStart, selEnd);
    if (next.text === item.text) return;
    updateSubtitle(item.id, { text: next.text }, true);
    if (el) {
      requestAnimationFrame(() => {
        el.focus({ preventScroll: true });
        el.setSelectionRange(next.start, next.end);
      });
    }
  };

  const applySubtitlePackQuick = (packId: string | undefined) => {
    if (!project) return;
    const pack = packId ? packs.find((p) => p.id === packId) : undefined;
    tools.atomic((p) => {
      p.subtitleStyle = {
        ...(p.subtitleStyle ?? {}),
        packId: pack?.id,
        packAccent: pack?.palette.accent,
        ...(pack ? { font: pack.font } : {}),
      };
      for (const s of p.subtitles ?? []) {
        if (!s.style) continue;
        delete s.style.packId;
        delete s.style.packAccent;
        if (!Object.keys(s.style).length) delete s.style;
      }
    });
  };

  const updateChapterBarQuick = (patch: Partial<ReturnType<typeof chapterBarOf>>) => {
    if (!project) return;
    tools.atomic((p) => {
      p.chapterBar = { ...chapterBarOf(p), ...patch };
    });
  };

  const generateChapterCards = () => {
    if (!project) return;
    let count = 0;
    let skipped = 0;
    tools.atomic((p) => {
      const res = generateChapterCardsFromBookmarks(p);
      count = res.created.length;
      skipped = res.skipped;
    });
    if (count > 0) onToast(t("已按书签生成 {count} 张联动章节卡", { count }));
    else if (skipped > 0) onToast(t("所有书签均已绑定章节卡"));
    else onToast(t("请先按 M 添加书签，再一键生成章节卡"));
  };

  return (
    <div className="insp-root insp-panel-shell" onKeyDown={listKeys}>
      <InspectorHeader
        title={t("文本")}
        scope="project"
        scopeLabel={selected.length > 1 ? t("已选 {count} / {total}", { count: selected.length, total }) :
          tab === "subtitles"
            ? t("{count} 条字幕", { count: sortedSubtitles.length })
            : t("{count} 个书签", { count: total })
        }
      />

      <div className="insp-panel-switch">
        <SegmentedField
          value={tab}
          onChange={(val) => { if(String(val)==="keys"){onKeys?.();return;} tools.openTab(val as TextTab); requestAnimationFrame(() => scroll.ref.current?.focus({ preventScroll: true })); }}
          options={[
            { value: "subtitles", label: `${t("字幕")} (${sortedSubtitles.length})`, icon: Type },
            { value: "bookmarks", label: `${t("书签")} (${new Set(sortedMarkers.map(row => row.markerId)).size})`, icon: Bookmark },
            {value:"keys",label:t("按键")},
          ]}
        />
      </div>

      <div className="text-panel-bar">
        <div className="text-panel-search">
          <Search size={12} aria-hidden />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tab === "subtitles" ? t("搜索字幕…") : t("搜索书签…")}
            aria-label={tab === "subtitles" ? t("搜索字幕") : t("搜索书签")}
          />
        </div>
        {tab === "subtitles" ? (
          <>
            <ToolbarButton
              icon={Highlighter}
              title={t("高亮选中词 (*重点词*) Ctrl+H")}
              ariaLabel={t("高亮选中词")}
              disabled={!project || !sortedSubtitles.length}
              onClick={highlightFocusedSubtitle}
            />
            <ToolbarButton
              icon={Plus}
              title={t("在播放头新建字幕 T")}
              ariaLabel={t("新建字幕 T")}
              variant="subtle"
              disabled={!project}
              onClick={onAddSubtitle}
            />
            <ToolbarButton
              icon={Upload}
              title={t("导入 SRT")}
              ariaLabel={t("导入 SRT")}
              disabled={!project || !native}
              onClick={onImportSrt}
            />
            <ToolbarButton
              icon={Download}
              title={t("导出 SRT")}
              ariaLabel={t("导出 SRT")}
              disabled={!sortedSubtitles.length || !native}
              onClick={onExportSrt}
            />
          </>
        ) : (
          <>
            <ToolbarButton
              icon={Plus}
              title={t("添加书签 M")}
              ariaLabel={t("添加书签 M")}
              variant="subtle"
              disabled={!project}
              onClick={onAddMarker}
            />
            <ToolbarButton
              icon={Sparkles}
              title={t("从字幕建议章节")}
              ariaLabel={t("从字幕建议章节")}
              active={suggesting}
              disabled={!project}
              onClick={()=>{tools.pause();tools.setMenu(null);setSuggesting(value=>!value);}}
            />
            <ToolbarButton
              icon={Copy}
              title={t("复制 B站/YouTube 章节目录")}
              ariaLabel={t("复制章节目录")}
              disabled={!sortedMarkers.length}
              onClick={copyChapterDirectory}
            />
          </>
        )}
      </div>

      {tab === "subtitles" && project && (
        <div className="pack-strip-bar" aria-label={t("字幕包装风格")}>
          <button
            type="button"
            className={`pack-pill ${!activeSubtitlePack ? "is-active" : ""}`}
            onClick={() => applySubtitlePackQuick(undefined)}
          >
            {t("基础")}
          </button>
          {packs.map((pack) => (
            <button
              key={pack.id}
              type="button"
              className={`pack-pill ${activeSubtitlePack === pack.id ? "is-active" : ""}`}
              onClick={() => applySubtitlePackQuick(pack.id)}
            >
              <i style={{ background: pack.palette.accent }} aria-hidden />
              {t(pack.shortName)}
            </button>
          ))}
        </div>
      )}

      {tab === "bookmarks" && project && (
        <div className="pack-bar-card">
          <div className="pack-bar-head">
            <label className="pack-bar-toggle">
              <input
                type="checkbox"
                checked={chBar.enabled}
                onChange={(e) =>
                  updateChapterBarQuick({
                    enabled: e.target.checked,
                    packId: chBar.packId || project.activePackId || "marker",
                  })
                }
              />
              <span>{t("画面章节进度条")}</span>
            </label>
            <div className="pack-bar-pos">
              <button
                type="button"
                className={`pack-mini-btn ${chBar.position === "bottom" ? "is-active" : ""}`}
                onClick={() => updateChapterBarQuick({ position: "bottom" })}
              >
                {t("底部")}
              </button>
              <button
                type="button"
                className={`pack-mini-btn ${chBar.position === "top" ? "is-active" : ""}`}
                onClick={() => updateChapterBarQuick({ position: "top" })}
              >
                {t("顶部")}
              </button>
            </div>
          </div>
          <div className="pack-strip-bar is-compact">
            {packs.map((pack) => (
              <button
                key={pack.id}
                type="button"
                className={`pack-pill ${chBar.enabled && chBar.packId === pack.id ? "is-active" : ""}`}
                onClick={() =>
                  updateChapterBarQuick({
                    enabled: true,
                    packId: pack.id,
                    fillColor: pack.palette.accent,
                  })
                }
              >
                <i style={{ background: pack.palette.accent }} aria-hidden />
                {t(pack.shortName)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="pack-gen-chapters"
            disabled={!sortedMarkers.length}
            onClick={generateChapterCards}
          >
            <Layers size={12} aria-hidden />
            <span>{t("按书签一键生成联动章节卡")}</span>
          </button>
        </div>
      )}

      {suggesting && tab==="bookmarks" && project && <ChapterSuggestions project={project}
        color={tools.markerColor || markerColors[0] || "#5b8ee0"} atomic={tools.atomic}
        seek={at=>{tools.pause();onSeek(at);}} cancel={()=>setSuggesting(false)}
        done={ids=>{
          setSuggesting(false);
          if(!ids.length)return;
          setQuery("");tools.select("bookmarks",ids);
          onToast(t("已添加 {count} 个章节书签",{count:ids.length}));
        }}/>}
      {timing.feedback && (
        <output className="text-time-feedback" style={{
          left: Math.min(window.innerWidth - 225, timing.feedback.x + 12),
          top: Math.max(8, timing.feedback.y - 40),
        }}>
          {timing.feedback.field === "duration" ? t("时长") : t("起始时间")} {timing.feedback.original.toFixed(3)} → {timing.feedback.value.toFixed(3)}s
          {" ("}{timing.feedback.value >= timing.feedback.original ? "+" : ""}{(timing.feedback.value - timing.feedback.original).toFixed(3)}s)
        </output>
      )}
      <div className="insp-panel-body insp-scroll text-panel-list" {...scroll} tabIndex={0}
        onContextMenu={e => context(e)}
        onPointerDown={e => {
          if (e.button === 0 && !(e.target as HTMLElement).closest(".text-compact-row")) {
            tools.select(tab, []); scroll.ref.current?.focus({ preventScroll: true });
          }
        }}>
        <TextRail list={scroll.ref} rows={rows} tools={tools} tab={tab} />
        {tab === "subtitles" ? filteredSubtitles.length ? filteredSubtitles.map((item, index) => (
          <div key={item.id} {...rowProps(index)} title={t("右键展开更多操作 · Ctrl+Enter 后方续加")}>
            {timeControl(index, sortedSubtitles.indexOf(item) + 1)}
            <textarea className="text-compact-input" rows={Math.min(4, Math.max(1, item.text.split("\n").length))}
              value={item.text} placeholder={t("输入字幕内容…（*重点词* 可高亮）")} aria-label={t("字幕正文")}
              onFocus={e => { focusedSubtitleRef.current = { id: item.id, el: e.currentTarget }; if (!selected.includes(item.id)) select(item.id, {}); }}
              onChange={e => { dirtyField.current = true; updateSubtitle(item.id, { text: e.target.value }, false); }}
              onBlur={commitField}
              onKeyDown={e => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "h" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  const el = e.currentTarget;
                  const next = toggleSubtitleHighlightRange(item.text, el.selectionStart ?? 0, el.selectionEnd ?? 0);
                  if (next.text !== item.text) {
                    updateSubtitle(item.id, { text: next.text }, true);
                    requestAnimationFrame(() => el.setSelectionRange(next.start, next.end));
                  }
                  return;
                }
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault(); commitField(); insertSubtitleAfter(item);
                }
              }} />
          </div>
        )) : <EmptyState icon={Type} title={sortedSubtitles.length ? t("未找到匹配字幕") : t("暂无字幕")}
          description={t("按 T 或点上方 + 新建字幕；每条字幕右键可拆分、合并或删除。")} />
        : filteredMarkers.length ? filteredMarkers.map((row, index) => {
          const item = project?.markers.find(m => m.id === row.markerId);
          return <div key={row.key} {...rowProps(index)} title={t("右键可换色、复制章节目录或删除")}>
            {timeControl(index, row.number, item?.color || markerColors[0] || "#5b8ee0")}
            <input type="text" className="text-compact-input is-single" value={item?.name?.replace(/\r\n?|\n/g, " ") || ""}
              placeholder={t("章节 {n}", { n: row.number })} aria-label={t("书签名称")}
              onFocus={() => { if (!selected.includes(row.markerId)) select(row.markerId, {}); }}
              onChange={e => {
                if (!dirtyField.current && tools.playing) tools.pause();
                dirtyField.current = true;
                const name = e.target.value;
                editLive(p => {
                  const target = p.markers.find(m => m.id === row.markerId);
                  if (target) target.name = name || undefined;
                }, false);
              }}
              onBlur={commitField}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) scroll.ref.current?.focus({ preventScroll: true });
              }} />
          </div>;
        }) : <EmptyState icon={Bookmark} title={sortedMarkers.length ? t("未找到匹配书签") : t("暂无书签")}
          description={t("按 M 或点上方 + 添加书签；命名后可一键驱动画面章节进度条。")} />}
      </div>
      {menu && <TextObjectMenu key={menu.id ?? "empty"} project={project} tools={tools} markerColors={markerColors}
        editLive={editLive} onSeek={onSeek} copy={copyChapterDirectory}
        split={() => splitSubtitle(cue)} merge={() => mergeSubtitleWithNext(cue)} insert={() => insertSubtitleAfter(cue)}
        canMerge={cueIndex >= 0 && cueIndex + 1 < sortedSubtitles.length}
        append={() => tools.insertAt(sortedSubtitles.reduce((end, s) => Math.max(end, s.start + s.duration), 0))} />}
    </div>
  );
}
