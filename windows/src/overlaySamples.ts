/** A hold costs one record. Motion is expanded only for the part being
 * rendered, even on hour-long projects with a continuously tracked label. */
export interface OverlaySpan {
  start: number;
  end: number;
  sampleTime: number;
  fps?: number;
}

export function overlaySpan(start: number, end: number, fps?: number): OverlaySpan {
  const span: OverlaySpan = { start, end, sampleTime: (start + end) / 2 };
  if (fps !== undefined) span.fps = Math.max(1, Math.min(120, Math.round(fps || 30)));
  return span;
}

// Derive boundaries from integer frame numbers, never accumulated timesteps.
// Cuts inside a frame are preserved for exact seeks and range exports. Use
// the midpoint of the visible portion so the insertion frame is legible.
function pictureAt(span: OverlaySpan, time: number): OverlaySpan {
  const fps = span.fps;
  if (!fps) return span;
  let frame = Math.floor(time * fps);
  // (n / fps) * fps can land one ulp below n, or round up just before n.
  if ((frame + 1) / fps <= time) frame++;
  else if (frame / fps > time) frame--;
  return overlaySpan(Math.max(span.start, frame / fps), Math.min(span.end, (frame + 1) / fps));
}

function locate(spans: readonly OverlaySpan[], time: number) {
  let lo = 0, hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid].end <= time) lo = mid + 1;
    else hi = mid;
  }
  return spans[lo]?.start <= time ? spans[lo] : undefined;
}

export function sampleTimeAt(spans: readonly OverlaySpan[], time: number, outside = time) {
  const span = locate(spans, time);
  return span ? pictureAt(span, time).sampleTime : outside;
}

export function* overlayPictures(spans: readonly OverlaySpan[], time?: number): Generator<OverlaySpan> {
  if (time !== undefined) {
    const span = locate(spans, time);
    if (span) yield pictureAt(span, time);
    return;
  }
  for (const span of spans) {
    for (let at = span.start; at < span.end;) {
      const picture = pictureAt(span, at);
      yield picture;
      at = picture.end;
    }
  }
}
