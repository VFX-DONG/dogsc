import { buildChapters, chapterBarOf, chapterBarRect, paintChapter, type ChapterPass } from "./chapterBar";
import { totalDuration, type Project } from "./model";
import { getStylePack } from "./packaging";

type Rect = [number, number, number, number];
export type ChapterMotion = {
  kind: "left" | "right" | "move";
  from: number;
  to: number;
  // Amplitude and pivot are fractions of the output height. Tilt is in radians.
  bounce?: { hz: number; amplitude: number; tilt: number; y: number };
};
type Layer = {
  key: string;
  rect: Rect;
  image: HTMLCanvasElement;
  motion?: ChapterMotion;
};
type TimedLayer = Layer & { start: number; end: number };

function surface(scale: number, w: number, h: number, x = 0, y = 0) {
  const c = document.createElement("canvas");
  c.width = Math.ceil(w * scale);
  c.height = Math.ceil(h * scale);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("Chapter canvas unavailable");
  ctx.scale(c.width / w, c.height / h);
  ctx.translate(-x, -y);
  return ctx;
}

// Both WebViews and the native manifest consume this plan. Artwork changes
// only at chapter/state boundaries. Motion is evaluated at the requested time.
export function chapterLayers(project: Project, width: number, height: number, scale = 1) {
  const makeSurface = surface.bind(null, scale);
  const settings = chapterBarOf(project),
    total = totalDuration(project);
  const chapters = buildChapters(project);
  const pack = getStylePack(settings.packId);
  const rect = chapterBarRect(settings, width, height);
  const pad = Math.ceil((160 * height) / 1080 + 8);
  const top = Math.max(0, Math.floor(rect.top - pad));
  const bottom = Math.min(height, Math.ceil(rect.top + rect.height + pad));
  const h = bottom - top;
  const boundaries = new Set([0, total, ...chapters.map((c) => c.start)]);
  const cuts = [...boundaries].sort((a, b) => a - b);
  const signature = JSON.stringify([
    "chapter-layers-v6",
    settings,
    chapters,
    total,
    width,
    height,
    scale,
    pack?.basePackId,
    pack?.font,
    pack?.palette,
  ]);
  const sprites = new Map<string, HTMLCanvasElement>();
  function sprite(key: string, paint: () => HTMLCanvasElement) {
    let image = sprites.get(key);
    if (!image) {
      image = paint();
      sprites.set(key, image);
    }
    return image;
  }

  function interval(i: number) {
    const start = cuts[i - 1],
      end = cuts[i];
    const layers: TimedLayer[] = [];
    let heads: ChapterPass["headStates"], clock: ChapterPass["clock"], counter: ChapterPass["counter"];
    for (const filled of [false, true]) {
      const ctx = makeSurface(width, h, 0, top);
      const pass: ChapterPass = { start, end, filled };
      if (chapters.length > 1)
        pass.backdrop = (paint) => {
          const key = "base:" + filled;
          const base = sprites.get(key);
          if (!base) {
            ctx.save();
            paint();
            ctx.restore();
            const copy = makeSurface(width, h);
            copy.resetTransform();
            copy.drawImage(ctx.canvas, 0, 0);
            sprites.set(key, copy.canvas);
            return;
          }
          ctx.save();
          ctx.resetTransform();
          ctx.globalAlpha = 1;
          ctx.drawImage(base, 0, 0);
          ctx.restore();
        };
      paintChapter(ctx, settings, chapters, total, (start + end) / 2, width, height, pass);
      if (!pass.edge) throw Error("Missing chapter progress bounds");
      const [from, to] = pass.edge;
      layers.push({
        start,
        end,
        key: "rail:" + i + ":" + filled,
        image: ctx.canvas,
        rect: [0, top / height, 1, h / height],
        motion: { kind: filled ? "left" : "right", from: from / width, to: to / width },
      });
      heads = pass.headStates ?? (pass.head ? [{ start, end, head: pass.head }] : []);
      clock = pass.clock;
      counter = pass.counter;
    }
    for (const { start, end, head } of heads ?? []) {
      const { x, paint, bounce, stateKey } = head;
      const key = "head:" + (stateKey ?? "default");
      const image = sprite(key, () => {
        const ctx = makeSurface(2 * pad, h, 0, top);
        paint(ctx, pad);
        return ctx.canvas;
      });
      layers.push({
        start,
        end,
        key,
        image,
        rect: [-pad / width, top / height, (2 * pad) / width, h / height],
        motion: {
          kind: "move",
          from: x[0] / width,
          to: x[1] / width,
          bounce: bounce && { ...bounce, amplitude: bounce.amplitude / height, y: bounce.y / height },
        },
      });
    }
    return { start, end, layers, clock, counter };
  }
  type Interval = ReturnType<typeof interval>;
  const radius = Math.ceil((16 * height) / 1080 + 3);
  function glyph(clock: NonNullable<ChapterPass["clock"]>, char: string, x: number): Layer {
    const key = "glyph:" + char;
    const image = sprite(key, () => {
      const ctx = makeSurface(2 * radius, 2 * radius);
      clock.paint(ctx, char, radius, radius);
      return ctx.canvas;
    });
    return {
      key,
      image,
      rect: [(x - radius) / width, (clock.y - radius) / height, (2 * radius) / width, (2 * radius) / height],
    };
  }
  function percent(counter: NonNullable<ChapterPass["counter"]>, n: number): Layer {
    const x = Math.floor(counter.x),
      y = Math.floor(counter.y);
    const w = Math.ceil(counter.x + counter.width) - x,
      h = Math.ceil(counter.y + counter.height) - y;
    const key = "percent:" + n;
    const image = sprite(key, () => {
      const ctx = makeSurface(w, h, x, y);
      counter.paint(ctx, (n * total) / 100);
      return ctx.canvas;
    });
    return { key, image, rect: [x / width, y / height, w / width, h / height] };
  }
  // Only retain the current rail pair in the viewer. Seeking directly to a
  // distant chapter never requires traversing or painting intermediate frames.
  let active: Interval | undefined;
  function draw(ctx: CanvasRenderingContext2D, time: number) {
    if (total <= 0) return;
    const t = Math.max(0, Math.min(total, time));
    if (!active || t < active.start || (t >= active.end && active.end < total)) {
      let lo = 1,
        hi = cuts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cuts[mid] <= t) lo = mid + 1;
        else hi = mid;
      }
      active = interval(lo);
    }
    const { layers, clock, counter } = active;
    const paint = ({ image, rect: [x, y, w, h], motion }: Layer, fraction = 0) => {
      ctx.save();
      if (motion) {
        const edge = (motion.from + (motion.to - motion.from) * fraction) * width;
        if (motion.kind === "move") {
          ctx.translate(edge, 0);
          const b = motion.bounce;
          if (b) {
            const wave = Math.sin(2 * Math.PI * b.hz * t);
            ctx.translate(0, (b.y - Math.abs(wave) * b.amplitude) * height);
            ctx.rotate(wave * b.tilt);
            ctx.translate(0, -b.y * height);
          }
        } else {
          // GPU tests pixel centers against a half-open wipe. Integer clips
          // prevent a translucent seam between the two complementary images.
          const cut = Math.ceil(edge - 0.5);
          ctx.beginPath();
          if (motion.kind === "left") ctx.rect(0, 0, cut, height);
          else ctx.rect(cut, 0, width - cut, height);
          ctx.clip();
        }
      }
      ctx.drawImage(image, Math.round(x * width), Math.round(y * height), w * width, h * height);
      ctx.restore();
    };
    for (const layer of layers) {
      if (t < layer.start || (t >= layer.end && layer.end < total)) continue;
      paint(layer, (t - layer.start) / (layer.end - layer.start));
    }
    if (clock) for (const { char, x } of clock.glyphs(t)) if (char !== " ") paint(glyph(clock, char, x));
    if (counter) paint(percent(counter, Math.round((t / total) * 100)));
  }
  function* entries(): Generator<TimedLayer> {
    let clock: ChapterPass["clock"], counter: ChapterPass["counter"];
    const recent = new Map<number, Layer>();
    for (let i = 1; i < cuts.length; i++) {
      const section = interval(i);
      // Keep the two-draw fast path for short projects. Longer timelines share
      // identical parts of the strip between chapters, including after edits.
      if (chapters.length <= 2) yield* section.layers;
      else {
        const [empty, full, ...heads] = section.layers;
        yield* railTiles(empty, full, recent);
        yield* heads;
      }
      clock = section.clock;
      counter = section.counter;
    }
    if (counter)
      for (let n = 0; n <= 100; n++) {
        yield {
          ...percent(counter, n),
          start: Math.max(0, ((n - 0.5) * total) / 100),
          end: Math.min(total, ((n + 0.5) * total) / 100),
        };
      }
    if (clock) {
      // Merge adjacent runs before yielding. Only changed digits need new entries.
      const last = new Map<number, TimedLayer>();
      for (let start = 0; start < total; start++) {
        const end = Math.min(total, start + 1);
        for (const { char, x } of clock.glyphs(start)) {
          if (char === " ") continue;
          const layer = glyph(clock, char, x),
            previous = last.get(x);
          if (previous?.key === layer.key && previous.end === start) {
            previous.end = end;
            continue;
          }
          if (previous) yield previous;
          last.set(x, { ...layer, start, end });
        }
      }
      yield* last.values();
    }
  }
  return { signature, draw, entries, bounds: { top, height: h } };
}

