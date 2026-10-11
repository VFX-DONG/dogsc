// One tooltip style for the whole app. Elements keep using `title`; on hover the
// text moves to `data-tooltip` (so the native tooltip never shows) and a themed
// bubble appears after a short delay.
const DELAY = 450;

export function installTooltips(root: Document = document) {
  let target: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const bubble = root.createElement("div");
  bubble.className = "app-tooltip";
  bubble.setAttribute("role", "tooltip");
  const hide = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    target = null;
    bubble.remove();
  };
  const show = (element: HTMLElement) => {
    const text = element.dataset.tooltip;
    if (!text || !element.isConnected) return;
    bubble.textContent = text;
    root.body.appendChild(bubble);
    const r = element.getBoundingClientRect(), b = bubble.getBoundingClientRect();
    const view = root.documentElement;
    let top = r.bottom + 6;
    if (top + b.height > view.clientHeight - 4) top = r.top - b.height - 6;
    const left = Math.max(4, Math.min(view.clientWidth - b.width - 4, r.left + r.width / 2 - b.width / 2));
    bubble.style.left = `${Math.round(left)}px`;
    bubble.style.top = `${Math.round(Math.max(4, top))}px`;
  };
  const over = (event: Event) => {
    const element = (event.target as Element | null)?.closest?.<HTMLElement>("[title], [data-tooltip]");
    if (!element || element === target) return;
    const title = element.getAttribute("title");
    if (title) { element.dataset.tooltip = title; element.removeAttribute("title"); }
    hide();
    if (!element.dataset.tooltip) return;
    target = element;
    timer = setTimeout(() => show(element), DELAY);
  };
  const out = (event: Event) => {
    if (!target) return;
    const next = (event as PointerEvent).relatedTarget as Node | null;
    if (next && target.contains(next)) return;
    hide();
  };
  root.addEventListener("pointerover", over, true);
  root.addEventListener("pointerout", out, true);
  root.addEventListener("pointerdown", hide, true);
  root.addEventListener("wheel", hide, { capture: true, passive: true });
  root.addEventListener("keydown", hide, true);
  return () => {
    hide();
    root.removeEventListener("pointerover", over, true);
    root.removeEventListener("pointerout", out, true);
    root.removeEventListener("pointerdown", hide, true);
    root.removeEventListener("wheel", hide, true);
    root.removeEventListener("keydown", hide, true);
  };
}
