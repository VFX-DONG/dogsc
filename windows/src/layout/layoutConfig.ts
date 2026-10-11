/**
 * Editor layout description.
 *
 * The editor is divided into six regions. Their arrangement lives here rather
 * than in component code, so later layout work only changes this descriptor
 * (and the matching CSS grid) instead of the regions themselves.
 */
export type RegionId = "menubar" | "library" | "viewer" | "inspector" | "timeline" | "statusbar";
/** Regions the user can hide from the View menu. The menu bar and viewer always stay. */
export type OptionalRegion = "library" | "inspector" | "timeline" | "statusbar";

export interface EditorLayout {
  version: 1;
  visible: Record<OptionalRegion, boolean>;
  /** Width of the parameter panel, excluding its tool rail. */
  inspectorWidth: number;
}

export const REGION_LABELS: Record<RegionId, string> = {
  menubar: "菜单栏",
  library: "素材",
  viewer: "视图",
  inspector: "参数",
  timeline: "时间轴",
  statusbar: "状态栏",
};

export const OPTIONAL_REGIONS: OptionalRegion[] = ["library", "inspector", "timeline", "statusbar"];

export const INSPECTOR_WIDTH = { min: 260, max: 480, default: 300 } as const;

export const DEFAULT_LAYOUT: EditorLayout = {
  version: 1,
  visible: { library: true, inspector: true, timeline: true, statusbar: true },
  inspectorWidth: INSPECTOR_WIDTH.default,
};

/**
 * Grid placement. Each row lists the grid areas from left to right; splitters
 * are areas too. Changing the order of these rows/columns is enough to move a
 * region elsewhere.
 */
export const LAYOUT_GRID = {
  areas: [
    ["menubar", "menubar", "menubar", "menubar"],
    ["library", "viewer", "inspector-splitter", "inspector"],
    ["timeline", "timeline", "timeline", "timeline"],
    ["statusbar", "statusbar", "statusbar", "statusbar"],
  ],
  rows: ["auto", "minmax(0, 1fr)", "auto", "auto"],
} as const;

const storageKey = "dogsc-editor-layout";

export function clampInspectorWidth(width: number) {
  return Math.round(Math.max(INSPECTOR_WIDTH.min, Math.min(INSPECTOR_WIDTH.max, Number.isFinite(width) ? width : INSPECTOR_WIDTH.default)));
}

export function normalizeLayout(value: unknown): EditorLayout {
  const input = (value && typeof value === "object" ? value : {}) as Partial<EditorLayout>;
  const visible = (input.visible && typeof input.visible === "object" ? input.visible : {}) as Partial<Record<OptionalRegion, unknown>>;
  return {
    version: 1,
    visible: Object.fromEntries(OPTIONAL_REGIONS.map(region => [region, typeof visible[region] === "boolean" ? visible[region] : true])) as Record<OptionalRegion, boolean>,
    inspectorWidth: clampInspectorWidth(Number(input.inspectorWidth ?? INSPECTOR_WIDTH.default)),
  };
}

export function loadLayout(): EditorLayout {
  try {
    return normalizeLayout(JSON.parse(globalThis.localStorage?.getItem(storageKey) || "null"));
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function saveLayout(layout: EditorLayout) {
  try { globalThis.localStorage?.setItem(storageKey, JSON.stringify(layout)); } catch { /* storage unavailable */ }
}

/** CSS grid declarations for the shell, with hidden regions collapsed to zero size. */
export function layoutGridStyle(layout: EditorLayout) {
  const columns = [
    layout.visible.library ? "auto" : "0px",
    "minmax(0, 1fr)",
    layout.visible.inspector ? "6px" : "0px",
    layout.visible.inspector ? "auto" : "0px",
  ];
  return {
    gridTemplateAreas: LAYOUT_GRID.areas.map(row => `"${row.join(" ")}"`).join(" "),
    gridTemplateColumns: columns.join(" "),
    gridTemplateRows: LAYOUT_GRID.rows.join(" "),
  };
}
