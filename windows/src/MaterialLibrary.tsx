import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  ChevronLeft,
  FileVideo,
  LayoutGrid,
  List,
  Film, Image as ImageIcon, Video,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Music,
  Info,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { ObjectColor, colorKey } from "./ObjectColor";
import { timecode } from "./model";
import { t } from "./i18n";
import "./material-library.css";

export interface MediaProperties {
  name?: string;
  path?: string;
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  sizeBytes?: number;
  videoCodec?: string | null;
  audioCodec?: string | null;
}
export interface LibraryItem {
  id: string;
  name: string;
  duration?: number;
  thumbnail?: string;
  timeline?: boolean;
  usedCount?: number;
  onAppend: () => Promise<void>;
  onOverlay?: () => Promise<void>;
  onReplace?: () => Promise<void>;
  onRename: (name: string) => Promise<void>;
  onDelete: () => Promise<void>;
  onProperties?: () => Promise<MediaProperties>;
  kind?: "video" | "audio" | "image";
  folderId?: string | null;
  /** Show the file selected in Explorer. */
  onReveal?: () => Promise<void>;
  onExport?: (ids: string[]) => void;
  onOpen?: () => Promise<void>;
}
export interface LibraryFolderItem { id: string; name: string; system?: boolean }
export interface MaterialLibraryProps {
  colors?: Record<string,string>;
  onColor?: (ids:string[],color:string) => void;
  revealRequest?: { id: string; nonce: number } | null;
  items: LibraryItem[];
  busy: boolean;
  /** Retained for older hosts; the material library no longer collapses. */
  onClose?: () => void;
  onError: (error: unknown) => void;
  onPointerDragStart?: LibraryPointerDragStart;
  onDeleteItems?: (ids: string[]) => Promise<void>;
  width: number;
  onWidthChange: (width: number) => void;
  maxWidth: number;
  /** Primary actions (import, record) shown above the library. */
  actions?: React.ReactNode;
  menuActions?: React.ReactNode;
  onSelectionChange?: (ids: string[]) => void;
  folders?: LibraryFolderItem[];
  onCreateFolder?: (name: string) => Promise<string | void>;
  onRenameFolder?: (id: string, name: string) => Promise<void>;
  onDeleteFolder?: (id: string) => Promise<void>;
  onMoveItems?: (ids: string[], folderId: string | null) => Promise<void>;
}
export type LibraryPointerDragStart = (
  id: string,
  event: ReactPointerEvent<HTMLElement>,
  onDragged: () => void,
) => void;
export interface LibraryPreferences {
  view: "icons" | "list";
  previewSize: number;
  sort: "import" | "name" | "duration";
  descending: boolean;
}
export const libraryPreferencesKey = "dogsc.material-library.v2";
export const libraryWidthKey = "dogsc.material-library.width.v1";
export const libraryPreviewSizes = [
  { label: "小", value: 96 },
  { label: "中", value: 144 },
  { label: "大", value: 192 },
] as const;
function preferredWidth(value: number) {
  return Number.isFinite(value) ? Math.max(220, Math.min(560, Math.round(value))) : 320;
}

// Both library tabs share one preference. A small window temporarily limits
// the displayed width without overwriting the user's choice on startup.
export function useLibraryWidth() {
  const [preferred, setPreferred] = useState(() => {
    try {
      const stored = localStorage.getItem(libraryWidthKey);
      return stored ? preferredWidth(Number(stored)) : 320;
    } catch {
      return 320;
    }
  });
  const [viewport, setViewport] = useState(() => window.innerWidth);
  useEffect(() => {
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", resize);
    resize();
    return () => window.removeEventListener("resize", resize);
  }, []);
  const maxWidth = preferredWidth(viewport <= 1280 ? viewport / 4 : viewport - 640);
  const width = Math.min(preferred, maxWidth);
  function onWidthChange(value: number) {
    const next = Math.min(preferredWidth(value), maxWidth);
    if (next === width) return;
    setPreferred(next);
    try {
      localStorage.setItem(libraryWidthKey, String(next));
    } catch {
      // The in-memory preference still works when storage is unavailable.
    }
  }
  return { width, maxWidth, onWidthChange };
}

