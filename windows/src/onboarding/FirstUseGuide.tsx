import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  Check, ChevronLeft, ChevronRight, Film, FolderOpen, LayoutPanelTop, Monitor, PanelRight, Share, SlidersHorizontal, Sparkles,
  type LucideIcon,
} from "lucide-react";
import { t } from "../i18n";
import "./first-use-guide.css";

const storageKey = "dogsc-onboarding-v1";

export function onboardingCompleted() {
  try { return globalThis.localStorage?.getItem(storageKey) === "done"; } catch { return true; }
}
function markOnboardingCompleted() {
  try { globalThis.localStorage?.setItem(storageKey, "done"); } catch { /* storage unavailable */ }
}

type Side = "below" | "above" | "left" | "right";
export interface GuideStep { id: string; target: string | null; side?: Side; radius?: number; icon: LucideIcon; title: string; body: string }

/** Editor tour. Targets use stable region and tour attributes rather than styling classes. */
export const GUIDE_STEPS: GuideStep[] = [
  { id: "welcome", target: null, icon: Sparkles, title: "欢迎使用 DogSC",
    body: "Windows 不需要单独开启屏幕录制权限。摄像头和麦克风会在启用时由系统询问；如果被拒绝，可以在 Windows 设置的「隐私和安全性」中重新允许。" },
  { id: "record", target: '[data-tour="record"]', side: "below", radius: 12, icon: Monitor, title: "选择录制范围",
    body: "点击录制打开录制条：可以录整个屏幕、一个窗口，或自己框选区域，并按需开启麦克风、摄像头和系统声音。" },
  { id: "library", target: '[data-region="library"]', side: "right", radius: 0, icon: FolderOpen, title: "素材都在这里",
    body: "每次录制和导入的视频都保留在素材库，拖到时间轴即可加入剪辑。" },
  { id: "tools", target: '[data-tour="tools"]', side: "left", radius: 16, icon: SlidersHorizontal, title: "从这里选择要调整的内容",
    body: "画面、运镜、光标、摄像头与声音，各自的设置都从参数栏进入。" },
  { id: "inspector", target: '[data-tour="inspector"]', side: "left", radius: 18, icon: PanelRight, title: "调整画面外观",
    body: "参数面板显示当前选项的详细设置。背景、布局与样机的变化会显示在预览中。" },
  { id: "timeline", target: '[data-region="timeline"] > .timeline', side: "above", radius: 17, icon: Film, title: "在时间线上剪辑",
    body: "移动播放指针定位内容，拖动片段边缘调整长度。吸附和预览可以在时间线上方开关。" },
  { id: "export", target: '[data-tour="export"]', side: "below", radius: 12, icon: Share, title: "完成后导出",
    body: "从这里选择导出格式和画质，生成成片。项目会继续保留，方便回来修改。" },
  { id: "menu", target: '[data-region="menubar"] .menubar', side: "below", radius: 8, icon: LayoutPanelTop, title: "菜单与布局",
    body: "在「视图」菜单中显示或隐藏素材、参数、时间轴和状态栏；「帮助」菜单可以重看本引导或检查更新。" },
];

const CARD_WIDTH = 320, GAP = 24, INSET = 14;
const sideOrder: Record<Side, Side[]> = {
  below: ["below", "above", "left", "right"],
  above: ["above", "below", "left", "right"],
  left: ["left", "right", "above", "below"],
  right: ["right", "left", "above", "below"],
};

/** Place the card beside the spotlight, trying the preferred side first, then clamp to the window. */
export function placeGuideCard(target: DOMRect | null, side: Side, card: { width: number; height: number }, view: { width: number; height: number }) {
  const clamp = (x: number, y: number) => ({
    left: Math.max(INSET, Math.min(view.width - card.width - INSET, x)),
    top: Math.max(INSET, Math.min(view.height - card.height - INSET, y)),
  });
  if (!target) return clamp((view.width - card.width) / 2, (view.height - card.height) / 2);
  for (const candidate of sideOrder[side]) {
    const x = candidate === "left" ? target.left - GAP - card.width : candidate === "right" ? target.right + GAP : target.left + target.width / 2 - card.width / 2;
    const y = candidate === "above" ? target.top - GAP - card.height : candidate === "below" ? target.bottom + GAP : target.top + target.height / 2 - card.height / 2;
    const fits = x >= INSET && y >= INSET && x + card.width <= view.width - INSET && y + card.height <= view.height - INSET;
    if (fits) return clamp(x, y);
  }
  return clamp((view.width - card.width) / 2, view.height - card.height - INSET - 12);
}

function visibleRect(selector: string | null) {
  if (!selector) return null;
  const element = document.querySelector(selector) as HTMLElement | null;
  if (!element || element.closest("[hidden]")) return null;
  const rect = element.getBoundingClientRect();
  return rect.width > 2 && rect.height > 2 ? rect : null;
}