// Split along whole source pixels to keep adjacent translucent tiles disjoint.
// At most 12 columns are visible, with both colours needed only in columns
// crossed by the moving edge during the current chapter. Keep the same order
// across chapter changes so unchanged GPU sprite slots stay resident.
function* railTiles(empty: TimedLayer, full: TimedLayer, recent: Map<number, Layer>): Generator<TimedLayer> {
  const { width, height } = empty.image;
  const columns = Math.min(12, width);
  const { from, to } = full.motion!;
  const secondSide: TimedLayer[] = [];
  for (let i = 0; i < columns; i++) {
    const x = Math.round((width * i) / columns),
      end = Math.round((width * (i + 1)) / columns);
    let emitted = false;
    for (const layer of [full, empty]) {
      if (layer === full ? x >= to * width : end <= from * width) continue;
      const moving = x < to * width && end > from * width;
      const slot = 2 * i + Number(layer === full);
      const tile = cropTile(layer, x, end - x, height, recent.get(slot));
      if (!tile) continue;
      recent.set(slot, tile);
      const entry = { ...tile, start: layer.start, end: layer.end, motion: moving ? layer.motion : undefined };
      if (emitted) secondSide.push(entry);
      else yield entry;
      emitted = true;
    }
  }
  yield* secondSide;
}

