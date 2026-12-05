import type { Segment } from "./model";

const BASE_PIXELS_PER_SECOND = 64;
function positive(value: number, name: string) {
  if (!Number.isFinite(value) || value <= 0)
    throw new RangeError(`${name} must be finite and greater than zero`);
}
function nonnegative(value: number, name: string) {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError(`${name} must be finite and nonnegative`);
}

/** Zoom is the only input that changes the horizontal time scale. */
export function pixelsPerSecond(scale: number): number {
  positive(scale, "scale");
  return BASE_PIXELS_PER_SECOND * scale;
}

/** Timeline extent in seconds, including at least two seconds after the edit.
 * Set the scroll content's pixel width to this result multiplied by pps.
 */
export function timelineExtent(duration: number, viewportWidth: number, pps: number): number {
  nonnegative(duration, "duration");
  nonnegative(viewportWidth, "viewportWidth");
  positive(pps, "pps");
  return Math.max(duration + 2, viewportWidth / pps);
}

export interface RulerTick { time: number; x: number; label: string }

/** Nice 1/2/5 intervals near 80 pixels, with at least 60 pixels for labels. */
export function rulerTicks(extent: number, pps: number): RulerTick[] {
  nonnegative(extent, "extent");
  positive(pps, "pps");
  const ideal = 80 / pps;
  const exponent = Math.floor(Math.log10(ideal));
  const choices: number[] = [];
  for (let power = exponent - 1; power <= exponent + 1; power++)
    for (const coefficient of [1, 2, 5]) {
      const step = coefficient * 10 ** power;
      if (step * pps >= 60 - 1e-8) choices.push(step);
    }
  const step = choices.reduce((best, value) =>
    Math.abs(value * pps - 80) < Math.abs(best * pps - 80) ? value : best,
  );
  const precision = Math.max(0, -Math.floor(Math.log10(step)));
  const count = Math.floor(extent / step + 1e-9);
  return Array.from({ length: count + 1 }, (_, index) => {
    // Multiplication plus decimal rounding avoids accumulated 0.2-second drift.
    const time = Number((index * step).toFixed(Math.min(precision, 12)));
    const minutes = Math.floor(time / 60);
    const seconds = (time - minutes * 60).toFixed(precision);
    const label = `${String(minutes).padStart(2, "0")}:${seconds.padStart(precision ? precision + 3 : 2, "0")}`;
    return { time, x: time * pps, label };
  });
}

/** Drop time is measured in the ORIGINAL timeline, before removing the dragged
 * clip. Other clip centers stay in those coordinates. The result is the index
 * in the array with movingId removed (0 through remaining.length inclusive).
 * At an exact center the drop goes after that clip. The input is never mutated.
 */
export function segmentInsertionIndex(segments: readonly Segment[], movingId: string, dropTime: number): number {
  if (!Number.isFinite(dropTime)) throw new RangeError("dropTime must be finite");
  if (!segments.some(segment => segment.id === movingId))
    throw new RangeError("Moving segment was not found");
  let clock = 0, insertion = 0;
  for (const segment of segments) {
    nonnegative(segment.sourceDuration, "sourceDuration");
    positive(segment.playbackRate, "playbackRate");
    clock = Math.max(clock, segment.start ?? 0);
    const duration = segment.sourceDuration / segment.playbackRate;
    if (segment.id !== movingId && dropTime >= clock + duration / 2) insertion++;
    clock += duration;
  }
  return insertion;
}

export interface FilmSample {
  left: number;
  /** Render image at this fixed width inside an overflow-hidden clip. */
  width: number;
  /** Last cell may be clipped, but its image must not be stretched. */
  visibleWidth: number;
  sourceTime: number;
}

/** Fixed-width filmstrip cells sampled at their visible centers. sourceDuration
 * is the complete media duration; segment.sourceDuration is the trimmed range.
 * widthPx should be (segment.sourceDuration / playbackRate) * pps.
 */
export function filmSamples(segment: Segment, sourceDuration: number, widthPx: number, thumbWidth = 96): FilmSample[] {
  nonnegative(sourceDuration, "sourceDuration");
  nonnegative(widthPx, "widthPx");
  nonnegative(segment.sourceStart, "sourceStart");
  nonnegative(segment.sourceDuration, "segment.sourceDuration");
  positive(segment.playbackRate, "playbackRate");
  positive(thumbWidth, "thumbWidth");
  if (!widthPx || !sourceDuration || !segment.sourceDuration) return [];
  return Array.from({ length: Math.ceil(widthPx / thumbWidth) }, (_, index) => {
    const left = index * thumbWidth;
    const visibleWidth = Math.min(thumbWidth, widthPx - left);
    const sourceTime = Math.min(sourceDuration,
      segment.sourceStart + ((left + visibleWidth / 2) / widthPx) * segment.sourceDuration);
    return { left, width: thumbWidth, visibleWidth, sourceTime };
  });
}

/** How much a clip of this pixel width can show: full, then no label, no duration, frames only. */
export function segmentDensity(width: number) {
  return width < 24 ? "narrow tiny micro" : width < 72 ? "narrow tiny" : width < 140 ? "narrow" : "";
}

export type FilmCell =
  | { kind: "sample"; key: string; sample: FilmSample }
  | { kind: "gap"; key: string; width: number };

/**
 * Only the thumbnail cells near the timeline viewport are rendered; runs of
 * off-screen cells collapse into one spacer so the strip keeps its width. A
 * long clip at high zoom otherwise produced thousands of images per render.
 */
export function visibleFilm(samples: FilmSample[], clipLeft: number, viewportLeft: number, viewportWidth: number, margin = 256): FilmCell[] {
  if (!(viewportWidth > 0)) return samples.map((sample, index) => ({ kind: "sample", key: String(index), sample }));
  const from = viewportLeft - clipLeft - margin, to = viewportLeft - clipLeft + viewportWidth + margin;
  const cells: FilmCell[] = [];
  let x = 0, gap: { kind: "gap"; key: string; width: number } | null = null;
  samples.forEach((sample, index) => {
    const visible = x + sample.width > from && x < to;
    if (visible) { gap = null; cells.push({ kind: "sample", key: String(index), sample }); }
    else if (gap) gap.width += sample.width;
    else { gap = { kind: "gap", key: `gap-${index}`, width: sample.width }; cells.push(gap); }
    x += sample.width;
  });
  return cells;
}