export interface LibrarySelection {
  ids: string[];
  anchor: string | null;
}
interface SelectionModifiers {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}
type SelectionReason = "click" | "focus" | "context" | "drag";
export function selectLibraryItems(
  selection: LibrarySelection,
  id: string,
  orderedIds: string[],
  modifiers: SelectionModifiers = {},
  reason: SelectionReason = "click",
): LibrarySelection {
  const current = selection.ids.filter((value) => orderedIds.includes(value));
  if (!orderedIds.includes(id))
    return { ids: current, anchor: selection.anchor };
  if (reason !== "click")
    return current.includes(id)
      ? { ids: current, anchor: selection.anchor }
      : { ids: [id], anchor: id };
  if (modifiers.shiftKey) {
    const anchor =
      selection.anchor && orderedIds.includes(selection.anchor)
        ? selection.anchor
        : id;
    const a = orderedIds.indexOf(anchor),
      b = orderedIds.indexOf(id),
      range = orderedIds.slice(Math.min(a, b), Math.max(a, b) + 1);
    return {
      ids:
        modifiers.ctrlKey || modifiers.metaKey
          ? [...new Set([...current, ...range])]
          : range,
      anchor,
    };
  }
  if (modifiers.ctrlKey || modifiers.metaKey)
    return {
      ids: current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id],
      anchor: id,
    };
  return { ids: [id], anchor: id };
}
export const libraryItemMime = "application/x-dogsc-library-item";
export function normalizeLibraryPreferences(
  value: unknown,
): LibraryPreferences {
  const input = (
    value && typeof value === "object" ? value : {}
  ) as Partial<LibraryPreferences>;
  return {
    view: input.view === "list" ? "list" : "icons",
    previewSize:
      typeof input.previewSize === "number" &&
      Number.isFinite(input.previewSize)
        ? input.previewSize < 120
          ? 96
          : input.previewSize < 168
            ? 144
            : 192
        : 144,
    sort:
      input.sort === "name" || input.sort === "duration"
        ? input.sort
        : "import",
    descending: input.descending === true,
  };
}
export function readLibraryPreferences(): LibraryPreferences {
  try {
    const saved = localStorage.getItem(libraryPreferencesKey);
    if (saved) return normalizeLibraryPreferences(JSON.parse(saved));
    // Keep the old sort and view, upgrading the former small default once.
    const previous = normalizeLibraryPreferences(JSON.parse(localStorage.getItem("dogsc.material-library.v1") || "null"));
    return { ...previous, previewSize: Math.max(144,previous.previewSize) };
  } catch {
    return normalizeLibraryPreferences(null);
  }
}
export function sortLibraryItems(
  items: LibraryItem[],
  preferences: LibraryPreferences,
): LibraryItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      let order = a.index - b.index;
      if (preferences.sort === "name")
        order = a.item.name.localeCompare(b.item.name, "zh-CN", {
          numeric: true,
          sensitivity: "base",
        });
      if (preferences.sort === "duration") {
        const av = a.item.duration,
          bv = b.item.duration;
        const validA = typeof av === "number" && Number.isFinite(av),
          validB = typeof bv === "number" && Number.isFinite(bv);
        if (validA !== validB) return validA ? -1 : 1;
        order = validA && validB ? av - bv : 0;
      }
      return (preferences.descending ? -order : order) || a.index - b.index;
    })
    .map((entry) => entry.item);
}
export function libraryMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return {
    left: Math.max(8, Math.min(x, width - 198)),
    top: Math.max(8, Math.min(y, height - 170)),
  };
}
export function formatMediaSize(bytes?: number) {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes,
    index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  return `${index ? value.toFixed(value >= 100 ? 0 : 1) : value} ${units[index]}`;
}

