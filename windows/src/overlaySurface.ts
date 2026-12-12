type Paint = [string | number, (ctx: CanvasRenderingContext2D) => void] | null;
type Inputs = { graphics: Paint[]; keys: Paint; captions: Paint };
type Rail = {
  bounds: { top: number; height: number };
  draw(ctx: CanvasRenderingContext2D, time: number): void;
};

// Retain only the currently visible planes, regardless of project length.
// Offscreen software rasterization matches export text metrics. Only the
// presentation context performs animated transforms and texture composition.
export function createOverlaySurface() {
  const planes = new Map<string, { key: unknown; canvas: HTMLCanvasElement }>();
  let previous: { target: HTMLCanvasElement; scene: object; revision: number; rail: Rail | null } | undefined;
  let size = "";
  function composite(ctx: CanvasRenderingContext2D, rail: Rail | null, time: number, full: boolean) {
    const { width, height } = ctx.canvas;
    const y = full ? 0 : rail!.bounds.top,
      h = full ? height : rail!.bounds.height;
    const blit = (name: string) => {
      const plane = planes.get(name);
      if (plane) ctx.drawImage(plane.canvas, 0, y, width, h, 0, y, width, h);
    };
    ctx.clearRect(0, y, width, h);
    for (let i = 0; planes.has(String(i)); i++) blit(String(i));
    rail?.draw(ctx, time);
    blit("keys");
    blit("captions");
  }
  return {
    // Submit the same still via the playback compositor without readback.
    prime(target: HTMLCanvasElement, time: number) {
      if (!previous) return;
      const { width, height } = previous.target;
      if (target.width !== width) target.width = width;
      if (target.height !== height) target.height = height;
      const ctx = target.getContext("2d", { willReadFrequently: false });
      if (ctx) composite(ctx, previous.rail, time, previous.target !== target || !previous.rail);
    },
    draw(
      target: HTMLCanvasElement,
      width: number,
      height: number,
      scene: object,
      revision: number,
      rail: Rail | null,
      time: number,
      playing: boolean,
      inputs: Inputs,
    ) {
      const resize = target.width !== width || target.height !== height;
      if (resize) {
        target.width = width;
        target.height = height;
      }
      const dimensions = width + "x" + height;
      if (size !== dimensions) planes.clear();
      const invalidate = size !== dimensions || previous?.scene !== scene || previous.revision !== revision;
      size = dimensions;
      let full = resize || invalidate || previous?.target !== target || previous?.rail !== rail;
      // Paused frame inspection uses the same software rounding as export.
      // During playback allow GPU compositing without forcing readbacks.
      const ctx = target.getContext("2d", { willReadFrequently: !playing });
      if (!ctx) return;
      const layers: [string, Paint][] = inputs.graphics.map((paint, i) => [String(i), paint]);
      layers.push(["keys", inputs.keys], ["captions", inputs.captions]);
      for (const name of planes.keys()) {
        if (Number(name) >= inputs.graphics.length) {
          planes.delete(name);
          full = true;
        }
      }
      for (const [name, input] of layers) {
        const old = planes.get(name);
        if (!input) {
          if (planes.delete(name)) full = true;
          continue;
        }
        if (!invalidate && old?.key === input[0]) continue;
        const canvas = old?.canvas ?? document.createElement("canvas");
        if (!old) {
          canvas.width = width;
          canvas.height = height;
        }
        const layer = canvas.getContext("2d", { willReadFrequently: true });
        if (!layer) throw Error("Overlay canvas unavailable");
        layer.save();
        try {
          layer.clearRect(0, 0, width, height);
          input[1](layer);
        } finally {
          layer.restore();
        }
        planes.set(name, { canvas, key: input[0] });
        full = true;
      }
      previous = { target, scene, revision, rail };
      if (!full && !rail) return;
      composite(ctx, rail, time, full);
    },
  };
}
