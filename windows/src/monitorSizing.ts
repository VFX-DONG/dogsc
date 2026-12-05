export interface MonitorSize {
  width: number;
  height: number;
  scale: number;
  fullscreen: boolean;
}

/** Physical pixels throughout: DOM size and devicePixelRatio can update on
 * different turns when Windows moves a window between displays. */
export function monitorAspectSize(size: MonitorSize, ratio: number) {
  if (size.fullscreen || !Number.isFinite(ratio) || ratio <= 0 || size.width <= 0 || size.height <= 0) return null;
  const scale = Number.isFinite(size.scale) && size.scale > 0 ? size.scale : 1;
  const width = Math.max(size.width, Math.ceil(240 * scale), Math.ceil(135 * scale * ratio));
  const height = Math.round(width / ratio);
  return width !== size.width || Math.abs(height - size.height) > 1 ? { width, height } : null;
}

/** Coalesce native events, discard stale reads, and never overlap setSize.
 * A trailing event during setSize gets another read after that write settles. */
export function createMonitorSizer(port: {
  read: () => Promise<MonitorSize>;
  resize: (width: number, height: number) => Promise<void>;
  ratio: () => number;
  fullscreen: (value: boolean) => void;
  error: (reason: unknown) => void;
}) {
  let revision = 0, running = false, disposed = false;
  const request = () => {
    if (disposed) return;
    revision++;
    if (!running) void drain();
  };
  const drain = async () => {
    running = true;
    let seen = 0;
    try {
      do {
        seen = revision;
        const size = await port.read();
        if (disposed) return;
        if (seen !== revision) continue;
        port.fullscreen(size.fullscreen);
        const target = monitorAspectSize(size, port.ratio());
        if (target) await port.resize(target.width, target.height);
      } while (!disposed && seen !== revision);
    } catch (error) {
      if (!disposed) port.error(error);
    } finally {
      running = false;
      if (!disposed && seen !== revision) void drain();
    }
  };
  return { request, dispose: () => { disposed = true; } };
}