export function MediaPropertiesDialog({
  name,
  properties,
  loading,
  error,
  onClose,
}: {
  name: string;
  properties: MediaProperties | null;
  loading: boolean;
  error: string;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  const p = properties;
  const rows = [
    ["名称", p?.name || name],
    ["路径", p?.path || "—"],
    [
      "时长",
      p?.duration != null && Number.isFinite(p.duration)
        ? timecode(p.duration)
        : "—",
    ],
    ["分辨率", p?.width && p.height ? `${p.width} × ${p.height}` : "—"],
    [
      "帧率",
      p?.fps != null && p.fps > 0 ? `${Number(p.fps.toFixed(3))} fps` : "—",
    ],
    ["文件大小", formatMediaSize(p?.sizeBytes)],
    ["视频编码", p?.videoCodec || "—"],
    ["音频编码", p?.audioCodec || "—"],
  ];
  return (
    <div
      className="material-properties-overlay"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
        if (event.key === "Tab") {
          event.preventDefault();
          closeRef.current?.focus();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t("媒体属性：{name}", { name })}
        className="material-properties-dialog"
      >
        <header>
          <strong>{t("媒体属性")}</strong>
          <button
            type="button"
            ref={closeRef}
            aria-label={t("关闭媒体属性")}
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </header>
        {loading ? (
          <div className="material-properties-loading" role="status">
            <LoaderCircle size={18} className="material-library-spinner" />
            {t("正在读取媒体信息…")}
          </div>
        ) : (
          <dl>
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt>{t(label)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {error && (
          <p className="material-library-error error-details" role="alert">
            {error}
          </p>
        )}
      </section>
    </div>
  );
}

export function MaterialLibraryCard({
  item,
  busy,
  onError,
  selected = false,
  onSelect,
  onPointerDragStart,
  onDeleteSelected,
  selectionCount = 1,
  exportIds,
  folders = [],
  onMove, color, onColor,
}: {
  color?: string;
  onColor?: (color:string) => void;
  folders?: LibraryFolderItem[];
  onMove?: (folderId: string | null) => Promise<void>;
  item: LibraryItem;
  busy: boolean;
  onError: (error: unknown) => void;
  selected?: boolean;
  onSelect?: (modifiers?: SelectionModifiers, reason?: SelectionReason) => void;
  onPointerDragStart?: LibraryPointerDragStart;
  onDeleteSelected?: () => Promise<void>;
  selectionCount?: number;
  exportIds?: string[];
}) {
  const [editing, setEditing] = useState(false),
    [draft, setDraft] = useState(item.name);
  const [pending, setPending] = useState<"append" | "rename" | "delete" | null>(
      null,
    ),
    [error, setError] = useState("");
  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null);
  const [properties, setProperties] = useState<{
    loading: boolean;
    value: MediaProperties | null;
    error: string;
  } | null>(null);
  const locked = useRef(false),
    cardRef = useRef<HTMLElement>(null),
    menuRef = useRef<HTMLDivElement>(null),
    propertiesRevision = useRef(0),
    suppressClick = useRef(false),
    pointerGeneration = useRef(0),
    pointerFocusPending = useRef(false),
    renameCanceled = useRef(false);
  const disabled = busy || pending !== null;
  function ignoreDraggedEvent(event: {
    preventDefault: () => void;
    stopPropagation: () => void;
    target?: EventTarget | null;
  }) {
    // Portals still bubble through the card in React; do not swallow their actions.
    if (
      (event.target as Element | null)?.closest?.(
        "[role='menu'],[role='dialog'],input,button,select,textarea",
      )
    )
      return false;
    if (!suppressClick.current) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  const focusCard = () => cardRef.current?.focus();
  const closeMenu = () => {
    setMenu(null);
    focusCard();
  };
  useEffect(
    () => () => {
      ++propertiesRevision.current;
    },
    [],
  );
  useEffect(() => {
    if (!menu) return;
    const node = menuRef.current;
    if (node?.offsetHeight) node.style.top = Math.max(8, Math.min(menu.top,window.innerHeight-node.offsetHeight-8))+"px";
    menuRef.current
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus();
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    const close = () => setMenu(null);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);
  async function run(
    kind: "append" | "rename" | "delete",
    operation: () => Promise<void>,
  ) {
    if (busy || locked.current) return;
    locked.current = true;
    setPending(kind);
    setError("");
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      onError(cause);
    } finally {
      locked.current = false;
      setPending(null);
    }
  }
  function beginRename() {
    if (disabled) return;
    renameCanceled.current = false;
    setMenu(null);
    setDraft(item.name);
    setEditing(true);
    setError("");
  }
  function cancelRename() {
    if (!disabled) {
      renameCanceled.current = true;
      setEditing(false);
      setDraft(item.name);
      setError("");
      focusCard();
    }
  }
  function saveRename(restoreFocus = true) {
    if (renameCanceled.current || disabled || locked.current) return;
    const name = draft.trim();
    if (!name) {
      setError(t("请输入素材名称。"));
      return;
    }
    if (name === item.name) {
      setEditing(false);
      setError("");
      if (restoreFocus) focusCard();
      return;
    }
    void run("rename", async () => {
      await item.onRename(name);
      setEditing(false);
      if (restoreFocus) focusCard();
    });
  }
  function openMenu(x: number, y: number) {
    if (editing) return;
    onSelect?.({}, "context");
    setMenu(libraryMenuPosition(x, y, window.innerWidth, window.innerHeight));
  }
  function closeProperties() {
    ++propertiesRevision.current;
    setProperties(null);
    focusCard();
  }
  async function showProperties() {
    closeMenu();
    const revision = ++propertiesRevision.current;
    setProperties({ loading: true, value: null, error: "" });
    try {
      const value = item.onProperties
        ? await item.onProperties()
        : { name: item.name, duration: item.duration };
      if (revision === propertiesRevision.current)
        setProperties({ loading: false, value, error: "" });
    } catch (cause) {
      if (revision === propertiesRevision.current) {
        setProperties({
          loading: false,
          value: { name: item.name, duration: item.duration },
          error: String(cause),
        });
        onError(cause);
      }
    }
  }
  const KindIcon = item.timeline ? Film : item.kind === "image" ? ImageIcon : item.kind === "audio" ? Music : Video;
  return (
    <article
      data-material-id={item.id}
      style={color ? {"--object-color":color} as CSSProperties : undefined}
      onDoubleClick={item.onOpen ? event => {
        event.stopPropagation();
        if (!disabled && !editing && !ignoreDraggedEvent(event)) void item.onOpen!().catch(onError);
      } : undefined}
      ref={cardRef}
      className={`material-library-card${selected ? " is-selected" : ""}${editing ? " is-editing" : ""}`}
      aria-label={t("素材 {name}", { name: item.name })}
      aria-selected={selected}
      role="option"
      tabIndex={0}
      draggable={!onPointerDragStart && !disabled && !editing}
      onPointerDown={(event) => {
        pointerFocusPending.current = true;
        suppressClick.current = false;
        const generation = ++pointerGeneration.current;
        if (
          event.button !== 0 ||
          disabled ||
          locked.current ||
          editing ||
          !onPointerDragStart
        )
          return;
        const target = event.target as Element;
        if (
          target.closest(
            "input,button,select,textarea,[role='menu'],[role='dialog'],[contenteditable]",
          )
        )
          return;
        onPointerDragStart(item.id, event, () => {
          if (generation !== pointerGeneration.current) return;
          suppressClick.current = true;
          setMenu(null);
        });
      }}
      onClickCapture={ignoreDraggedEvent}
      onDoubleClickCapture={ignoreDraggedEvent}
      onClick={(event) => {
        pointerFocusPending.current = false;
        if (!ignoreDraggedEvent(event)) onSelect?.(event, "click");
      }}
      onFocus={() => {
        if (!pointerFocusPending.current) onSelect?.({}, "focus");
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu(event.clientX, event.clientY);
      }}
      onDragStart={(event) => {
        if (onPointerDragStart || disabled || editing) {
          event.preventDefault();
          return;
        }
        onSelect?.({}, "drag");
        setMenu(null);
        event.dataTransfer.effectAllowed = "copy";
        event.dataTransfer.setData(libraryItemMime, item.id);
        event.dataTransfer.setData("text/plain", item.name);
      }}
      onKeyDown={(event) => {
        pointerFocusPending.current = false;
        if (editing) return;
        if (event.key === "F2") {
          event.preventDefault();
          event.stopPropagation();
          beginRename();
        }
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          void run("append", item.onOpen || item.onAppend);
        }
        if (
          event.key === "ContextMenu" ||
          (event.shiftKey && event.key === "F10")
        ) {
          event.preventDefault();
          event.stopPropagation();
          const bounds = event.currentTarget.getBoundingClientRect();
          openMenu(bounds.left + 12, bounds.top + 16);
        }
      }}
    >
      <div className="material-library-thumbnail">
        {item.thumbnail ? (
          <img src={item.thumbnail} alt="" loading="lazy" draggable={false} />
        ) : (
          <KindIcon size={24} aria-hidden="true" />
        )}
        <KindIcon className="material-kind-mark" size={17} aria-hidden="true" />
        {item.duration != null && <span className="material-library-duration">{timecode(item.duration)}</span>}
        {!!item.usedCount && item.usedCount > 0 && <span className="material-library-use-count"
          title={t("时间轴使用 {count} 次", {count:item.usedCount})}>{item.usedCount}</span>}
        {pending && (
          <span className="material-library-pending">
            <LoaderCircle size={15} className="material-library-spinner" />
          </span>
        )}
      </div>
      {editing ? (
        <div
          className="material-library-rename"
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <input
            autoFocus
            aria-label={t("素材名称：{name}", { name: item.name })}
            value={draft}
            disabled={disabled}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => saveRename(false)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent?.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                saveRename();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                cancelRename();
              }
            }}
          />
        </div>
      ) : (
        <div
          className="material-library-name"
          title={item.name}
          onDoubleClick={item.onOpen ? undefined : (event) => {
            event.stopPropagation();
            if (ignoreDraggedEvent(event)) return;
            beginRename();
          }}
        >
          {item.name}
        </div>
      )}
      {error && (
        <p className="material-library-error error-details" role="alert">
          {error}
        </p>
      )}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={t("{name} 操作", { name: item.name })}
            className="material-library-menu"
            style={menu}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Escape" || event.key === "Tab") {
                event.preventDefault();
                closeMenu();
              }
              if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                const buttons = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>(
                    "button:not(:disabled)",
                  ),
                );
                const at = buttons.indexOf(
                  document.activeElement as HTMLButtonElement,
                );
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? buttons.length - 1
                      : (at +
                          (event.key === "ArrowDown" ? 1 : -1) +
                          buttons.length) %
                        buttons.length;
                buttons[next]?.focus();
              }
              if (event.key === "F2") {
                event.preventDefault();
                beginRename();
              }
            }}
          >
            {onColor && <ObjectColor value={color} onChange={value=>{closeMenu();onColor(value);}} />}
            <button
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                closeMenu();
                void run("append", item.onAppend);
              }}
            >
              <Plus size={14} />
              <span>{t("加入时间轴")}</span>
            </button>
            {item.onReplace && <button type="button" role="menuitem" disabled={disabled} onClick={()=>{closeMenu();void run("append",item.onReplace!);}}><span>{t("替换选中媒体")}</span></button>}
            {item.onOverlay && <button type="button" role="menuitem" disabled={disabled} onClick={() => {
              closeMenu();
              void run("append", item.onOverlay!);
            }}><Plus size={14}/><span>{t("叠加到画面")}</span></button>}
            <button
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={beginRename}
            >
              <Pencil size={14} />
              <span>{t("重命名")}</span>
              <kbd>F2</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                closeMenu();
                void run("delete", onDeleteSelected || item.onDelete);
              }}
            >
              <Trash2 size={14} />
              <span>
                {selectionCount > 1 ? t("删除所选 ({count})", { count: selectionCount }) : t("删除")}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => void showProperties()}
            >
              <Info size={14} />
              <span>{t("媒体属性")}</span>
            </button>
            {item.onOpen && <button type="button" role="menuitem" disabled={disabled} onClick={() => { closeMenu(); void item.onOpen!().catch(onError); }}>
              <Pencil size={14} /><span>{t("编辑时间轨道")}</span>
            </button>}
            {item.onExport && <button type="button" role="menuitem" disabled={disabled} onClick={() => { closeMenu(); item.onExport!(exportIds?.length ? exportIds : [item.id]); }}>
              <FileVideo size={14} /><span>{exportIds && exportIds.length > 1 ? t("导出所选时间轨道 ({count})", {count:exportIds.length}) : t("导出此时间轨道")}</span>
            </button>}
            {item.onReveal && (
              <button type="button" role="menuitem" onClick={() => { closeMenu(); void item.onReveal!().catch(onError); }}>
                <FolderOpen size={14} />
                <span>{t("在资源管理器中显示")}</span>
              </button>
            )}
            {onMove && (folders.length > 0 || item.folderId) && (
              <>
                <hr />
                {item.folderId && (
                  <button type="button" role="menuitem" disabled={disabled} onClick={() => { closeMenu(); void onMove(null).catch(onError); }}>
                    <FolderInput size={14} />
                    <span>{t("移出文件夹")}</span>
                  </button>
                )}
                {folders.filter(folder => folder.id !== item.folderId).map(folder => (
                  <button key={folder.id} type="button" role="menuitem" disabled={disabled} onClick={() => { closeMenu(); void onMove(folder.id).catch(onError); }}>
                    <FolderInput size={14} />
                    <span>{t("移到「{name}」", { name: folder.name })}</span>
                  </button>
                ))}
              </>
            )}
          </div>,
          document.body,
        )}
      {properties &&
        createPortal(
          <MediaPropertiesDialog
            name={item.name}
            properties={properties.value}
            loading={properties.loading}
            error={properties.error}
            onClose={closeProperties}
          />,
          document.body,
        )}
    </article>
  );
}

