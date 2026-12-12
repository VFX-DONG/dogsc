import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, Copy, Pencil, Play, Plus, Scissors, Trash2 } from "lucide-react";
import { t } from "../../i18n";
import { timecode } from "../../model";
import { emptyTextIds, renamedMarkers, type NameMode } from "../textObjects";
import type { TextPanelProps } from "./TextPanel";

export function TextObjectMenu({ project, tools, markerColors, editLive, onSeek, copy, split, merge, insert, canMerge, append }: Pick<TextPanelProps, "project" | "tools" | "markerColors" | "editLive" | "onSeek"> & {
  copy: () => void; split: () => void; merge: () => void; insert: () => void; canMerge: boolean; append: () => void;
}) {
  const { menu, tab, setMenu } = tools;
  const ref = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [mode, setMode] = useState<NameMode>("number");
  const [text, setText] = useState("");
  const dirty = useRef(false);
  const finish = () => {
    if (!dirty.current) return;
    dirty.current = false;
    editLive(() => {}, true);
  };
  const close = () => { finish(); setMenu(null); };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !menu) return;
    const place = () => {
      el.style.left = Math.max(6, Math.min(menu.x, window.innerWidth - el.offsetWidth - 8)) + "px";
      el.style.top = Math.max(6, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8)) + "px";
    };
    const outside = (e: PointerEvent) => { if (!el.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault(); e.stopPropagation(); close();
      }
    };
    const observer = new ResizeObserver(place);
    observer.observe(el);
    place();
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", close);
    return () => {
      finish(); observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", close);
    };
  }, [menu]);
  if (!project || !menu) return null;
  const bookmarks = tab === "bookmarks";
  const ids = bookmarks ? tools.markerIds : tools.subtitleIds;
  const count = ids.length, multi = count > 1;
  const markers = project.markers.filter(m => ids.includes(m.id));
  const marker = markers.find(m => m.id === menu.id);
  const cue = project.subtitles?.find(s => s.id === menu.id);
  const empty = emptyTextIds(project, tab).length;
  const names = renaming ? renamedMarkers(project, ids, mode, text) : new Map<string,string>();
  const run = (fn: () => void) => { close(); fn(); };
  const at = menu.time ?? cue?.start ?? 0;
  const del = bookmarks ? t("删除书签") : t("删除字幕");
  const clean = bookmarks ? t("删除空书签") : t("删除空字幕");
  return createPortal(
    <div ref={ref} className="text-object-menu insp-modern" role="menu" tabIndex={-1}
      aria-label={bookmarks ? t("书签") : t("字幕")} onPointerDown={e => e.stopPropagation()}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}
      onKeyDown={e => e.stopPropagation()}>
      {multi && <strong>{bookmarks ? t("已选 {count} 个书签", { count }) : t("已选 {count} 条", { count })}</strong>}
      {renaming ? <form onSubmit={e => {
        e.preventDefault();
        run(() => tools.atomic(p => {
          for (const m of p.markers) if (names.has(m.id)) m.name = names.get(m.id) || undefined;
        }));
      }}>
        <strong>{t("批量修改名称")}</strong>
        <input autoFocus value={text} aria-label={t("书签名称")} placeholder={t("书签名称")} onChange={e => setText(e.target.value)} />
        <div className="text-name-modes">
          {([["same", t("统一名称")], ["number", t("自动编号")], ["prefix", t("添加前缀")], ["suffix", t("添加后缀")]] as const).map(([key,label]) =>
            <button type="button" key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>{label}</button>)}
        </div>
        <small>{t("预览")}</small>
        <div className="text-name-preview">{Array.from(names, ([id, name]) => <div key={id}>{name || t("未命名")}</div>)}</div>
        <footer><button type="button" onClick={close}>{t("取消")}</button><button type="submit" className="apply">{t("应用")}</button></footer>
      </form> : <>
        {menu.ruler && (menu.stack?.length ?? 0) > 1 && <select aria-label={t("同位置书签")} value={multi ? "" : menu.id}
          onChange={e => {
            const id = e.target.value;
            finish(); tools.select("bookmarks", [id]); setMenu({ ...menu, id });
          }}>
          {multi && <option value="" disabled>{t("同位置书签")}</option>}
          {menu.stack!.map(id => project.markers.find(m => m.id === id)).map(m => m &&
            <option value={m.id} key={m.id}>{m.number} · {m.name || t("未命名")}</option>)}
        </select>}
        {menu.ruler && marker && !multi && <input autoFocus aria-label={t("书签名称")} value={marker.name?.replace(/\r\n?|\n/g, " ") || ""}
          placeholder={t("章节 {n}", { n: marker.number })} onFocus={e => e.target.select()}
          onChange={e => {
            const name = e.target.value;
            dirty.current = true;
            editLive(p => { const m = p.markers.find(m => m.id === marker.id); if (m) m.name = name || undefined; }, false);
          }} onBlur={finish} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) close(); }} />}
        {!!count && !multi && !menu.ruler && <button onClick={() => run(() => onSeek(at))}><Play />{t("跳到 {time}", { time: timecode(at) })}</button>}
        {bookmarks ? <>
          {!!count && <div className="text-marker-palette" role="group" aria-label={t("书签颜色")}>
            {markerColors.map((color,i) => <button key={color} style={{ background: color }}
              aria-label={[t("蓝色"),t("红色"),t("橙色"),t("绿色"),t("紫色"),t("粉色")][i] ?? color}
              aria-pressed={markers.length > 0 && markers.every(m => (m.color || markerColors[0]) === color)}
              onClick={() => run(() => {
                tools.setColor(color);
                tools.atomic(p => { for (const m of p.markers) if (ids.includes(m.id)) m.color = color; });
              })} />)}
          </div>}
          {multi && <button onClick={() => setRenaming(true)}><Pencil />{t("批量修改名称")}</button>}
          <button role="menuitemcheckbox" aria-checked={tools.showNames} onClick={() => tools.setShowNames(!tools.showNames)}>
            <Check />{t("始终显示书签名称")}
          </button>
          {!menu.ruler && <button onClick={() => run(copy)}><Copy />{t("复制章节目录")}</button>}
        </> : <>
          {!!count && <button onClick={() => run(() => tools.details(menu.id ?? ids[0], at, multi))}><Pencil />{multi ? t("批量编辑样式") : t("编辑字幕样式")}</button>}
          {cue && !multi && <>
            <details className="text-menu-timing">
              <summary>{t("精确调整时间")}</summary>
              {(["start", "duration"] as const).map(field => (
                <label key={field}>{field === "start" ? t("起始时间") : t("时长")}
                  <input type="number" step={1 / Math.max(1, project.fps)}
                    min={field === "duration" ? 1 / Math.max(1, project.fps) : 0}
                    defaultValue={Number(cue[field].toFixed(6))}
                    onChange={e => {
                      const value = e.currentTarget.valueAsNumber;
                      if (!Number.isFinite(value) || value < Number(e.currentTarget.min)) return;
                      dirty.current = true;
                      editLive(p => {
                        const target = p.subtitles?.find(s => s.id === cue.id);
                        if (target) target[field] = value;
                      }, false);
                    }}
                    onBlur={e => { finish(); e.currentTarget.value = String(Number(cue[field].toFixed(6))); }}
                    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />
                </label>
              ))}
            </details>
            <button onClick={() => run(insert)}><Plus />{t("在后面插入新句")}</button>
            <button disabled={cue.duration < 0.6} onClick={() => run(split)}><Scissors />{t("拆分为两句")}</button>
            <button disabled={!canMerge} onClick={() => run(merge)}>{t("与下一句合并")}</button>
          </>}
          {!multi && <button onClick={() => run(append)}><Plus />{t("追加到末尾")}</button>}
        </>}
        {!!count && !menu.ruler && <>
          <hr />
          <button onClick={() => run(() => tools.convert(tab, ids, true))}>
            <Copy />{bookmarks ? t("转为字幕并保留书签") : t("转为书签并保留字幕")}
          </button>
          <button onClick={() => run(() => tools.convert(tab, ids, false))}>
            <ArrowRight />{bookmarks ? t("转为字幕并移除书签") : t("转为书签并移除字幕")}
          </button>
        </>}
        <hr />
        {!!count && <button className="danger" onClick={() => run(() => void tools.remove(tab, ids))}><Trash2 />{del}{multi && ` (${count})`}</button>}
        {!menu.ruler && <button className="danger" disabled={!empty} onClick={() => run(() => void tools.remove(tab, [], true))}><Trash2 />{clean} ({empty})</button>}
      </>}
    </div>, document.body);
}
