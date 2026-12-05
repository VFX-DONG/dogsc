// Mouse-operated controls should not keep keyboard focus: a focused button
// shows a ring and re-triggers on Space, and a focused select swallows the
// Space shortcut for play/pause. Keyboard users keep normal focus behaviour.
const RELEASE = 'button, [role="button"], [role="radio"], [role="tab"], [role="menuitem"], input[type="range"], input[type="checkbox"], input[type="radio"], input[type="color"], summary';

export function installFocusRelease(root: Document = document) {
  const release = (element: Element | null) => {
    // Focus-managed library widgets must keep their roving focus and modal trap.
    if (element?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="menubar"], [role="listbox"], [role="group"][data-orientation]')) return;
    if (element instanceof HTMLElement && element === root.activeElement) element.blur();
  };
  const click = (event: MouseEvent) => {
    // detail is 0 for keyboard-activated clicks (Enter/Space): keep focus then.
    if (event.detail === 0) return;
    const target = (event.target as Element | null)?.closest?.(RELEASE) || null;
    // Leave focus where a click moved it on purpose (e.g. a menu that focuses its input).
    if (target) requestAnimationFrame(() => release(target));
  };
  const pointerUp = (event: PointerEvent) => {
    const target = (event.target as Element | null)?.closest?.('input[type="range"]') || null;
    if (target) requestAnimationFrame(() => release(target));
  };
  // A select keeps focus after choosing an option; release it once the value changes.
  const change = (event: Event) => {
    const target = event.target as Element | null;
    if (target instanceof HTMLSelectElement) requestAnimationFrame(() => release(target));
  };
  root.addEventListener("click", click, true);
  root.addEventListener("pointerup", pointerUp, true);
  root.addEventListener("change", change, true);
  return () => {
    root.removeEventListener("click", click, true);
    root.removeEventListener("pointerup", pointerUp, true);
    root.removeEventListener("change", change, true);
  };
}