export default function MaterialLibrary({
  items,
  busy,
  onError,
  onPointerDragStart,
  onDeleteItems,
  width,
  onWidthChange,
  maxWidth,
  actions,
  menuActions, onSelectionChange,
  folders = [],
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveItems, colors, onColor,
  revealRequest,
}: MaterialLibraryProps) {
  const [folderId, setFolderId] = useState<string | null>(null);
  const [folderEdit, setFolderEdit] = useState<{ id: string | null; name: string } | null>(null);
  const [folderMenu, setFolderMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!folderMenu) return;
    const close = () => setFolderMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("blur", close); };
  }, [folderMenu]);
  const openFolder = folderId && folders.some(folder => folder.id === folderId) ? folders.find(folder => folder.id === folderId)! : null;
  const commitFolderEdit = async () => {
    const edit = folderEdit;
    setFolderEdit(null);
    const name = edit?.name.trim();
    if (!edit || !name) return;
    try {
      if (edit.id) await onRenameFolder?.(edit.id, name);
      else await onCreateFolder?.(name);
    } catch (error) { onError(error); }
  };
  const [preferences, setPreferences] = useState(readLibraryPreferences),
    [selection, setSelection] = useState<LibrarySelection>({
      ids: [],
      anchor: null,
    }),
    [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false),
    resizeRef = useRef<{ startX: number; width: number } | null>(null);
  function update(next: LibraryPreferences) {
    const normalized = normalizeLibraryPreferences(next);
    setPreferences(normalized);
    try {
      localStorage.setItem(libraryPreferencesKey, JSON.stringify(normalized));
    } catch {
      /* Preferences are optional in restricted browser storage. */
    }
  }
  const sorted = useMemo(() => sortLibraryItems(items, preferences), [items, preferences]);
  const directory = useMemo(() => {
    const groups = new Map<string | null, LibraryItem[]>();
    for (const item of sorted) {
      const id = item.folderId ?? null;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(item);
    }
    return groups;
  }, [sorted]);
  const visibleItems = directory.get(openFolder?.id ?? null) ?? [];
  const orderedIds = visibleItems.map((item) => item.id),
    selectedIds = selection.ids.filter((id) => orderedIds.includes(id));
  const selectedTimelines = visibleItems.filter(item => item.onExport && selectedIds.includes(item.id)).map(item => item.id);
  useEffect(() => { onSelectionChange?.(selectedIds); }, [selectedIds.join("|"), onSelectionChange]);
  useEffect(() => {
    if (!revealRequest) return;
    const item = items.find(item => item.id === revealRequest.id);
    if (!item) return;
    setFolderId(item.folderId ?? null);
    setSelection({ ids: [item.id], anchor: item.id });
  }, [revealRequest]);
  useEffect(() => {
    if (!revealRequest || !selectedIds.includes(revealRequest.id)) return;
    const frame = requestAnimationFrame(() => {
      const card = Array.from(document.querySelectorAll<HTMLElement>("[data-material-id]"))
        .find(element => element.dataset.materialId === revealRequest.id);
      card?.scrollIntoView({ block: "nearest" }); card?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [revealRequest, folderId, selectedIds.join("|")]);
  function select(
    id: string,
    modifiers: SelectionModifiers = {},
    reason: SelectionReason = "click",
  ) {
    if (deletingRef.current) return;
    setSelection((current) =>
      selectLibraryItems(current, id, orderedIds, modifiers, reason),
    );
  }
  async function deleteSelected(fallbackId?: string) {
    if (busy || deletingRef.current) return;
    const ids =
      fallbackId && !selectedIds.includes(fallbackId)
        ? [fallbackId]
        : selectedIds;
    if (!ids.length) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      if (onDeleteItems) await onDeleteItems(ids);
      else if (ids.length === 1)
        await items.find((item) => item.id === ids[0])?.onDelete();
      else throw Error(t("当前界面尚未连接批量删除，请逐个删除素材。"));
    } catch (cause) {
      onError(cause);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }
  return (
    <section
      className="material-sidebar"
      aria-label={t("项目素材库")}
      style={
        {
          "--material-preview-size": `${preferences.previewSize}px`,
          "--material-sidebar-width": `${width}px`,
          width: `${width}px`,
        } as CSSProperties
      }
      onKeyDown={(event) => {
        if (event.key !== "Delete") return;
        if (
          (event.target as Element).closest(
            "input,textarea,select,[contenteditable],[role='menu'],[role='dialog']",
          )
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void deleteSelected();
      }}
    >
      <header className="material-library-header">
        <strong>
          {t("素材库")} <span>{items.length}</span>
        </strong>
        {selectedIds.length > 0 && (
          <span className="material-library-selection-count">
            {t("已选 {count}", { count: selectedIds.length })}
          </span>
        )}
        {actions && <span className="material-library-actions">{actions}</span>}
      </header>
      <div className="material-library-controls">
        <select
          aria-label={t("素材排序")}
          value={preferences.sort}
          onChange={(event) =>
            update({
              ...preferences,
              sort: event.target.value as LibraryPreferences["sort"],
            })
          }
        >
          <option value="import">{t("导入顺序")}</option>
          <option value="name">{t("名称")}</option>
          <option value="duration">{t("时长")}</option>
        </select>
        <button
          type="button"
          aria-label={preferences.descending ? t("切换为升序") : t("切换为降序")}
          title={preferences.descending ? t("降序") : t("升序")}
          onClick={() =>
            update({ ...preferences, descending: !preferences.descending })
          }
        >
          {preferences.descending ? (
            <ArrowDownWideNarrow size={15} />
          ) : (
            <ArrowUpWideNarrow size={15} />
          )}
        </button>
        {onCreateFolder && (
          <button type="button" aria-label={t("新建文件夹")} title={t("新建文件夹")} disabled={!!openFolder}
            onClick={() => setFolderEdit({ id: null, name: t("新建文件夹") })}>
            <FolderPlus size={15} />
          </button>
        )}
        <div className="material-view-switch">
          <button type="button" title={t("图标视图")} aria-label={t("图标视图")} aria-pressed={preferences.view==="icons"}
            onClick={()=>update({...preferences,view:"icons"})}><LayoutGrid size={15}/></button>
          <button type="button" title={t("列表视图")} aria-label={t("列表视图")} aria-pressed={preferences.view==="list"}
            onClick={()=>update({...preferences,view:"list"})}><List size={16}/></button>
        </div>
        {menuActions}
      </div>
        {openFolder && (
          <button type="button" className="material-library-crumb" onClick={() => setFolderId(null)}
            data-library-folder="">
            <ChevronLeft size={14} />{t("素材库")} / <strong>{openFolder.name}</strong>
          </button>
        )}
      <div
        key={openFolder?.id ?? "root"}
        className="material-library-list"
        data-view={preferences.view}
        role="listbox"
        aria-multiselectable="true"
        aria-label={t("素材列表")}
      >
        {!openFolder && folderEdit?.id === null && (
          <div className="material-library-folder editing">
            <span className="material-folder-preview" aria-hidden="true" />
            <input autoFocus aria-label={t("文件夹名称")} value={folderEdit.name} maxLength={60}
              onFocus={event => event.currentTarget.select()}
              onChange={event => setFolderEdit({ id: null, name: event.target.value })}
              onBlur={() => void commitFolderEdit()}
              onKeyDown={event => { event.stopPropagation(); if (event.key === "Enter") void commitFolderEdit(); if (event.key === "Escape") setFolderEdit(null); }} />
          </div>
        )}
        {!openFolder && (preferences.sort === "name"
          ? [...folders].sort((a,b)=>a.name.localeCompare(b.name,"zh-CN",{numeric:true})*(preferences.descending?-1:1))
          : folders).map(folder => (
          <div key={folder.id} className="material-library-folder" data-library-folder={folder.id} role="option" aria-selected={false}
            style={{"--object-color":colors?.[folder.id]} as CSSProperties}
            tabIndex={0} title={folder.name}
            onFocus={() => setSelection({ids:[],anchor:null})}
            onDoubleClick={() => setFolderId(folder.id)}
            onKeyDown={event => { if (event.key === "Enter") setFolderId(folder.id); if (event.key === "F2" && !folder.system) setFolderEdit({ id: folder.id, name: folder.name }); }}
            onContextMenu={event => { event.preventDefault(); event.stopPropagation(); setFolderMenu({ id: folder.id, x: event.clientX, y: event.clientY }); }}>
            <span className="material-folder-preview" aria-hidden="true">
              {(directory.get(folder.id) ?? []).filter(item=>item.thumbnail).slice(0,2).map(item=>
                <img key={item.id} src={item.thumbnail} alt="" draggable={false} loading="lazy" />)}
            </span>
            {folderEdit?.id === folder.id ? (
              <input autoFocus aria-label={t("文件夹名称")} value={folderEdit.name} maxLength={60}
                onFocus={event => event.currentTarget.select()}
                onChange={event => setFolderEdit({ id: folder.id, name: event.target.value })}
                onBlur={() => void commitFolderEdit()}
                onKeyDown={event => { event.stopPropagation(); if (event.key === "Enter") void commitFolderEdit(); if (event.key === "Escape") setFolderEdit(null); }} />
            ) : (
              <span className="material-library-name">{folder.name}</span>
            )}
            <small>{t("{count} 项", {count:directory.get(folder.id)?.length ?? 0})}</small>
          </div>
        ))}
        {folderMenu && createPortal(
          <div className="material-library-menu" role="menu" style={libraryMenuPosition(folderMenu.x, folderMenu.y, window.innerWidth, window.innerHeight)}
            onPointerDown={event => event.stopPropagation()}>
            <button type="button" role="menuitem" onClick={() => { setFolderId(folderMenu.id); setFolderMenu(null); }}><FolderOpen size={14} /><span>{t("打开")}</span></button>
            {onColor && <ObjectColor value={colors?.[folderMenu.id]} onChange={value=>{onColor([folderMenu.id],value);setFolderMenu(null);}} />}
            {!folders.find(folder => folder.id === folderMenu.id)?.system && <>
              <button type="button" role="menuitem" onClick={() => { const folder = folders.find(item => item.id === folderMenu.id); if (folder) setFolderEdit({ id: folder.id, name: folder.name }); setFolderMenu(null); }}><Pencil size={14} /><span>{t("重命名")}</span></button>
              <button type="button" role="menuitem" onClick={() => { const id = folderMenu.id; setFolderMenu(null); void onDeleteFolder?.(id).catch(onError); }}><Trash2 size={14} /><span>{t("删除文件夹（保留素材）")}</span></button>
            </>}
          </div>,
          document.body,
        )}
        {visibleItems.length ? (
          visibleItems.map((item) => (
            <MaterialLibraryCard
              key={item.id}
              item={item}
              color={colors?.[colorKey(item.id)]}
              onColor={onColor ? value=>onColor(selectedIds.includes(item.id) ? selectedIds : [item.id],value) : undefined}
              busy={busy || deleting}
              selected={selectedIds.includes(item.id)}
              exportIds={selectedIds.includes(item.id) ? selectedTimelines : undefined}
              selectionCount={
                selectedIds.includes(item.id) ? selectedIds.length : 1
              }
              onSelect={(modifiers, reason) =>
                select(item.id, modifiers, reason)
              }
              onDeleteSelected={() => deleteSelected(item.id)}
              onError={onError}
              onPointerDragStart={onPointerDragStart}
              folders={folders}
              onMove={onMoveItems ? (target) => onMoveItems(selectedIds.includes(item.id) ? selectedIds : [item.id], target) : undefined}
            />
          ))
        ) : (
          (openFolder || !folders.length) && <div className="material-library-empty">
            <FileVideo size={28} />
            <strong>{t("还没有素材")}</strong>
            <p>{t("录制或导入视频后，素材会显示在这里。")}</p>
          </div>
        )}
      </div>
      {preferences.view==="icons" && <div className="material-size-control">
        <input className="material-library-size-slider" type="range" aria-label={t("素材预览尺寸")} title={t("素材预览尺寸")}
          min={96} max={192} step={48} value={preferences.previewSize}
          onChange={event => update({ ...preferences, previewSize: Number(event.target.value) })} />
      </div>}
      <div
        className="material-library-resizer"
        role="separator"
        aria-label={t("调整素材库宽度")}
        aria-orientation="vertical"
        aria-valuemin={220}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          resizeRef.current = {
            startX: event.clientX,
            width,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!resizeRef.current) return;
          event.preventDefault();
          onWidthChange(resizeRef.current.width + event.clientX - resizeRef.current.startX);
        }}
        onPointerUp={(event) => {
          resizeRef.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          resizeRef.current = null;
        }}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
            return;
          event.preventDefault();
          event.stopPropagation();
          const next =
            event.key === "Home"
              ? 220
              : event.key === "End"
                ? 560
                : width +
                  (event.key === "ArrowRight" ? 1 : -1) *
                    (event.shiftKey ? 40 : 10);
          onWidthChange(next);
        }}
      />
    </section>
  );
}
