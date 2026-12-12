import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Eye, Play, Star } from "lucide-react";
import type { EffectsLibraryProps } from "./EffectsLibrary";
import { GraphicGenerator } from "./GraphicGenerator";
import { BUILTINS, createGraphic, formatPreset, parsePreset, presetOf, replaceLook, type GraphicPreset } from "./effectPresets";
import { paintGraphic } from "./graphicPainter";
import { makeCallout } from "./visualOverlays";
import { isTrackLocked } from "./trackLayout";
import { t } from "./i18n";

const STORE = "dogsc.graphics.v1";
type Shelf = { mine: GraphicPreset[]; stars: string[]; recent: string[] };
const keyOf = (p: GraphicPreset) => p.style.component
  ? JSON.stringify([p.style.component.id, p.style.component.revision, p.name])
  : JSON.stringify([p.style.family, p.style.purpose, p.name]);

function loadShelf(): Shelf {
  const empty: Shelf = { mine: [], stars: [], recent: [] };
  try {
    const data = JSON.parse(localStorage.getItem(STORE) || "{}");
    for (const value of Array.isArray(data.mine) ? data.mine : []) {
      try { empty.mine.push(parsePreset(typeof value === "string" ? value : JSON.stringify(value))); }
      catch { /* One unreadable preset should not block the remaining cards. */ }
    }
    for (const key of ["stars", "recent"] as const)
      if (Array.isArray(data[key])) empty[key] = data[key].filter((id: unknown) => typeof id === "string");
  } catch { /* Storage is optional. */ }
  return empty;
}

function Artwork({ preset }: { preset: GraphicPreset }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current?.getContext("2d");
    if (!c) return;
    const item = makeCallout(0, 4);
    item.graphic = { ...preset.style, scale: 2.8 };
    item.accentColor = preset.accent;
    c.clearRect(0, 0, 360, 160);
    paintGraphic(c, item, { text: preset.text || preset.name, index: 1, age: 1 }, 1, 360, 160, 180, 70, 55, 125);
  }, [preset]);
  return <canvas width={360} height={160} ref={canvas} aria-hidden="true" />;
}

