/**
 * Subtitle inline highlight syntax: wrap one key phrase per cue with *...*.
 * Example: "记住这个组合键，*自动布局*" -> before="记住这个组合键，", highlight="自动布局", after=""
 */

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

const HIGHLIGHT_RE = /\*([^*\r\n]+?)\*/;

/** Parse at most one *highlight* phrase in a single subtitle line/cue. */
export function parseSubtitleHighlight(text: string): {
  segments: HighlightSegment[];
  hasHighlight: boolean;
  plain: string;
} {
  const match = HIGHLIGHT_RE.exec(text);
  if (!match || !match[1].trim()) {
    return {
      segments: [{ text, highlighted: false }],
      hasHighlight: false,
      plain: text,
    };
  }
  const start = match.index;
  const end = start + match[0].length;
  const segments: HighlightSegment[] = [];
  if (start > 0) segments.push({ text: text.slice(0, start), highlighted: false });
  segments.push({ text: match[1], highlighted: true });
  if (end < text.length) segments.push({ text: text.slice(end), highlighted: false });
  return {
    segments,
    hasHighlight: true,
    plain: text.slice(0, start) + match[1] + text.slice(end),
  };
}

/** Strip inline *highlight* markers for SRT export or plain character metrics. */
export function stripSubtitleHighlight(text: string): string {
  return text.replace(HIGHLIGHT_RE, "$1");
}

/**
 * Toggle *highlight* around a selection range in a subtitle editor input.
 * Enforces the single-highlight-per-cue rule: applying a new highlight cleans
 * any previous *...* pair first.
 */
export function toggleSubtitleHighlightRange(
  text: string,
  selStart: number,
  selEnd: number,
): { text: string; start: number; end: number } {
  const s = Math.max(0, Math.min(text.length, Math.min(selStart, selEnd)));
  const e = Math.max(0, Math.min(text.length, Math.max(selStart, selEnd)));

  // If the selected span is already wrapped by *, unwrap it.
  if (s > 0 && e < text.length && text[s - 1] === "*" && text[e] === "*") {
    const next = text.slice(0, s - 1) + text.slice(s, e) + text.slice(e + 1);
    return { text: next, start: s - 1, end: e - 1 };
  }
  const selected = text.slice(s, e);
  if (selected.startsWith("*") && selected.endsWith("*") && selected.length >= 3) {
    const inner = selected.slice(1, -1);
    const next = text.slice(0, s) + inner + text.slice(e);
    return { text: next, start: s, end: s + inner.length };
  }

  // If nothing is selected, either remove existing highlight or wrap the last 2–4 chars.
  if (s === e) {
    if (HIGHLIGHT_RE.test(text)) {
      const stripped = stripSubtitleHighlight(text);
      return { text: stripped, start: stripped.length, end: stripped.length };
    }
    const trimmed = text.trimEnd();
    if (!trimmed) return { text, start: s, end: e };
    const take = Math.min(4, Math.max(1, trimmed.length));
    const from = trimmed.length - take;
    const next = trimmed.slice(0, from) + "*" + trimmed.slice(from) + "*" + text.slice(trimmed.length);
    return { text: next, start: from + 1, end: from + 1 + take };
  }

  // Strip any previous *...* before applying the new highlight.
  const cleanBefore = stripSubtitleHighlight(text.slice(0, s));
  const cleanMid = selected.replace(/\*/g, "");
  const cleanAfter = stripSubtitleHighlight(text.slice(e));
  if (!cleanMid.trim()) return { text, start: s, end: e };
  const next = `${cleanBefore}*${cleanMid}*${cleanAfter}`;
  return {
    text: next,
    start: cleanBefore.length + 1,
    end: cleanBefore.length + 1 + cleanMid.length,
  };
}
