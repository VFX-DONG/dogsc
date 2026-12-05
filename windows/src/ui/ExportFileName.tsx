import { useRef, useState } from "react";
import { t } from "../i18n";

export function ExportFileName({ base, full, disabled, onCommit }: { base: string; full: string; disabled: boolean; onCommit: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const commit = () => {
    if (cancelled.current) { cancelled.current = false; return; }
    if (draft === null) return;
    const name = draft.trim();
    if (!name) return;
    onCommit(name); setDraft(null);
  };
  return <label className="export-filename" title={full}><input data-escape-cancels-edit aria-label={t("基础文件名")} value={draft ?? base} disabled={disabled}
    onFocus={event => { cancelled.current = false; event.currentTarget.select(); }} onChange={event => { cancelled.current = false; setDraft(event.target.value); }} onBlur={() => { commit(); setDraft(null); }}
    onKeyDown={event => { event.stopPropagation(); if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape") { event.preventDefault(); cancelled.current = true; setDraft(null); }
      if (event.key === "Enter") { event.preventDefault(); commit(); }
    }} /><span aria-hidden="true">.{full.split(".").at(-1)}</span></label>;
}
