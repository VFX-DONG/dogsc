import { useEffect, useRef, useState } from "react";
import { ChevronDown, PanelTop, X } from "lucide-react";
import {
  isAdaptiveRatio,
  isCustomRatio,
  resolveCanvasRatio,
  validCustomRatio,
  type RatioCanvas,
} from "./canvasRatio";
import { t } from "./i18n";
import "./canvas-ratio.css";

type RatioChange = Pick<RatioCanvas, "aspectRatio" | "customAspectRatio">;
export default function CanvasRatioSelector({
  canvas,
  disabled,
  onChange,
  inline = false,
}: {
  canvas: RatioCanvas;
  disabled?: boolean;
  onChange: (value: RatioChange) => void;
  /** Show the choices directly in a panel instead of behind a toolbar popover. */
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(() => inline && isCustomRatio(canvas.aspectRatio));
  const [width, setWidth] = useState(() => String(canvas.customAspectRatio?.width ?? 16));
  const [height, setHeight] = useState(() => String(canvas.customAspectRatio?.height ?? 9));
  // Inline panels follow project changes (undo, presets, another project).
  useEffect(() => {
    if (!inline) return;
    setCustom(isCustomRatio(canvas.aspectRatio));
    setWidth(String(canvas.customAspectRatio?.width ?? 16));
    setHeight(String(canvas.customAspectRatio?.height ?? 9));
  }, [inline, canvas.aspectRatio, canvas.customAspectRatio?.width, canvas.customAspectRatio?.height]);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const portrait = resolveCanvasRatio(canvas) < 1;
  const base = isAdaptiveRatio(canvas.aspectRatio)
    ? "source"
    : isCustomRatio(canvas.aspectRatio)
      ? "custom"
      : { "9:16": "16:9", "3:4": "4:3", "1:2.39": "2.39:1" }[
          canvas.aspectRatio
        ] || canvas.aspectRatio;
  const selected = custom ? "custom" : base;
  const valid = validCustomRatio(Number(width), Number(height));
  const close = (focus = false) => {
    setOpen(false);
    if (focus) trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const choose = (value: string, vertical = portrait) => {
    if (value === "custom") {
      setCustom(true);
      return;
    }
    setCustom(false);
    onChange({
      aspectRatio: vertical
        ? { "16:9": "9:16", "4:3": "3:4", "2.39:1": "1:2.39" }[value] || value
        : value,
    });
  };
  const apply = () => {
    if (valid)
      onChange({
        aspectRatio: "custom",
        customAspectRatio: { width: Number(width), height: Number(height) },
      });
  };
  return (
    <div
      className="canvas-ratio-control"
      ref={root}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close(true);
        }
      }}
    >
      {!inline && <button
        ref={trigger}
        aria-label={t("画面比例")}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) {
            close();
            return;
          }
          setCustom(isCustomRatio(canvas.aspectRatio));
          setWidth(String(canvas.customAspectRatio?.width ?? 16));
          setHeight(String(canvas.customAspectRatio?.height ?? 9));
          setOpen(true);
        }}
      >
        <PanelTop size={15} />
        <span>
          {isCustomRatio(canvas.aspectRatio)
            ? t("自定义")
            : isAdaptiveRatio(canvas.aspectRatio)
              ? t("适应")
              : canvas.aspectRatio}
        </span>
        <ChevronDown size={12} />
      </button>}
      {(open || inline) && (
        <section
          className={`canvas-ratio-popover${inline ? " inline" : ""}`}
          role={inline ? "group" : "dialog"}
          aria-label={t("画布比例")}
          aria-disabled={inline && disabled ? true : undefined}
        >
          {!inline && <header>
            <strong>{t("画布比例")}</strong>
            <button aria-label={t("关闭画布比例")} onClick={() => close(true)}>
              <X size={14} />
            </button>
          </header>}
          <div className="canvas-ratio-presets">
            {[
              ["source", "适应"],
              ["16:9", "16:9"],
              ["4:3", "4:3"],
              ["2.39:1", "电影"],
              ["1:1", "方形"],
              ["custom", "自定义"],
            ].map(([value, label]) => (
              <button
                key={value}
                aria-label={t(label)}
                aria-pressed={selected === value}
                disabled={inline && disabled}
                onClick={() => choose(value)}
              >
                <span
                  className="ratio-preset-icon"
                  style={{
                    aspectRatio:
                      value === "16:9"
                        ? 16 / 9
                        : value === "4:3"
                          ? 4 / 3
                          : value === "2.39:1"
                            ? 2.39
                            : 1,
                  }}
                >
                  {value === "source" ? "↗" : value === "custom" ? "⋯" : ""}
                </span>
                {t(label)}
              </button>
            ))}
          </div>
          {custom ? (
            <>
              <form
                className="canvas-ratio-fields"
                onSubmit={(event) => {
                  event.preventDefault();
                  apply();
                }}
              >
                <input
                  aria-label={t("自定义比例宽")}
                  inputMode="decimal"
                  value={width}
                  onChange={(event) => setWidth(event.target.value)}
                />
                <span>:</span>
                <input
                  aria-label={t("自定义比例高")}
                  inputMode="decimal"
                  value={height}
                  onChange={(event) => setHeight(event.target.value)}
                />
                <button type="submit" disabled={!valid}>
                  {t("应用")}
                </button>
              </form>
              <p className={!valid ? "ratio-validation" : ""}>
                {t("输入宽高比例，例如 3:2（支持 1:10 至 10:1）")}
              </p>
            </>
          ) : (
            selected !== "source" &&
            selected !== "1:1" && (
              <div className="canvas-ratio-orientation">
                <button
                  aria-pressed={!portrait}
                  onClick={() => choose(base, false)}
                >
                  {t("横向")}
                </button>
                <button
                  aria-pressed={portrait}
                  onClick={() => choose(base, true)}
                >
                  {t("竖向")}
                </button>
              </div>
            )
          )}
        </section>
      )}
    </div>
  );
}