function Intro({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 3200);
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onDone(); } };
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onDone);
    return () => { clearTimeout(timer); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", onDone); };
  }, [onDone]);
  return (
    <div className="guide-intro" role="presentation" onClick={onDone}>
      <div className="guide-intro-glow" />
      <div className="guide-intro-mark">
        <svg className="guide-intro-ring" viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r="96" pathLength="1" />
          <circle className="guide-intro-head" cx="100" cy="4" r="5" />
        </svg>
        <img src="/brand/app-icon.png" alt="" />
      </div>
      <div className="guide-intro-wordmark" aria-label="DogSC">
        {"DogSC".split("").map((letter, index) => <span key={index} style={{ "--letter": index } as CSSProperties}>{letter}</span>)}
      </div>
      <p className="guide-intro-subtitle">{t("丝滑录屏")}</p>
      <p className="guide-intro-skip">{t("按 Esc 跳过")}</p>
    </div>
  );
}

/**
 * First-use guide: intro animation, then a spotlight tour over the editor
 * regions. The shade ignores the pointer, so highlighted controls stay usable.
 */
export default function FirstUseGuide({ replay = false, onFinish, steps = GUIDE_STEPS }: { replay?: boolean; onFinish: () => void; steps?: GuideStep[] }) {
  const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [phase, setPhase] = useState<"intro" | "tour">(reducedMotion ? "tour" : "intro");
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [cardSize, setCardSize] = useState({ width: CARD_WIDTH, height: 180 });
  const cardRef = useRef<HTMLDivElement>(null);
  const step = steps[index];
  const finish = useCallback(() => { markOnboardingCompleted(); onFinish(); }, [onFinish]);
  const go = useCallback((delta: number) => {
    setIndex(current => {
      let next = current + delta;
      // Skip steps whose region is hidden by the current layout.
      while (next > 0 && next < steps.length && steps[next].target && !visibleRect(steps[next].target)) next += delta;
      return Math.max(0, next);
    });
  }, [steps]);
  useEffect(() => { if (index >= steps.length) finish(); }, [index, steps.length, finish]);
  useLayoutEffect(() => {
    if (phase !== "tour" || !step) return;
    const measure = () => {
      const next = visibleRect(step.target);
      setRect(current => current && next && current.x === next.x && current.y === next.y && current.width === next.width && current.height === next.height ? current : next);
      if (cardRef.current) {
        const { offsetWidth: width, offsetHeight: height } = cardRef.current;
        setCardSize(current => current.width === width && current.height === height ? current : { width, height });
      }
    };
    measure();
    // Re-measure when the window, the shell or the card changes size; no per-frame polling.
    const observer = new ResizeObserver(measure);
    const shell = document.querySelector(".app-shell");
    if (shell) observer.observe(shell);
    if (cardRef.current) observer.observe(cardRef.current);
    const target = step.target ? document.querySelector(step.target) : null;
    if (target) observer.observe(target);
    window.addEventListener("resize", measure);
    const settle = setTimeout(measure, 400);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); clearTimeout(settle); };
  }, [phase, step]);
  useEffect(() => {
    if (phase !== "tour") return;
    (cardRef.current?.querySelector(".guide-primary") as HTMLElement | null)?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(); }
      else if (event.key === "ArrowRight") { event.preventDefault(); event.stopPropagation(); go(1); }
      else if (event.key === "ArrowLeft" && index > 0) { event.preventDefault(); event.stopPropagation(); go(-1); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [phase, index, go, finish]);
  if (phase === "intro") return <Intro onDone={() => setPhase("tour")} />;
  if (!step) return null;
  const Icon = step.icon;
  const pad = step.target ? 6 : 0;
  const spot = rect ? { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 } : null;
  const position = placeGuideCard(spot ? new DOMRect(spot.left, spot.top, spot.width, spot.height) : null, step.side || "below", cardSize, { width: window.innerWidth, height: window.innerHeight });
  const last = index === steps.length - 1;
  return (
    <div className="guide-layer" aria-live="polite">
      {spot ? <div className="guide-spotlight" style={{ ...spot, borderRadius: (step.radius ?? 12) + pad }} />
        : <div className="guide-shade" />}
      <div ref={cardRef} className="guide-card" role="dialog" aria-modal="false" aria-label={t("首次使用引导")} style={position} key={step.id}>
        <header>
          <span className="guide-card-icon"><Icon size={15} /></span>
          <strong>{t(step.title)}</strong>
        </header>
        <p>{t(step.body)}</p>
        <footer>
          <span className="guide-progress" aria-label={t("第 {n} 步，共 {total} 步", { n: index + 1, total: steps.length })}>
            {steps.map((item, dot) => <i key={item.id} className={dot === index ? "current" : ""} />)}
          </span>
          <button type="button" className="guide-skip" onClick={finish}>{t("跳过引导")}</button>
          {index > 0 && <button type="button" className="guide-back" aria-label={t("上一步")} onClick={() => go(-1)}><ChevronLeft size={15} /></button>}
          <button type="button" className="guide-primary" onClick={() => last ? finish() : go(1)}>
            {last ? <>{replay ? t("完成") : t("知道了")}<Check size={14} /></> : <>{t("下一步")}<ChevronRight size={14} /></>}
          </button>
        </footer>
      </div>
    </div>
  );
}