export function GraphicLibrary({ project, selectedId, edit, getTime, onSelect, onPreview, onDropAt, onToast, onBack }:
  EffectsLibraryProps & { onBack: () => void }) {
  const [shelf, setShelf] = useState(loadShelf);
  const [filter, setFilter] = useState("全部");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [lastImport, setLastImport] = useState<GraphicPreset>();
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const selected = project?.overlays?.find(o => o.id === selectedId);
  const locked = !project || isTrackLocked(project, "overlays");
  const parsed = useMemo(() => {
    if (!draft.trim()) return {};
    try { return { preset: parsePreset(draft) }; }
    catch (e) { return { error: (e as Error).message }; }
  }, [draft]);
  const candidate = parsed.preset;
  const all = [...shelf.mine, ...BUILTINS];
  const visible = filter === "我的" ? shelf.mine : filter === "收藏" ? all.filter(p => shelf.stars.includes(keyOf(p)))
    : filter === "最近" ? shelf.recent.flatMap(id => all.filter(p => keyOf(p) === id)) : all;
  const items = visible.filter(p => (p.name + p.text).toLowerCase().includes(query.trim().toLowerCase()));

  function save(next: Shelf) {
    setShelf(next);
    try { localStorage.setItem(STORE, JSON.stringify(next)); }
    catch { onToast?.(t("本地存储不可用，本次更改仅在当前面板有效。请导出备份。")); }
  }
  function remember(p: GraphicPreset) {
    const id = keyOf(p);
    save({ ...shelf, recent: [id, ...shelf.recent.filter(k => k !== id)].slice(0, 24) });
  }
  function add(preset: GraphicPreset) {
    if (!project || locked) return;
    const item = createGraphic(project, getTime(), preset);
    edit(p => (p.overlays ??= []).push(item));
    onSelect(item.id, item.start);
    remember(preset);
  }
  function change(id: string, preset: GraphicPreset, motionOnly = false) {
    if (locked || !project?.overlays?.some(o => o.id === id && o.kind === "callout" && o.graphic)) return;
    edit(p => {
      const item = p.overlays?.find(o => o.id === id);
      if (item?.kind !== "callout" || !item.graphic) return;
      if (motionOnly) item.graphic.motion = preset.style.motion;
      else replaceLook(item, preset);
    });
    remember(preset);
  }
  function trial(preset: GraphicPreset, label?: string) {
    const stop = () => onPreview?.(null);
    return <button type="button" disabled={!project || !onPreview} title={t("按住试装，松开恢复")}
      aria-label={label || t("按住试装 {name}", { name: preset.name })}
      onPointerDown={e => {
        if (e.button !== 0 || !project) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const item = createGraphic(project, getTime(), preset);
        onPreview?.({ ...project, overlays: [...(project.overlays ?? []), item] });
      }} onLostPointerCapture={stop} onPointerCancel={stop} onPointerUp={stop}>
      {label || <Eye size={14} />}
    </button>;
  }

  return <>
    <div className="fx-gallery-head">
      <div className="fx-search-bar">
        <button type="button" className="fx-chip" onClick={onBack}><ArrowLeft size={13}/>{t("包装特效库")}</button>
        <div className="fx-search-box"><input type="search" aria-label={t("搜索图文")} placeholder={t("搜索图文")}
          value={query} onChange={e => setQuery(e.target.value)}/></div>
      </div>
      <div className="fx-universe-strip">{["全部", "收藏", "最近", "我的"].map(name =>
        <button type="button" key={name} className={filter === name ? "fx-chip is-active" : "fx-chip"}
          aria-pressed={filter === name} onClick={() => setFilter(name)}>{t(name)}</button>)}</div>
    </div>
    <div className="fx-gallery-scroll fx-graphics">
      <details>
        <summary>{t("AI 生成、保存与导入")}</summary>
        <GraphicGenerator onDraft={setDraft}/>
        {selected?.kind === "callout" && selected.graphic && <button type="button"
          onClick={() => setDraft(formatPreset(presetOf(selected, selected.text.slice(0,48) || t("我的样式"))))}>
          {t("读取选中")}</button>}
        <textarea aria-label={t("样式 JSON")} placeholder={t("粘贴图文样式 JSON")} rows={4}
          value={draft} onChange={e => setDraft(e.target.value)}/>
        {parsed.error && <small role="alert">{parsed.error}</small>}
        {candidate && <div className="fx-candidate">
          <label>{t("样式名")}<input value={candidate.name} maxLength={48}
            onChange={e => setDraft(formatPreset({ ...candidate, name: e.target.value }))}/></label>
          <textarea aria-label={t("图文内容")} value={candidate.text} maxLength={240}
            onChange={e => setDraft(formatPreset({ ...candidate, text: e.target.value }))}/>
          {trial(candidate, t("按住试装，松开恢复"))}
          <button type="button" onClick={() => {
            if (all.some(p => keyOf(p) === keyOf(candidate))) { onToast?.(t("已有相同样式。")); return; }
            save({ ...shelf, mine: [candidate, ...shelf.mine] });
            setLastImport(candidate); setFilter("我的"); setQuery(""); setDraft("");
          }}>{t("导入")}</button>
        </div>}
        {lastImport && <button type="button" onClick={() => {
          const id = keyOf(lastImport);
          save({ mine: shelf.mine.filter(p => p !== lastImport), recent: shelf.recent.filter(k => k !== id),
            stars: shelf.stars.filter(k => k !== id) });
          setLastImport(undefined);
        }}>{t("撤销入库")}</button>}
      </details>
      <p>{t("点击添加，拖放定位，按住眼睛试装。")}</p>
      <div className="fx-gallery-grid" style={{gridTemplateColumns:"repeat(auto-fill,minmax(min(126px,100%),1fr))"}}>
        {items.map(preset => {
          const id = keyOf(preset), name = preset.name, star = shelf.stars.includes(id);
          return <article className="fx-card" key={id}>
            <button type="button" className="fx-thumb fx-card-main" disabled={locked}
              title={t("点击添加 · 拖到画布或时间轴定位 · {name}", {name})}
              onPointerDown={e => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { x:e.clientX, y:e.clientY, moved:false };
              }}
              onPointerMove={e => {
                const d = drag.current;
                if (d && Math.hypot(e.clientX-d.x, e.clientY-d.y)>5) d.moved = true;
              }}
              onPointerCancel={() => { drag.current=null; }}
              onPointerUp={e => {
                if (!drag.current?.moved) return;
                const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-overlay-id]");
                if (e.altKey && hit?.dataset.overlayId) change(hit.dataset.overlayId, preset);
                else onDropAt?.(preset, e.clientX, e.clientY);
              }}
              onClick={e => { if (!e.detail || !drag.current?.moved) add(preset); drag.current=null; }}>
              <Artwork preset={preset}/><span>{name}</span>
            </button>
            <div className="fx-tools">
              {trial(preset)}
              <button type="button" disabled={locked || selected?.kind!=="callout" || !selected.graphic}
                aria-label={t("仅应用动画 {name}", {name})} title={t("仅应用动画")}
                onClick={() => selected && change(selected.id, preset, true)}><Play size={13}/></button>
              <button type="button" aria-label={t("收藏 {name}", {name})} aria-pressed={star}
                onClick={() => save({...shelf, stars:star?shelf.stars.filter(k=>k!==id):[...shelf.stars,id]})}>
                <Star size={13} fill={star?"currentColor":"none"}/>
              </button>
            </div>
          </article>;
        })}
      </div>
      {!items.length && <p>{t("这里还没有匹配的样式。")}</p>}
    </div>
  </>;
}