// Hash the visible RGBA and dimensions, independent of position, time, or
// chapter names elsewhere in the rail. No history of full-size images is kept.
function cropTile(layer: Layer, x: number, w: number, h: number, previous?: Layer): Layer | undefined {
  const source = layer.image.getContext("2d")!;
  const pixels = new Uint32Array(source.getImageData(x, 0, w, h).data.buffer);
  let left = w,
    right = 0,
    top = h,
    bottom = 0;
  for (let y = 0; y < h; y++) {
    const offset = y * w;
    let a = 0,
      b = w;
    while (a < b && !pixels[offset + a]) a++;
    if (a === b) continue;
    while (!pixels[offset + b - 1]) b--;
    left = Math.min(left, a);
    right = Math.max(right, b);
    top = Math.min(top, y);
    bottom = y + 1;
  }
  if (top === h) return;
  let a = 0x811c9dc5,
    b = 0xcbf29ce4;
  for (let y = top; y < bottom; y++)
    for (let i = y * w + left; i < y * w + right; i++) {
      const pixel = pixels[i];
      a = Math.imul(a ^ pixel, 0x01000193) >>> 0;
      b = Math.imul(b ^ pixel ^ (a >>> 16), 0x85ebca6b) >>> 0;
    }
  const tw = right - left,
    th = bottom - top;
  const key = "tile:v1:" + tw + ":" + th + ":" + a + ":" + b;
  let image = previous?.key === key ? previous.image : undefined;
  if (!image) {
    const ctx = surface(1, tw, th);
    ctx.drawImage(layer.image, x + left, top, tw, th, 0, 0, tw, th);
    image = ctx.canvas;
  }
  const [rx, ry, rw, rh] = layer.rect;
  const dx = rw / layer.image.width,
    dy = rh / h;
  return { key, image, rect: [rx + (x + left) * dx, ry + top * dy, tw * dx, th * dy] };
}
