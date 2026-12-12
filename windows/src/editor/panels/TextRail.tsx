import { useLayoutEffect, useRef, type RefObject } from "react";
import type { TextTools } from "./TextPanel";
import { railPosition, type TimingTarget } from "./textTiming";

export function TextRail({ list, rows, tools, tab }: {
  list: RefObject<HTMLDivElement | null>; rows: TimingTarget[]; tools: TextTools; tab: string;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const follow = useRef(tools.playing);
  const lastSeek = useRef(tools.seekVersion);
  const { clock, playing, seekVersion } = tools;
  useLayoutEffect(() => {
    if (lastSeek.current !== seekVersion) follow.current = true;
    lastSeek.current = seekVersion;
  }, [seekVersion]);
  useLayoutEffect(() => {
    follow.current = playing;
  }, [playing, tab]);

  useLayoutEffect(() => {
    // Child layout effects run before React attaches the parent list ref.
    // Subscribe on first mount even when no subsequent edit rerenders the list.
    const line=rail.current, host=line?.parentElement ?? list.current;
    if (!host || !line) return;
    const nodes = Array.from(host.querySelectorAll<HTMLElement>(".text-compact-row"));
    if (!nodes.length) return;
    let edges: number[] = [];
    let active: HTMLElement | undefined;
    let expectedScroll = host.scrollTop;
    const update = () => {
      const pos = railPosition(rows, clock.getSnapshot());
      const current = pos.active ? nodes[pos.index] : undefined;
      if (active !== current) {
        active?.classList.remove("is-current");
        current?.classList.add("is-current");
        active = current;
      }
      const y = pos.index < 0 ? edges[0] :
        edges[pos.index] + (edges[pos.index + 1] - edges[pos.index]) * pos.progress;
      line.style.setProperty("--dot-y", (y - edges[0]) + "px");
      if (!follow.current || host.contains(document.activeElement) &&
          document.activeElement?.matches("textarea,input")) return;
      const top = host.scrollTop, bottom = top + host.clientHeight;
      if (y < top + 7) host.scrollTop = y - 14;
      else if (y > bottom - 7) host.scrollTop = y - host.clientHeight + 14;
      expectedScroll = host.scrollTop;
    };
    const measure = () => {
      const last = nodes[nodes.length - 1];
      edges = nodes.map((node, i) => i
        ? (nodes[i - 1].offsetTop + nodes[i - 1].offsetHeight + node.offsetTop) / 2
        : node.offsetTop);
      edges.push(last.offsetTop + last.offsetHeight);
      line.style.top = edges[0] + "px";
      line.style.height = (edges[edges.length - 1] - edges[0]) + "px";
      update();
    };
    const manual = () => { if (Math.abs(host.scrollTop - expectedScroll) > 1) follow.current = false; };
    host.addEventListener("scroll", manual);
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    nodes.forEach(node => observer.observe(node));
    measure();
    const unsubscribe = clock.subscribe(update);
    return () => {
      unsubscribe();
      observer.disconnect();
      host.removeEventListener("scroll", manual);
      active?.classList.remove("is-current");
    };
  }, [clock, list, rows, playing, seekVersion, tab]);
  return rows.length ? <div ref={rail} className="text-playhead-rail" aria-hidden /> : null;
}
