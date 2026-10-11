export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type CaptureHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
export const captureHandles: CaptureHandle[] = [
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
  "nw",
];
const clamp = (n: number, low: number, high: number) =>
  Math.max(low, Math.min(high, n));

/** All selector geometry uses viewport-local logical pixels. */
export function clampCaptureRect(
  rect: CaptureRect,
  width: number,
  height: number,
): CaptureRect {
  const w = clamp(rect.width, 1, width),
    h = clamp(rect.height, 1, height);
  return {
    x: clamp(rect.x, 0, width - w),
    y: clamp(rect.y, 0, height - h),
    width: w,
    height: h,
  };
}
export function moveCaptureRect(
  rect: CaptureRect,
  dx: number,
  dy: number,
  width: number,
  height: number,
): CaptureRect {
  return clampCaptureRect(
    { ...rect, x: rect.x + dx, y: rect.y + dy },
    width,
    height,
  );
}
export function resizeCaptureRect(
  rect: CaptureRect,
  handle: CaptureHandle,
  dx: number,
  dy: number,
  width: number,
  height: number,
): CaptureRect {
  let left = rect.x,
    top = rect.y,
    right = rect.x + rect.width,
    bottom = rect.y + rect.height;
  const minWidth = Math.min(16, rect.width),
    minHeight = Math.min(16, rect.height);
  if (handle.includes("w")) left = clamp(left + dx, 0, right - minWidth);
  if (handle.includes("e")) right = clamp(right + dx, left + minWidth, width);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - minHeight);
  if (handle.includes("s"))
    bottom = clamp(bottom + dy, top + minHeight, height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}
export function drawCaptureRect(
  x: number,
  y: number,
  endX: number,
  endY: number,
  width: number,
  height: number,
  ratio = 0,
): CaptureRect {
  x = clamp(x, 0, width);
  y = clamp(y, 0, height);
  let dx = clamp(endX, 0, width) - x,
    dy = clamp(endY, 0, height) - y;
  if (ratio > 0) {
    const sx = dx < 0 ? -1 : 1,
      sy = dy < 0 ? -1 : 1;
    let w = Math.abs(dx),
      h = w / ratio;
    const maxHeight = sy < 0 ? y : height - y;
    if (h > maxHeight) {
      h = maxHeight;
      w = h * ratio;
    }
    dx = sx * w;
    dy = sy * h;
  }
  return {
    x: Math.min(x, x + dx),
    y: Math.min(y, y + dy),
    width: Math.abs(dx),
    height: Math.abs(dy),
  };
}

export interface CaptureCandidate extends CaptureRect {
  id: string;
  name: string;
  kind: "display" | "window";
}
/** This is only a UI hint: native confirmation remains authoritative. */
export function matchCaptureCandidate(
  rect: CaptureRect,
  candidates: CaptureCandidate[],
  tolerance = 8,
): CaptureCandidate | null {
  const matches = (candidate: CaptureCandidate) =>
    Math.max(
      Math.abs(rect.x - candidate.x),
      Math.abs(rect.y - candidate.y),
      Math.abs(rect.x + rect.width - candidate.x - candidate.width),
      Math.abs(rect.y + rect.height - candidate.y - candidate.height),
    ) <= tolerance;
  // Keep native's deterministic priority: first matching display, then first window.
  return (
    candidates.find(
      (candidate) => candidate.kind === "display" && matches(candidate),
    ) ||
    candidates.find(
      (candidate) => candidate.kind === "window" && matches(candidate),
    ) ||
    null
  );
}
