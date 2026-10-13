// Layout of a screen group (several displays recorded together): order,
// arrangement, spacing and sizing. Shown in the 画面 › 布局 tab when the
// selected clip comes from a screen group.
import type { Project } from "./model";
import { t } from "./i18n";
import { Slider } from "./EffectInspector";
import { promote, resolveSource } from "./projectSources";
import { relayoutSource, screenLayoutSettings, screenTiles, type ScreenLayoutSettings } from "./screenGroup";

export default function ScreenGroupPanel({ project, segmentId, edit }: {
  project: Project;
  segmentId: string;
  edit: (fn: (p: Project) => void) => void;
}) {
  const segment = project.segments.find(item => item.id === segmentId);
  let source = null;
  try { source = segment ? resolveSource(project, segment) : null; } catch { source = null; }
  const tiles = screenTiles(source);
  if (!segment || !source || !tiles.length) return null;
  const settings = screenLayoutSettings(source);
  const apply = (patch: Partial<ScreenLayoutSettings>) => {
    const next = { ...settings, ...patch };
    edit(p => {
      // Projects that never held more than one source keep it on the project itself.
      if (!p.sources?.length || p.segments.some(item => item.sourceId == null)) Object.assign(p, promote(p));
      const sourceId = p.segments.find(item => item.id === segmentId)?.sourceId;
      const index = p.sources!.findIndex(item => item.id === sourceId);
      if (index >= 0) p.sources![index] = relayoutSource(p.sources![index], next);
    });
  };
  const move = (position: number, step: number) => {
    const order = [...settings.order], target = position + step;
    if (target < 0 || target >= order.length) return;
    [order[position], order[target]] = [order[target], order[position]];
    apply({ order });
  };
  const row = settings.arrangement === "row";
  const name = (index: number) => tiles[index].name || t("屏幕 {n}", { n: index + 1 });
  return (
    <section className="screen-group-panel" aria-label={t("屏幕组")}>
      <h3>{t("屏幕组")}</h3>
      <div className="property-label">{t("排列")}</div>
      <div className="segmented" role="radiogroup" aria-label={t("屏幕排列方向")}>
        {([["row", "左右并排"], ["column", "上下排列"]] as const).map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={settings.arrangement === value}
            className={settings.arrangement === value ? "selected" : ""} onClick={() => apply({ arrangement: value })}>
            {t(label)}
          </button>
        ))}
      </div>
      <div className="property-label">{t("大小")}</div>
      <div className="segmented" role="radiogroup" aria-label={t("屏幕大小")}>
        {([["equal", row ? "等高显示" : "等宽显示"], ["pixel", "按原始像素"]] as const).map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={settings.sizing === value}
            className={settings.sizing === value ? "selected" : ""} onClick={() => apply({ sizing: value })}>
            {t(label)}
          </button>
        ))}
      </div>
      <div className="property-label">{row ? t("从左到右") : t("从上到下")}</div>
      <ol className="screen-group-order">
        {settings.order.map((index, position) => (
          <li key={index}>
            <span>{name(index)}</span>
            <small>{tiles[index].width}×{tiles[index].height}</small>
            <button type="button" disabled={position === 0} onClick={() => move(position, -1)}
              title={row ? t("左移") : t("上移")} aria-label={t("{name} 前移", { name: name(index) })}>{row ? "←" : "↑"}</button>
            <button type="button" disabled={position === settings.order.length - 1} onClick={() => move(position, 1)}
              title={row ? t("右移") : t("下移")} aria-label={t("{name} 后移", { name: name(index) })}>{row ? "→" : "↓"}</button>
          </li>
        ))}
      </ol>
      <Slider label={t("屏幕间距")} min={0} max={400} step={1} unit="px" value={settings.gap} defaultValue={0}
        onChange={value => apply({ gap: value })} />
      <p className="fine-print">
        {t("屏幕组：{count} 块屏幕同时录制，在时间轴上作为一个片段，始终同步。可用缩放和运镜聚焦其中一块。", { count: tiles.length })}
      </p>
    </section>
  );
}
