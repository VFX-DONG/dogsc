import { useState } from "react";
import { t } from "../i18n";
import { timecode } from "../model";

export function TimelineExportPicker({
  items,
  batch,
  onBatch,
  ids,
  onIds,
  disabled,
}: {
  items: { id: string; name: string; color?: string; filename?: string; duration: number }[];
  batch: boolean;
  onBatch: (value: boolean) => void;
  ids: string[];
  onIds: (ids: string[]) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const visible = items.filter((item) => item.name.toLocaleLowerCase().includes(needle));
  const checked = new Set(ids);
  const count = items.filter((item) => checked.has(item.id)).length;
  const matches = visible.filter((item) => checked.has(item.id)).length;
  return (
    <div className="timeline-export-picker">
      <div className="export-picker-heading">
        <div className="export-mode-switch" role="group" aria-label={t("导出模式")}>
          <button type="button" disabled={disabled} aria-pressed={!batch} onClick={() => onBatch(false)}>
            {t("当前时间轴")}
          </button>
          <button
            type="button"
            disabled={disabled || !items.length}
            aria-pressed={batch}
            onClick={() => onBatch(true)}
          >
            {t("批量导出轨道")}
          </button>
        </div>
        {batch && (
          <small>
            {t("已选 {count}", { count })} / {items.length}
          </small>
        )}
      </div>
      {batch && (
        <>
          <div className="export-picker-tools">
            <label className="timeline-export-toggle">
              <input
                type="checkbox"
                disabled={disabled || !visible.length}
                ref={(node) => {
                  if (node) node.indeterminate = matches > 0 && matches < visible.length;
                }}
                checked={visible.length > 0 && matches === visible.length}
                onChange={(event) => {
                  const next = new Set(ids);
                  for (const item of visible)
                    if (event.target.checked) next.add(item.id);
                    else next.delete(item.id);
                  onIds(items.filter((item) => next.has(item.id)).map((item) => item.id));
                }}
              />
              {needle ? t("全选搜索结果") : t("全选")}
            </label>
            <input
              type="search"
              placeholder={t("搜索轨道")}
              aria-label={t("搜索轨道")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="timeline-export-list">
            {visible.map((item) => (
              <label
                key={item.id}
                title={item.filename || item.name}
                className={checked.has(item.id) ? "checked" : ""}
              >
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={checked.has(item.id)}
                  onChange={(event) =>
                    onIds(event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))
                  }
                />
                <i className="export-track-color" aria-hidden style={{ backgroundColor: item.color }} />
                <span>{item.name}</span>
                <small>{timecode(item.duration)}</small>
              </label>
            ))}
            {!visible.length && <p className="fine-print">{t("没有匹配的轨道")}</p>}
          </div>
          <p className="fine-print">
            {t("轨道名称在素材库中修改。悬停可查看文件名，同名文件自动递增版本。")}
          </p>
        </>
      )}
      {!items.length && (
        <p className="fine-print">{t("先在时间轴上方“保存为时间轨道”，即可在此选择或批量导出。")}</p>
      )}
    </div>
  );
}
