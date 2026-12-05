import type { Project } from "./model";
import { t } from "./i18n";

const palette = [
  ["", "默认"], ["#ff453a", "红色"], ["#ff9f0a", "橙色"], ["#ffd60a", "黄色"],
  ["#32d74b", "绿色"], ["#40c8d6", "青色"], ["#0a84ff", "蓝色"],
  ["#bf9aff", "紫色"], ["#ff91ce", "粉色"],
] as const;

export function colorKey(id: string) {
  return id.startsWith("take-") ? id.slice(5) : id;
}

export function setObjectColors(p: Project, ids: string[], color: string) {
  if (!palette.some(([value]) => value === color)) return;
  const colors = { ...p.objectColors };
  for (const id of ids) {
    if (color) colors[colorKey(id)] = color;
    else delete colors[colorKey(id)];
  }
  p.objectColors = colors;
}

export function ObjectColor({value, onChange}: {value?: string; onChange: (color: string) => void}) {
  return <div className="object-colors" role="group" aria-label={t("对象颜色")}>
    {palette.map(([color, label]) => <button key={label} type="button" role="menuitemradio"
      title={t(label)} aria-label={t(label)} aria-checked={(value || "") === color}
      onClick={() => onChange(color)}>
      <span style={{backgroundColor:color || undefined}} className={color ? "" : "color-reset"} />
    </button>)}
  </div>;
}
