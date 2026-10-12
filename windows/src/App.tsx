import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { createPortal } from "react-dom";
import { emitTo, listen } from "@tauri-apps/api/event";
import { open, save, ask } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import EffectInspector, { FocusControls } from "./EffectInspector";
import AppShell from "./layout/AppShell";
import MenuBar, { type MenuDefinition } from "./layout/MenuBar";
import StatusBar, { type StatusItem } from "./layout/StatusBar";
import { DEFAULT_LAYOUT, OPTIONAL_REGIONS, REGION_LABELS, loadLayout, saveLayout, type EditorLayout, type OptionalRegion } from "./layout/layoutConfig";
import { t, translateMessage, languagePreference, setLanguagePreference, type LanguagePreference } from "./i18n";
import useLanguage from "./i18n/useLanguage";
import { Dialog, IconButton } from "./ui/primitives";
import SettingsDialog, { SupportSheet, type SettingsTab, type ThemePreference, type UpdateState } from "./settings/SettingsDialog";
import { automaticCheckDue, checkForUpdates, loadUpdatePreferences, saveUpdatePreferences } from "./settings/updates";
import FirstUseGuide, { onboardingCompleted } from "./onboarding/FirstUseGuide";
import { APP_EDITION, APP_VERSION, ISSUES_URL, REPOSITORY_URL } from "./appInfo";
import RegionSelector from "./RegionSelector";
import CaptureFrame from "./CaptureFrame";
import useEditorPersistence from "./useEditorPersistence";
import { storePreviewMedia, loadPreviewMedia } from "./editorSession";
import useTimelineScrub from "./useTimelineScrub";
import useCaptureConfiguration from "./useCaptureConfiguration";
import LiveMonitor, { captureTargetLabel } from "./LiveMonitor";
import useWorkspace, { type WorkspaceProject } from "./useWorkspace";
import RecorderPanel from "./RecorderPanel";
import ProjectChooser from "./ProjectChooser";
import { makeCameraMotion, makeMusicClip, makeRedaction, makeScreenMotion, makeSticker } from "./effectFactory";
import { addLibraryVideo, addMediaAssets, createFolder, deleteFolder, dropZoneAt, folderOf, moveToFolder, removeMediaAsset, renameFolder, renameMediaAsset, type DropZone } from "./mediaLibrary";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import ProjectHub, { type ProjectSummary } from "./ProjectHub";
import { PlaybackStats } from "./PlaybackStats";
import ViewerChrome, { clampMonitorRect, defaultMonitorRect, type MonitorRect } from "./ViewerChrome";
import MonitorWindow from "./MonitorWindow";
import MonitorApp from "./MonitorApp";
import MusicPlayer from "./MusicPlayer";
import SubtitleLayer from "./SubtitleLayer";
import RulerMarkers, { MARKER_COLORS } from "./RulerMarkers";
import SubtitleInspector from "./SubtitleInspector";
import { loadSubtitleFonts, makeSubtitle, parseSrt, subtitleIntervals, toSrt, drawSubtitles, type Subtitle } from "./subtitles";
import MaterialLibrary, { type LibraryItem, type MediaProperties } from "./MaterialLibrary";
import { resolveLibraryDeletionIds } from "./libraryIdentity";
import useClipReorder from "./useClipReorder";
import useTimelineZoom from "./useTimelineZoom";
import useTimelineMarquee from "./useTimelineMarquee";
import { MarkerListPanel, TrackVisibilityPanel, ZoomPhaseBar, TimelineHoverGuide } from "./TimelineAssist";
import { recordingMarkerRows, type HiddenTimelineTracks } from "./timelineAssistModel";
import { useTimelineHoverPreview } from "./useTimelineHoverPreview";
import { createMediaPreviewRecovery, isCurrentPreviewRequest, type MediaPreviewRequest } from "./mediaPreviewRequest";
import useLibraryDrop from "./useLibraryDrop";
import ClipContextMenu from "./ClipContextMenu";
import { selectTimelineClips, applyClipPlacementMode } from "./timelineSelection";
import { effectSelectionOrder, selectTimelineEffects, moveSelectedEffects, deleteSelectedEffects, type EffectSelection } from "./effectSelection";
import { copyEffects, pasteEffects, pasteEffectAttributes, clipboardInsertionTime, type EffectClipboard, type ClipboardPointer } from "./effectClipboard";
import { pixelsPerSecond, timelineExtent, rulerTicks, filmSamples, visibleFilm } from "./timelineGeometry";
import { useStableCallback } from "./useStableCallback";

// The editor re-renders on every presented video frame; these large panels only
// depend on the project and selection, so they are memoized here (the component
// modules stay plain functions for the test harness).
const MemoEffectInspector = memo(EffectInspector);
const MemoCanvasInspector = memo(CanvasInspector);
const MemoEffectTrackRows = memo(EffectTrackRows);
import { transformLatest } from "./projectTransactions";
import { cloneProject } from "./projectClone";
import { projectSources, resolveSource, sourceProject, appendSources, moveAppendedSegments, removeSource, removeTimelineSegment, trimTimelineSegment, segmentLayout, reorderTimelineSegments } from "./projectSources";
import { createSceneEvaluator, canvasLayout } from "./scene";
import { applyProjectFormat, exportDimensions as formatExportDimensions, projectFormat, setProjectFormat, EXPORT_SCALES } from "./projectFormat";
import { cursorTiltDegrees, TILT_PROFILE } from "./cursorStyles";
import CanvasInspector from "./CanvasInspector";
import { resolveCanvasRatio } from "./canvasRatio";
import { segmentDensity } from "./timelineGeometry";
import { animateTrackOrder, trackPositions } from "./TimelineEffectTracks";
import { DEFAULT_TRACK_ORDER, disabledTracks, loadTrackOrder, moveTrack, saveTrackOrder, withoutDisabledTracks } from "./trackLayout";
import { libraryInsertion } from "./useLibraryDrop";
import { fileDropKind } from "./mediaLibrary";
import {
  buildEffectTracks,
  TIMELINE_LAYOUT,
  EffectTrackLabels,
  EffectTrackRows,
  type EffectKind,
  type TrackEffect,
} from "./TimelineEffectTracks";
import {
  CanvasLayers,
  SourceEffects,
  FocusOverlay,
  screenTransform,
} from "./SceneLayers";
import {
  AudioLines,
  Film,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  CircleHelp,
  Clapperboard,
  Clock3,
  Copy,
  Crop,
  Expand,
  FileVideo,
  Folder,
  FolderOpen,
  Image,
  Layers,
  LayoutGrid,
  ListVideo,
  LoaderCircle,
  Magnet,
  Mic,
  Minus,
  Monitor,
  MousePointer2,
  Move,
  PanelTop,
  Pause,
  Play,
  Plus,
  Redo2,
  Save,
  Scan,
  Scissors,
  Settings,
  Share,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  Square,
  StickyNote,
  Sun,
  Moon,
  Trash2,
  Undo2,
  Upload,
  Video,
  Type,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  type LucideIcon,
} from "lucide-react";
import {
  isNative,
  locate,
  newProject,
  timecode,
  totalDuration,
  defaults as modelDefaults,
  uid,
  type CaptureSource,
  type Capabilities,
  type Device,
  type MediaAsset,
  type Project,
  type Zoom,
} from "./model";
type Panel =
  | "canvas"
  | "intro"
  | "motion"
  | "cursor"
  | "camera"
  | "sound"
  | "screen3d"
  | "sticker"
  | "redaction"
  | "subtitle";
type Modal = "recorder" | "export" | "settings" | "memo" | null;
const backgrounds = [
  "#e8edea",
  "#f8f8f6",
  "#1f2428",
  "#a6c4e5",
  "#bdd2bd",
  "#e9d5ba",
  "#d8c9e5",
  "#e6b9b9",
  "#344e63",
  "#e7ebf0",
  "#eec76d",
  "#c0c9db",
];
const tools: { id: Panel; name: string; icon: LucideIcon }[] = [
  { id: "canvas", name: "画面", icon: Image },
  { id: "intro", name: "开场", icon: Clapperboard },
  { id: "motion", name: "运镜", icon: Scan },
  { id: "cursor", name: "光标", icon: MousePointer2 },
  { id: "camera", name: "摄像头", icon: Video },
  { id: "sound", name: "声音", icon: Volume2 },
  { id: "subtitle", name: "字幕", icon: Type },
];
function Range({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  unit = "",
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="range-control">
      <span>
        {label}
        <output>
          {Number(value.toFixed(2))}
          {unit}
        </output>
      </span>
      <input
        aria-label={label}
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(+e.target.value)}
      />
    </label>
  );
}
function Unsupported({ children }: { children: ReactNode }) {
  return (
    <div className="unavailable">
      <CircleHelp size={18} />
      <p>{children}</p>
    </div>
  );
}
export default function App() {
  const view = new URLSearchParams(location.search).get("view");
  if (view === "capture-frame") return <CaptureFrame />;
  if (view === "region") return <RegionSelector />;
  if (view === "monitor") return <MonitorApp />;
  return <EditorApp />;
}

function EditorApp() {
  useLanguage();
  const native = isNative(),
    standalone = new URLSearchParams(location.search).get("view");
  const [project, setProject] = useState<Project | null>(null),
    [projectPath, setProjectPath] = useState(""),
    [dirty, setDirty] = useState(false);
  const [projectDirectory, setProjectDirectory] = useState("");
  const [previewMode, setPreviewMode] = useState<"timeline" | "live">("timeline");
  const [pageVisible, setPageVisible] = useState(!document.hidden);
  const [projectChooser, setProjectChooser] = useState(false);
  // The project manager opens first; the editor shows once a project is chosen.
  const [hubOpen, setHubOpen] = useState(!standalone);
  const [hubProjects, setHubProjects] = useState<ProjectSummary[]>([]);
  const [hubLoading, setHubLoading] = useState(false);
  const [recorderExpanded, setRecorderExpanded] = useState(false);
  const [recorderError, setRecorderError] = useState("");
  const projectChoiceIntent = useRef<"open" | "record" | "save">("open");
  const [timelineHeight, setTimelineHeight] = useState(() => Number(localStorage.getItem("dogsc-timeline-height")) || 0);
  const timelineDrag = useRef<{ y: number; height: number } | null>(null);
  const restoredTime = useRef<number | null>(null);
  const [history, setHistory] = useState<Project[]>([]),
    [future, setFuture] = useState<Project[]>([]);
  const [panel, setPanel] = useState<Panel>("canvas"),
    [canvasTab, setCanvasTab] = useState("layout"),
    [modal, setModal] = useState<Modal>(
      standalone === "recorder"
        ? "recorder"
        : standalone === "memo"
          ? "memo"
          : null,
    ),
    [theme, setTheme] = useState(
      localStorage.getItem("dogsc-theme") || "light",
    );
  const [videoRunning, setVideoRunning] = useState(false);
  const [url, setUrl] = useState(""),
    [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [selected, setPrimarySelected] = useState(""),
    [selectedZoom, setSelectedZoom] = useState("");
  const [selectedClips, setSelectedClips] = useState<string[]>([]);
  const [selectedEffects, setSelectedEffects] = useState<EffectSelection[]>([]);
  const effectAnchor = useRef<EffectSelection | null>(null);
  const effectDragClick = useRef(false);
  const [effectGesture, setEffectGesture] = useState<{items: EffectSelection[]; edge: "move" | "start" | "end"} | null>(null);
  const [selectionDomain, setSelectionDomain] = useState<"clips" | "effects" | "mixed">("clips");
  const selectionAnchor = useRef("");
  const [clipMenu, setClipMenu] = useState<{x: number; y: number; ids: string[]} | null>(null);
  const closeClipMenu = useCallback(() => setClipMenu(null), []);
  const selectedClipIds = (project?.segments || []).filter(segment => selectedClips.includes(segment.id)).map(segment => segment.id);
  function setSelected(id: string) { setSelectionDomain("clips"); setSelectedEffects([]); setPrimarySelected(id); setSelectedClips(id ? [id] : []); selectionAnchor.current = id; }
  function selectClip(id: string, toggle = false, range = false) {
    setSelectionDomain("clips"); setSelectedEffects([]);
    const result = selectTimelineClips(project?.segments.map(segment => segment.id) || [], selectedClipIds, selectionAnchor.current, id, toggle, range);
    setSelectedClips(result.ids); selectionAnchor.current = result.anchor;
    setPrimarySelected(result.ids.includes(id) ? id : result.ids.at(-1) || "");
  }
  const [mediaPreviews, setMediaPreviews] = useState<Record<string, { thumbnails: string[]; waveform: number[] }>>({});
  const previewRequested = useRef(new Set<string>());
  const mediaUrls = useRef(new Map<string, string>());
  const [showStats, setShowStats] = useState(false);
  const activeMediaUrl = useRef("");
  const mediaRequest = useRef(0);
  const pendingMedia = useRef<{ source: number; rate: number; play: boolean } | null>(null);
  const activeMediaRequest = useRef<MediaPreviewRequest<Project> | null>(null);
  const recoveringPreview = useRef<{request: MediaPreviewRequest<Project>; promise: Promise<boolean>} | null>(null);
  const recoverMediaPreview = useRef(createMediaPreviewRecovery(async path =>
    convertFileSrc(await invoke<string>("prepare_video_preview", {path}))));
  const appendQueue = useRef<Promise<void>>(Promise.resolve());
  const editorGeneration = useRef(0);
  const dragCommit = useRef<Promise<void> | null>(null);
  const receivedRecordings = useRef(new Set<string>());
  const appendRef = useRef<(take: Project) => Promise<void>>(async () => {});
  const libraryOpen = true;
  const [libraryWidth, setLibraryWidth] = useState(240);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [takePreviews, setTakePreviews] = useState<Record<string, { project: Project; thumbnail?: string }>>({});
  const [materialConfirmation, setMaterialConfirmation] = useState<{ text: string; resolve: (confirmed: boolean) => void } | null>(null);
  const [timelineViewport, setTimelineViewport] = useState(800);
  // Horizontal scroll position, sampled once per frame, so thumbnail strips only render the visible cells.
  const [timelineScrollLeft, setTimelineScrollLeft] = useState(0);
  const scrollSample = useRef(0);
  const sampleTimelineScroll = () => {
    if (scrollSample.current) return;
    scrollSample.current = requestAnimationFrame(() => {
      scrollSample.current = 0;
      const element = timelineRef.current;
      if (element) setTimelineScrollLeft(element.scrollLeft);
    });
  };
  const [trimFeedback, setTrimFeedback] = useState<{ id: string; edge: string; start: number; end: number } | null>(null);
  const [appendBusy, setAppendBusy] = useState(false);
  const [trackMode, setTrackMode] = useState<"frames" | "wave">("frames"),
    [timelineScale, setTimelineScale] = useState(1),
    [snap, setSnap] = useState(true);
  const [toast, setToast] = useState(""),
    [busy, setBusy] = useState(""),
    [capabilities, setCapabilities] = useState<Capabilities>({}),
    [memo, setMemo] = useState(localStorage.getItem("dogsc-memo") || "");
  const [recordPaused, setRecordPaused] = useState(false);
  const [selectedEffectId, setSelectedEffectId] = useState("");
  const [collapsedTracks, setCollapsedTracks] = useState<
    Partial<Record<EffectKind, boolean>>
  >(() => Object.fromEntries(DEFAULT_TRACK_ORDER.map(kind => [kind, true])));
  const trackCounts = useRef<Partial<Record<EffectKind, number>>>({});
  useEffect(() => {
    const opened: EffectKind[] = [];
    for (const kind of DEFAULT_TRACK_ORDER) {
      const count = ((project?.[kind] as unknown[] | undefined) || []).length;
      const before = trackCounts.current[kind];
      if (before !== undefined && count > before) opened.push(kind);
      trackCounts.current[kind] = count;
    }
    if (opened.length) setCollapsedTracks(value => ({ ...value, ...Object.fromEntries(opened.map(kind => [kind, false])) }));
  }, [project]);
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const [timelinePanel, setTimelinePanel] = useState<"markers" | "tracks" | null>(null);
  const [hiddenTracks, setHiddenTracks] = useState<HiddenTimelineTracks>(() => {
    try { return JSON.parse(localStorage.getItem("dogsc-hidden-tracks") || "{}") || {}; } catch { return {}; }
  });
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(() => localStorage.getItem("dogsc-hover-preview") === "true");
  useEffect(() => { localStorage.setItem("dogsc-hidden-tracks", JSON.stringify(hiddenTracks)); }, [hiddenTracks]);
  useEffect(() => { localStorage.setItem("dogsc-hover-preview", String(hoverPreviewEnabled)); }, [hoverPreviewEnabled]);
  const trackLabelsRef = useRef<HTMLDivElement>(null);
  function synchronizeTrackScroll(source: HTMLDivElement) {
    const labels = trackLabelsRef.current;
    const timeline = timelineRef.current;
    if (!labels || !timeline) return;
    // Both panes share the same vertical coordinate. Clamp to their common
    // range so focus scrolling, folding, and scrollbar geometry cannot create
    // a feedback loop or leave one pane at a different clamped position.
    const top = Math.max(
      0,
      Math.min(
        source.scrollTop,
        labels.scrollHeight - labels.clientHeight,
        timeline.scrollHeight - timeline.clientHeight,
      ),
    );
    if (Math.abs(labels.scrollTop - top) > 0.5) labels.scrollTop = top;
    if (Math.abs(timeline.scrollTop - top) > 0.5) timeline.scrollTop = top;
  }
  const [memoFont, setMemoFont] = useState(18),
    [memoOpacity, setMemoOpacity] = useState(0.94),
    [prefsLoaded, setPrefsLoaded] = useState(!native);
  const [presetOpen, setPresetOpen] = useState(false),
    [recoveries, setRecoveries] = useState<
      { directory: string; outputPath: string; partCount: number; modifiedAt?: number; sizeBytes?: number; recovered?: boolean }[]
    >([]);
  const effectClipboard = useRef<EffectClipboard | null>(null),
    clipboardPointer = useRef<ClipboardPointer | null>(null),
    closeAllowed = useRef(false);
  useEffect(() => {
    const move = (event: PointerEvent) => { clipboardPointer.current = {x: event.clientX, y: event.clientY}; };
    const leave = (event: PointerEvent) => { if (!event.relatedTarget) clipboardPointer.current = null; };
    const clear = () => { clipboardPointer.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerout", leave);
    window.addEventListener("blur", clear);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerout", leave); window.removeEventListener("blur", clear); };
  }, []);
  const dirtyRef = useRef(dirty);
  const [pendingRecordings, setPendingRecordings] = useState<Project[]>([]);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const previewStageRef = useRef<HTMLDivElement>(null);
  // Floating monitor (Ctrl+U) and fullscreen viewer (Ctrl+F).
  const [monitorRect, setMonitorRect] = useState<MonitorRect | null>(null);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const mirrorVideoRef = useRef<HTMLVideoElement>(null);
  // The monitor's muted copy follows the viewer's video: same frame, same play state.
  useEffect(() => {
    if (!monitorRect) return;
    let frame = 0;
    const follow = () => {
      const main = videoRef.current, copy = mirrorVideoRef.current;
      if (main && copy && copy.readyState > 0) {
        if (main.paused) {
          if (!copy.paused) copy.pause();
          if (Math.abs(copy.currentTime - main.currentTime) > 0.01) copy.currentTime = main.currentTime;
        } else {
          if (Math.abs(copy.currentTime - main.currentTime) > 0.15) copy.currentTime = main.currentTime;
          if (copy.playbackRate !== main.playbackRate) copy.playbackRate = main.playbackRate;
          if (copy.paused) void copy.play().catch(() => {});
        }
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [monitorRect !== null]);
  const [viewerFullscreen, setViewerFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setViewerFullscreen(!!document.fullscreenElement && document.fullscreenElement === previewStageRef.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    if (!monitorRect) return;
    const keep = () => setMonitorRect(rect => rect && clampMonitorRect(rect, { width: window.innerWidth, height: window.innerHeight }));
    window.addEventListener("resize", keep);
    return () => window.removeEventListener("resize", keep);
  }, [monitorRect !== null]);
  function toggleViewerFullscreen() {
    const stage = previewStageRef.current;
    if (!stage) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void stage.requestFullscreen().catch(error => report(error));
  }
  function toggleMonitor() {
    if (native && !standalone) {
      // Desktop: an independent window that can live on any screen.
      const width = 640, height = Math.round(640 / previewRatio.current);
      void invoke<boolean>("toggle_monitor_window", { width, height }).then(open => {
        setMonitorOpen(open);
        if (open) setToast(t("监视器已打开：可拖到任意屏幕，双击全屏，Ctrl+U 关闭"));
      }).catch(report);
      return;
    }
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    setMonitorRect(rect => rect ? null : defaultMonitorRect({ width: window.innerWidth, height: window.innerHeight }, previewRatio.current));
  }
  const previewRatio = useRef(16 / 9);
  // The independent monitor window mirrors the project and the playback clock.
  const togglePlayRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!native || standalone) return;
    const subscriptions = [
      listen("monitor-ready", () => {
        setMonitorOpen(true);
        void emitTo("monitor", "monitor-project", projectRef.current);
        void emitTo("monitor", "monitor-clock", { time: timeRef.current, playing: playingRef.current, url: activeMediaUrl.current || undefined });
      }),
      listen("monitor-toggle-play", () => togglePlayRef.current()),
      listen("monitor-closed", () => setMonitorOpen(false)),
    ];
    return () => subscriptions.forEach(p => void p.then(stop => stop()));
  }, [native, standalone]);
  const [previewSize, setPreviewSize] = useState({ width: 800, height: 450 });
  useEffect(() => {
    if (!previewStageRef.current) return;
    const observer = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setPreviewSize({ width: r.width, height: r.height });
    });
    observer.observe(previewStageRef.current);
    return () => observer.disconnect();
  }, []);
  const [volume, setVolume] = useState(1),
    [muted, setMuted] = useState(false),
    [recording, setRecording] = useState(false),
    [recordStart, setRecordStart] = useState(0),
    [recordTime, setRecordTime] = useState(0);
  const [exportScale, setExportScale] = useState(1),
    [audioOnly, setAudioOnly] = useState(false),
    [exportPath, setExportPath] = useState(""),
    [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0),
    [exportMessage, setExportMessage] = useState(""),
    [exportDone, setExportDone] = useState(false);
  const [compositePreview, setCompositePreview] = useState(""),
    [compositeLoading, setCompositeLoading] = useState(false),
    [compositeError, setCompositeError] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null),
    [previewFrame, setPreviewFrame] = useState(""),
    fileRef = useRef<HTMLInputElement>(null),
    projectFileRef = useRef<HTMLInputElement>(null),
    timelineRef = useRef<HTMLDivElement>(null),
    projectRef = useRef(project),
    timeRef = useRef(time),
    playingRef = useRef(false),
    segmentIndex = useRef(0);
  const duration = totalDuration(project),
    currentSegment = project?.segments.find((s) => s.id === selected),
    zoom = project?.zooms.find((z) => z.id === selectedZoom);
  const report = (e: unknown) => {
    const message = translateMessage(typeof e === "string" ? e : e instanceof Error ? e.message : String(e));
    if (standalone === "recorder") setRecorderError(message);
    else setToast(message);
  };
  const capture = useCaptureConfiguration(native, !standalone || standalone === "recorder", report, !standalone);
  // Recording follows the project frame rate; the recorder can still override it
  // until the project format changes or another project opens.
  const projectFps = project ? projectFormat(project).fps : 0;
  useEffect(() => {
    if (standalone || !projectFps || !capture.ready || capture.config.fps === projectFps) return;
    void capture.update({ ...capture.config, fps: projectFps }).catch(report);
  }, [projectFps, project?.id, capture.ready]);
  const workspace = useWorkspace(native, report);
  const workspaceFormat = useRef(workspace.state.current?.format);
  workspaceFormat.current = workspace.state.current?.format;
  async function refreshHub() {
    if (!native) return;
    setHubLoading(true);
    try { setHubProjects(await invoke<ProjectSummary[]>("list_workspace_projects")); }
    catch (error) { report(error); }
    finally { setHubLoading(false); }
  }
  useEffect(() => { if (hubOpen) void refreshHub(); }, [hubOpen, workspace.state]);
  useEffect(() => { setProjectDirectory(workspace.state.current?.directory || ""); }, [workspace.state.current?.directory]);
  const pps = pixelsPerSecond(timelineScale);
  const zoomTimeline = useTimelineZoom(timelineRef, timelineScale, setTimelineScale, timeRef, () => !!dragCommit.current);
  const marqueeBaseline = useRef({clips: [] as string[], effects: [] as EffectSelection[]});
  const marquee = useTimelineMarquee(timelineRef, (selection, add) => {
    const clips = [...new Set([...(add ? marqueeBaseline.current.clips : []), ...selection.clips])];
    const effects = [...(add ? marqueeBaseline.current.effects : []), ...selection.effects].filter((value,index,all)=>all.findIndex(other=>other.kind===value.kind&&other.id===value.id)===index);
    setSelectedClips(clips); setPrimarySelected(clips[0] || ""); setSelectedEffects(effects);
    setSelectionDomain(clips.length && effects.length ? "mixed" : effects.length ? "effects" : "clips");
    setSelectedZoom(effects.find(effect=>effect.kind==="zooms")?.id || "");
    setSelectedEffectId(effects.find(effect=>effect.kind!=="zooms")?.id || "");
  }, () => { pause(); marqueeBaseline.current = {clips:selectedClipIds,effects:selectedEffects}; return beginDragTransaction(); });
  const extent = timelineExtent(duration, timelineViewport, pps);
  const showLive = duration <= 0 || previewMode === "live";
  const hoverPreview = useTimelineHoverPreview({
    enabled: hoverPreviewEnabled, playing, blocked: showLive || !!modal || !!busy || !!dragCommit.current,
    generation: project, duration, pixelsPerSecond: pps, viewportRef: timelineRef,
    onPreview: previewHoverFrame,
    onEnd: restore => {
      if (activeMediaRequest.current?.signal) {
        activeMediaRequest.current = null; pendingMedia.current = null; mediaRequest.current++;
      }
      if (restore && !playingRef.current && projectRef.current) syncVideo(timeRef.current, false);
    },
    onError: error => { hoverPreview.cancel(); if (!(error instanceof DOMException && error.name === "AbortError")) report(error); },
  });
  const previewTime = hoverPreview.hoverTime ?? time;
  const scrub = useTimelineScrub(timelineRef, extent, pause, target => { if (duration > 0) seek(target); });
  const clipReorder = useClipReorder(project?.segments || [], pps, timelineRef, pause, reorderSegment, beginDragTransaction,
    {selectedIds: selectedClipIds, commitGroup: reorderSegments, selectSingle: setSelected, duplicateGroup: duplicateSegments});
  useEffect(() => {
    const element = timelineRef.current; if (!element) return;
    const observer = new ResizeObserver(() => setTimelineViewport(element.clientWidth));
    observer.observe(element); setTimelineViewport(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const resizeRecorderPanel = useCallback((expanded: boolean, recordingState?: boolean) => {
    setRecorderExpanded(expanded);
    if (native && standalone === "recorder") void invoke("resize_recorder_panel", { expanded, recording: recordingState }).catch(error => setRecorderError(String(error)));
  }, [native, standalone]);
  useEffect(() => {
    const update = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const persistence = useEditorPersistence({
    native, standalone, project, projectPath, directory: projectDirectory, time,
    restore: (session, mediaUrl) => {
      applyProject(session.project, session.projectPath || "", mediaUrl);
      setDirty(true);
      dirtyRef.current = true;
      restoredTime.current = session.time;
      setTime(session.time);
      timeRef.current = session.time;
    },
    saved: (saved, path) => {
      if (saved !== projectRef.current) {
        setProject(saved);
        projectRef.current = saved;
      }
      setProjectPath(path);
      setDirty(false);
      dirtyRef.current = false;
    },
    report,
  });
  useEffect(() => {
    const context = (event: MouseEvent) => event.preventDefault();
    const refresh = (event: KeyboardEvent) => {
      if (native && (event.key === "F5" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r"))) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    document.addEventListener("contextmenu", context);
    window.addEventListener("keydown", refresh, true);
    return () => {
      document.removeEventListener("contextmenu", context);
      window.removeEventListener("keydown", refresh, true);
    };
  }, [native]);
  async function chooseProjectDirectory() {
    if (!native) { report(t("默认视频目录请在 Windows 桌面应用中选择")); return ""; }
    try {
      const path = await open({ directory: true, multiple: false, title: t("选择默认视频目录"), defaultPath: workspace.state.defaultDirectory || undefined });
      if (!path) return "";
      await invoke("set_default_project_directory", { directory: path });
      await workspace.refresh();
      return path;
    } catch (error) { report(error); return ""; }
  }
  async function ensureProjectDirectory() {
    const current = await workspace.refresh();
    if (current.current) return current.current.directory;
    projectChoiceIntent.current = "save";
    setProjectChooser(true);
    return "";
  }
  async function browseWorkspaceDirectory() {
    if (!native) throw Error(t("请在 Windows 桌面应用中选择目录"));
    return await open({ directory: true, multiple: false, title: t("选择项目所在目录"), defaultPath: workspace.state.defaultDirectory || undefined });
  }
  async function activateWorkspace(action: () => Promise<WorkspaceProject>) {
    if (projectChoiceIntent.current !== "save" && !(await mayDiscard())) return;
    if (!native) throw Error(t("项目管理需要 Windows 桌面应用"));
    const selectedWorkspace = await action();
    setProjectDirectory(selectedWorkspace.directory);
    await workspace.refresh();
    if (projectChoiceIntent.current === "save") {
      await persistence.saveNow();
    } else {
      const mainPath = await invoke<string | null>("get_workspace_main_project", { directory: selectedWorkspace.directory });
      const takes = await invoke<{ projectPath: string }[]>("list_workspace_recordings", { directory: selectedWorkspace.directory });
      if (mainPath) applyProject(await invoke<Project>("open_project", { path: mainPath }), mainPath);
      else {
        editorGeneration.current++;
        pause(); setProject(null); projectRef.current = null; setProjectPath(""); setUrl(""); activeMediaUrl.current = "";
        setDirty(false); dirtyRef.current = false; setHistory([]); setFuture([]); setTime(0); timeRef.current = 0;
        setPreviewMode("timeline");
        await persistence.clear();
        // Older workspaces kept takes only. Preserve access and initialize their main edit.
        if (takes[0]) await appendRecording(await invoke<Project>("open_project", { path: takes[0].projectPath }));
      }
      if (projectChoiceIntent.current === "record") {
        if (!projectRef.current?.segments.length) setPreviewMode("live");
        await invoke("open_recorder_window");
      }
    }
    projectChoiceIntent.current = "open";
    setProjectChooser(false);
    setHubOpen(false);
  }
  async function openFromHub(item: ProjectSummary) {
    if (item.id === workspace.state.current?.id && projectRef.current) { setHubOpen(false); return; }
    projectChoiceIntent.current = "open";
    await activateWorkspace(() => invoke<WorkspaceProject>("open_workspace_project", { directory: item.directory }));
  }
  async function temporaryFromHub() {
    if (!native) { setHubOpen(false); setPreviewMode("live"); return; }
    projectChoiceIntent.current = "record";
    await activateWorkspace(() => invoke<WorkspaceProject>("create_temporary_project"));
  }
  function resizeTimeline(height: number) {
    const next = Math.round(Math.max(TIMELINE_LAYOUT.minimumPanelHeight, Math.min(window.innerHeight - TIMELINE_LAYOUT.reservedWorkspaceHeight, height)));
    setTimelineHeight(next);
    localStorage.setItem("dogsc-timeline-height", String(next));
  }
  useEffect(() => {
    projectRef.current = project;
  }, [project]);
  // The project plane always equals the project format (pre-format projects get
  // a format matching their old output). This is a pure function of the
  // project, so it is applied without an undo entry.
  useEffect(() => {
    if (!project || dragCommit.current) return;
    const sized = applyProjectFormat(project);
    if (sized !== project) {
      projectRef.current = sized;
      setProject(sized);
      setDirty(true);
    }
  }, [project]);
  useEffect(() => {
    timeRef.current = time;
  }, [time]);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    update();
    media.addEventListener("change", update);
    localStorage.setItem("dogsc-theme", theme);
    if (native && prefsLoaded)
      void invoke("save_preferences", { preferences: { theme } }).catch(
        () => {},
      );
    return () => media.removeEventListener("change", update);
  }, [theme, prefsLoaded]);
  useEffect(() => {
    if (!prefsLoaded || (!standalone && modal !== "memo")) return;
    const timer = setTimeout(() => {
      localStorage.setItem("dogsc-memo", memo);
      if (native)
        void invoke("save_preferences", {
          preferences: { memo, memoFont, memoOpacity },
        }).catch(report);
    }, 350);
    return () => clearTimeout(timer);
  }, [memo, memoFont, memoOpacity, prefsLoaded, modal]);
  useEffect(() => {
    if (standalone === "memo") {
      document.documentElement.style.background = "transparent";
      document.body.style.background = "transparent";
    }
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 7000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!native) return;
    invoke<Capabilities>("get_capabilities")
      .then(setCapabilities)
      .catch(report);
    invoke<{
      memo?: string;
      theme?: string;
      memoFont?: number;
      memoOpacity?: number;
    }>("load_preferences")
      .then((p) => {
        if (p.memo !== undefined) setMemo(p.memo);
        if (p.theme) setTheme(p.theme);
        if (p.memoFont) setMemoFont(p.memoFont);
        if (p.memoOpacity !== undefined) setMemoOpacity(p.memoOpacity);
        setPrefsLoaded(true);
      })
      .catch(() => setPrefsLoaded(true));
    let unlisten: (() => void) | undefined;
    listen<{
      progress: number;
      message?: string;
      done?: boolean;
      error?: string;
    }>("export-progress", (e) => {
      setExportProgress(Math.max(0, Math.min(1, e.payload.progress || 0)));
      setExportMessage(e.payload.message || t("正在处理视频…"));
      if (e.payload.error) {
        report(e.payload.error);
        setExporting(false);
      }
      if (e.payload.done && !e.payload.error) {
        setExporting(false);
        setExportDone(true);
      }
    }).then((fn) => (unlisten = fn));
    return () => unlisten?.();
  }, []);
  useEffect(() => {
    if (!recording || recordPaused) return;
    const timer = setInterval(
      () => setRecordTime((Date.now() - recordStart) / 1000),
      250,
    );
    return () => clearInterval(timer);
  }, [recording, recordStart, recordPaused]);
  useEffect(() => {
    if (!native || standalone !== "recorder" || !recording || recordPaused) return;
    let disposed = false, pending = false, reported = "";
    const timer = setInterval(() => {
      if (pending) return;
      pending = true;
      void invoke<{ error?: string } | null>("monitor_status").then(status => {
        if (!disposed && status?.error && status.error !== reported) {
          reported = status.error;
          setRecorderError(t("采集已中断，请暂停并重新选择来源。{error}", { error: translateMessage(String(status.error)) }));
        }
      }).catch(error => { if (!disposed) setRecorderError(String(error)); }).finally(() => { pending = false; });
    }, 1500);
    return () => { disposed = true; clearInterval(timer); };
  }, [native, standalone, recording, recordPaused]);
  // Rapid successive edits (slider drags) share one undo step.
  const lastEditAt = useRef(0);
  const edit = useCallback((fn: (p: Project) => void) => {
    setPreviewMode("timeline");
    const old = projectRef.current;
    if (!old) return;
    const now = performance.now();
    if (now - lastEditAt.current > 300) setHistory((h) => [...h.slice(-49), cloneProject(old)]);
    lastEditAt.current = now;
    setFuture([]);
    const next = cloneProject(old);
    fn(next);
    projectRef.current = next;
    setProject(next);
    setDirty(true);
  }, []);
  /** Continuous edits (colour pickers): update without history, one undo step on commit. */
  const liveBaseline = useRef<Project | null>(null);
  const editLive = useCallback((fn: (p: Project) => void, commit: boolean) => {
    const current = projectRef.current;
    if (!current) return;
    if (!liveBaseline.current) liveBaseline.current = current;
    const next = cloneProject(current);
    fn(next);
    projectRef.current = next;
    setProject(next);
    setDirty(true);
    if (commit) {
      const baseline = liveBaseline.current;
      liveBaseline.current = null;
      setHistory(h => [...h.slice(-49), baseline]);
      setFuture([]);
    }
  }, []);
  async function nativeEdit(action: Record<string, unknown>) {
    if (!projectRef.current) return;
    const generation = editorGeneration.current;
    try {
      await dragCommit.current;
      await transformLatest(() => projectRef.current, async p => {
        await dragCommit.current;
        if (generation !== editorGeneration.current || !p) throw Error(t("工程已切换，此次编辑已取消"));
        return invoke<Project>("edit_project", { project: p, action });
      }, updated => {
        if (generation !== editorGeneration.current) throw Error(t("工程已切换，此次编辑已取消"));
        edit(next => Object.assign(next, updated));
        if (!updated.segments.some(s => s.id === selected)) setSelected(locate(updated, timeRef.current)?.segment.id || updated.segments[0]?.id || "");
        pause();
        seek(Math.min(timeRef.current, totalDuration(updated)));
      });
    } catch (error) { report(error); }
  }
  useEffect(() => {
    if (!native) return;
    const cleanups: Promise<() => void>[] = [];
    cleanups.push(listen<{ error: string }>("capture-frame-error", event => report(event.payload.error)));
    cleanups.push(
      listen<{ project: Project; projectPath?: string; error?: string }>("recording-complete", async (e) => {
        // File finalization can finish after a new take has started. Only the
        // recording-state stream owns the current capture session's status.
        if (!standalone && !receivedRecordings.current.has(e.payload.project.id)) {
          receivedRecordings.current.add(e.payload.project.id);
          void appendRef.current(e.payload.project).catch(error => {
            setPendingRecordings(items => [...items, e.payload.project]);
            report(t("新录制已保存在项目目录，追加失败：{error}", { error: translateMessage(String(error)) }));
          });
        }
        if (e.payload.error) report(e.payload.error);
      }),
    );
    cleanups.push(
      listen<{ state: string; elapsed?: number }>("recording-state", (e) => {
        if (pausePending.current > 0 && e.payload.state !== "stopped") return;
        setRecording(e.payload.state !== "stopped");
        setRecordPaused(e.payload.state === "paused");
        if (e.payload.elapsed !== undefined) {
          setRecordTime(e.payload.elapsed);
          setRecordStart(Date.now() - e.payload.elapsed * 1000);
        }
      }),
    );
    return () => {
      for (const p of cleanups) p.then((fn) => fn());
    };
  }, []);
  // Pause/resume flip the UI at once; the backend closes or reopens the
  // fragment behind it, strictly in order. Its status events are ignored
  // until the queue drains so a late "paused" never overrides a resume.
  const pauseQueue = useRef<Promise<unknown>>(Promise.resolve());
  const pausePending = useRef(0);
  function toggleRecordPause() {
    setRecorderError("");
    const pausing = !recordPaused;
    setRecordPaused(pausing);
    if (pausing) setRecordTime((Date.now() - recordStart) / 1000);
    else setRecordStart(Date.now() - recordTime * 1000);
    pausePending.current += 1;
    pauseQueue.current = pauseQueue.current.catch(() => {})
      .then(() => invoke(pausing ? "pause_recording" : "resume_recording"))
      .catch(e => {
        setRecordPaused(!pausing);
        setRecorderError(String(e));
        report(e);
      })
      .finally(() => { pausePending.current -= 1; });
  }
  async function discardRecording() {
    setRecorderError("");
    try {
      setBusy(t("正在放弃录制…"));
      await pauseQueue.current.catch(() => {});
      await invoke("discard_recording");
      setRecording(false);
      setRecordPaused(false);
      setRecordTime(0);
      setToast(t("已放弃本次录制"));
    } catch (e) {
      setRecorderError(String(e));
      report(e);
    } finally {
      setBusy("");
    }
  }
  async function recordingMarker() {
    try {
      await invoke("add_recording_marker");
      setToast(t("已添加录制书签"));
    } catch (e) {
      report(e);
    }
  }
  async function mayDiscard() {
    if (!dirtyRef.current) return true;
    if (native && !standalone) {
      try {
        await persistence.saveNow();
        if (!dirtyRef.current) return true;
      } catch { /* Keep the unsaved guard if automatic saving failed. */ }
    }
    return native
      ? ask(t("当前项目有未保存的修改。继续将丢弃这些修改。"), {
          title: t("未保存的修改"),
          kind: "warning",
          okLabel: t("丢弃并继续"),
          cancelLabel: t("返回编辑"),
        })
      : window.confirm(t("当前项目尚未保存，是否丢弃修改并继续？"));
  }
  useEffect(() => {
    if (!native) return;
    invoke<typeof recoveries>("list_recoverable_recordings")
      .then((items) => {
        setRecoveries(items);
        const pending = items.filter(item => !item.recovered).length;
        if (pending && !standalone)
          setToast(t("发现 {count} 份中断的录制，可在设置中恢复。", { count: pending }));
      })
      .catch(() => {});
    invoke<{ state: string; elapsed: number } | null>("recording_status")
      .then((status) => {
        if (status) {
          setRecording(true);
          setRecordPaused(status.state === "paused");
          setRecordTime(status.elapsed);
          setRecordStart(Date.now() - status.elapsed * 1000);
        }
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!native || standalone === "region") return;
    const handler = getCurrentWindow().onCloseRequested(async (e) => {
      if (closeAllowed.current) return;
      if (
        (recording && (standalone === "recorder" || !standalone)) ||
        exporting
      ) {
        e.preventDefault();
        report(
          recording
            ? t("录制尚未结束，请先结束录制并保存。")
            : t("导出正在进行，请等待完成或先取消导出。"),
        );
        return;
      }
      if (standalone === "memo") {
        try {
          await invoke("save_preferences", {
            preferences: { memo, memoFont, memoOpacity },
          });
        } catch (error) {
          e.preventDefault();
          report(error);
        }
        return;
      }
      if (dirty && !closeAllowed.current) {
        if (!(await mayDiscard())) e.preventDefault();
      }
    });
    return () => {
      handler.then((f) => f());
    };
  }, [dirty, recording, exporting, memo, memoFont, memoOpacity]);
  async function recover(directory: string) {
    if (!(await mayDiscard())) return;
    try {
      const outputPath = await save({
        defaultPath: t("DogSC-恢复录制.mp4"),
        filters: [{ name: t("MP4 视频"), extensions: ["mp4"] }],
      });
      if (!outputPath) return;
      setBusy(t("正在恢复录制…"));
      const p = await invoke<Project>("recover_recording", {
        directory,
        outputPath,
      });
      applyProject(p);
      setModal(null);
      setRecoveries((items) => items.filter((i) => i.directory !== directory));
    } catch (e) {
      report(e);
    } finally {
      setBusy("");
    }
  }
  function trim(start: number, end: number) {
    if (!currentSegment || !project) return;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end > resolveSource(project, currentSegment).duration ||
      end - start < 0.05
    ) {
      report(t("裁短范围必须位于素材时长内，且至少保留 0.05 秒"));
      return;
    }
    if (native) {
      void nativeEdit({
        type: "trim",
        segmentId: selected,
        sourceStart: start,
        sourceEnd: end,
      });
      return;
    }
    edit((p) => Object.assign(p, trimTimelineSegment(p, selected, start, end)));
    pause();
    setTimeout(() => seek(0), 0);
  }
  function applyPreset(name: string) {
    if (!project) return;
    if (name === "save") {
      localStorage.setItem(
        "dogsc-preset",
        JSON.stringify({
          canvas: project.canvas,
          cursor: project.cursor,
          intro: project.intro,
        }),
      );
      setToast(t("已保存当前场景预设"));
    } else if (name === "saved") {
      try {
        const stored = localStorage.getItem("dogsc-preset");
        if (!stored) throw Error(t("尚未保存场景预设"));
        const p = JSON.parse(stored);
        edit((next) => Object.assign(next, p));
      } catch (e) {
        report(e);
      }
    } else
      edit((p) => {
        p.canvas = {
          aspectRatio: "16:9",
          background:
            name === "dark"
              ? "#242a30"
              : name === "warm"
                ? "linear-gradient(135deg, #eed9bd, #d9b8af)"
                : "#e8edea",
          padding: name === "minimal" ? 24 : 70,
          cornerRadius: name === "minimal" ? 0 : 18,
          shadow: 24,
          frameStyle: name === "minimal" ? "none" : "windowLight",
        };
      });
    setPresetOpen(false);
  }
  function undo() {
    if (!project || !history.length) return;
    setFuture((f) => [cloneProject(project), ...f]);
    const restored = history[history.length - 1];
    projectRef.current = restored;
    setProject(restored);
    setHistory((h) => h.slice(0, -1));
    setDirty(true);
    pause();
    setSelected(restored.segments.some(s => s.id === selected) ? selected : restored.segments[0]?.id || "");
    setPreviewMode(restored.segments.length ? "timeline" : "live");
  }
  function redo() {
    if (!project || !future.length) return;
    setHistory((h) => [...h, cloneProject(project)]);
    projectRef.current = future[0];
    setProject(future[0]);
    setFuture((f) => f.slice(1));
    setDirty(true);
    pause();
    setSelected(future[0].segments.some(s => s.id === selected) ? selected : future[0].segments[0]?.id || "");
    setPreviewMode(future[0].segments.length ? "timeline" : "live");
  }
  useEffect(() => {
    if (project && !playingRef.current) {
      const target = Math.min(timeRef.current, totalDuration(project));
      if (target !== timeRef.current) { timeRef.current = target; setTime(target); }
      syncVideo(target, false);
    }
  }, [project]);
  function pause() {
    videoRef.current?.pause();
    setVideoRunning(false);
    setPlaying(false);
    playingRef.current = false;
    if (pendingMedia.current) pendingMedia.current.play = false;
  }
  function sourceUrl(p: Project, segment: Project["segments"][number]) {
    const source = resolveSource(p, segment);
    return mediaUrls.current.get(source.sourcePath) || (native ? convertFileSrc(source.sourcePath) : "");
  }
  function syncVideo(target: number, autoplay = playingRef.current, signal?: AbortSignal) {
    const p = projectRef.current;
    if (!p) return;
    const loc = locate(p, target);
    if (!loc) { videoRef.current?.pause(); setUrl(""); activeMediaUrl.current = ""; pendingMedia.current = null; activeMediaRequest.current = null; setPreviewMode("live"); return; }
    segmentIndex.current = loc.index;
    const nextUrl = sourceUrl(p, loc.segment);
    const source = resolveSource(p, loc.segment);
    mediaRequest.current++;
    const request: MediaPreviewRequest<Project> = { requestId: mediaRequest.current, project: p, target,
      sourceId: loc.segment.sourceId ?? null, sourcePath: source.sourcePath, url: nextUrl,
      source: loc.source, rate: loc.segment.playbackRate, play: autoplay, signal };
    activeMediaRequest.current = request;
    pendingMedia.current = request;
    setVideoRunning(false);
    if (activeMediaUrl.current !== nextUrl) {
      videoRef.current?.pause();
      activeMediaUrl.current = nextUrl;
      setPreviewFrame("");
      setUrl(nextUrl);
    } else if (videoRef.current && videoRef.current.currentSrc === nextUrl && videoRef.current.readyState >= 1) completeMediaLoad();
  }
  function completeMediaLoad() {
    const v = videoRef.current, pending = pendingMedia.current;
    if (!v || !pending || v.currentSrc !== activeMediaUrl.current) return;
    pendingMedia.current = null;
    v.playbackRate = pending.rate;
    // Every project change re-syncs the video; seeking to the frame it already shows
    // would still fire seeking/seeked and redecode, so only seek when the time differs.
    if (Math.abs(v.currentTime - pending.source) > 0.001) v.currentTime = pending.source;
    const request = mediaRequest.current;
    if (pending.play && playingRef.current) void v.play().catch(error => {
      if (request !== mediaRequest.current || !playingRef.current) return;
      pause(); report(error);
    });
  }
  function seek(t: number) {
    hoverPreview.cancel({restore:false});
    setPreviewMode("timeline");
    const p = projectRef.current;
    if (!p) return;
    const target = Math.max(0, Math.min(totalDuration(p), t));
    setTime(target);
    timeRef.current = target;
    syncVideo(target);
  }
  function previewHoverFrame(target: number, signal: AbortSignal): Promise<void> {
    const p = projectRef.current, video = videoRef.current;
    const loc = p && locate(p, Math.min(target, Math.max(0, totalDuration(p) - .00001)));
    if (!p || !video || !loc || signal.aborted) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let timeout: ReturnType<typeof setTimeout>;
      let settled = false;
      const cleanup = () => {
        settled = true;
        clearTimeout(timeout);
        video.removeEventListener("seeked", check); video.removeEventListener("loadeddata", check);
        video.removeEventListener("error", failed); signal.removeEventListener("abort", aborted);
      };
      const check = () => {
        if (!settled && video.currentSrc === sourceUrl(p, loc.segment) && video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - loc.source) < .06) {
          cleanup(); resolve();
        }
      };
      const fail = () => { if (!settled) { cleanup(); reject(new Error(t("该素材暂时无法悬停预览。"))); } };
      const failed = () => {
        if (settled || activeMediaRequest.current?.signal !== signal || video.currentSrc !== activeMediaRequest.current.url) return;
        clearTimeout(timeout);
        void previewError().then(recovered => {
          if (settled || signal.aborted) return;
          if (!recovered) { fail(); return; }
          timeout = setTimeout(fail, 5000);
          check();
        });
      };
      const aborted = () => {
        if (activeMediaRequest.current?.signal === signal) {
          activeMediaRequest.current = null; pendingMedia.current = null; mediaRequest.current++;
        }
        cleanup(); reject(new DOMException("Preview cancelled", "AbortError"));
      };
      timeout = setTimeout(fail, 5000);
      video.addEventListener("seeked", check); video.addEventListener("loadeddata", check);
      video.addEventListener("error", failed); signal.addEventListener("abort", aborted, {once:true});
      syncVideo(Math.min(target, Math.max(0, totalDuration(p) - .00001)), false, signal);
      check();
    });
  }
  togglePlayRef.current = () => void togglePlay();
  useEffect(() => {
    // Null tells the monitor there is nothing to show (it then goes black, not white).
    // Drags change the project every frame; the monitor only needs the settled result.
    if (!monitorOpen) return;
    const timer = setTimeout(() => void emitTo("monitor", "monitor-project", project), 100);
    return () => clearTimeout(timer);
  }, [monitorOpen, project]);
  const monitorClockAt = useRef(0);
  useEffect(() => {
    if (!monitorOpen) return;
    // At most ~30 clock messages per second; the latest value always goes out.
    const payload = { time, playing, url: url || undefined };
    const send = () => { monitorClockAt.current = performance.now(); void emitTo("monitor", "monitor-clock", payload); };
    const wait = 33 - (performance.now() - monitorClockAt.current);
    if (wait <= 0 || !playing) { send(); return; }
    const timer = setTimeout(send, wait);
    return () => clearTimeout(timer);
  }, [monitorOpen, time, playing, url]);
  async function togglePlay() {
    setPreviewMode("timeline");
    if (!projectRef.current || !videoRef.current) return;
    if (playingRef.current) { pause(); return; }
    playingRef.current = true;
    setPlaying(true);
    seek(timeRef.current >= totalDuration(projectRef.current) - 0.03 ? 0 : timeRef.current);
  }
  function onVideoTime() {
    const p = projectRef.current, v = videoRef.current;
    if (!p || !v || !playingRef.current || pendingMedia.current) return;
    const idx = segmentIndex.current, s = p.segments[idx];
    if (!s) return;
    const offset = p.segments.slice(0, idx).reduce((sum, x) => sum + x.sourceDuration / x.playbackRate, 0);
    if (v.ended || v.currentTime >= s.sourceStart + s.sourceDuration - 0.025) {
      if (p.segments[idx + 1]) seek(offset + s.sourceDuration / s.playbackRate);
      else { setTime(totalDuration(p)); timeRef.current = totalDuration(p); pause(); }
    } else {
      const next = Math.min(totalDuration(p), offset + Math.max(0, v.currentTime - s.sourceStart) / s.playbackRate);
      timeRef.current = next;
      setTime(next);
    }
  }
  useEffect(() => {
    const v = videoRef.current;
    if (v) {
      v.volume = volume;
      v.muted = muted;
    }
  }, [volume, muted]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0, lastSeen = -1;
    const tick = () => {
      // The display refreshes at 60-144 Hz while the video presents 30-60 frames;
      // only a newly presented frame needs a state update (and a render).
      const v = videoRef.current;
      const seen = v ? v.currentTime : -1;
      if (!v || v.ended || seen !== lastSeen) { lastSeen = seen; onVideoTime(); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  function applyProject(p: Project, path = "", mediaUrl?: string) {
    editorGeneration.current++;
    setPreviewMode("timeline");
    pause();
    setProject(p);
    projectRef.current = p;
    setProjectPath(path || (typeof p.workspaceProjectPath === "string" ? p.workspaceProjectPath : ""));
    restoredTime.current = null;
    setDirty(false);
    dirtyRef.current = false;
    setHistory([]);
    setFuture([]);
    setTime(0);
    timeRef.current = 0;
    segmentIndex.current = 0;
    setSelected(p.segments[0]?.id || "");
    setSelectedZoom("");
    if (mediaUrl) mediaUrls.current.set(p.sourcePath, mediaUrl);
    activeMediaUrl.current = "@reset";
    setPreviewFrame("");
    syncVideo(0, false);
    if (!native) void Promise.all(projectSources(p).map(async source => {
      if (mediaUrls.current.has(source.sourcePath)) return;
      const blob = await loadPreviewMedia(source.id);
      if (blob) mediaUrls.current.set(source.sourcePath, URL.createObjectURL(blob));
    })).then(() => { if (projectRef.current?.id === p.id) syncVideo(timeRef.current, false); }).catch(report);
  }
  function appendRecording(take: Project, beforeSegmentId?: string): Promise<void> {
    const generation = editorGeneration.current;
    const work = appendQueue.current.catch(() => {}).then(async () => {
      setAppendBusy(true);
      try {
        await dragCommit.current;
        if (generation !== editorGeneration.current) throw Error(t("工程已切换，录制仍保存在原项目素材列表"));
        await transformLatest(() => projectRef.current, async baseline => {
          await dragCommit.current;
          if (generation !== editorGeneration.current) throw Error(t("工程已切换，录制仍保存在原项目素材列表"));
          const merged = native ? await invoke<Project>("append_recording", { project: baseline, recording: take }) : appendSources(baseline, take);
          if (!baseline && workspaceFormat.current) setProjectFormat(merged, workspaceFormat.current);
          return moveAppendedSegments(merged, baseline?.segments.map(segment => segment.id) || [], beforeSegmentId);
        }, (merged, baseline) => {
          if (generation !== editorGeneration.current) throw Error(t("工程已切换，录制仍保存在原项目素材列表"));
          const previousIds = new Set(baseline?.segments.map(segment => segment.id) || []);
          const insertedIndex = merged.segments.findIndex(segment => !previousIds.has(segment.id));
          const start = merged.segments.slice(0, Math.max(0, insertedIndex)).reduce((sum, segment) => sum + segment.sourceDuration / segment.playbackRate, 0);
          pause();
          if (baseline) setHistory(items => [...items.slice(-79), cloneProject(baseline)]);
          setFuture([]);
          projectRef.current = merged;
          setProject(merged);
          if (typeof merged.workspaceProjectPath === "string") setProjectPath(merged.workspaceProjectPath);
          setDirty(true); dirtyRef.current = true;
          setSelected(merged.segments[insertedIndex]?.id || "");
          setSelectedZoom("");
          seek(start);
          setToast(beforeSegmentId ? t("已插入素材 · 共 {count} 个片段", { count: merged.segments.length }) : t("已追加素材 · 共 {count} 个片段", { count: merged.segments.length }));
        });
      } finally { setAppendBusy(false); }
    });
    appendQueue.current = work;
    return work;
  }
  appendRef.current = appendRecording;
  const sources = useMemo(() => project ? projectSources(project) : [], [project]);
  useEffect(() => {
    for (const source of sources) {
      if (previewRequested.current.has(source.sourcePath)) continue;
      const mediaUrl = mediaUrls.current.get(source.sourcePath);
      if (!native && !mediaUrl) continue;
      previewRequested.current.add(source.sourcePath);
      if (native) void invoke<{ thumbnails: string[]; waveform: number[] }>("get_media_preview", { path: source.sourcePath })
        .then(data => setMediaPreviews(cache => ({ ...cache, [source.sourcePath]: {
          thumbnails: data.thumbnails.map(path => path.startsWith("data:") ? path : convertFileSrc(path)), waveform: data.waveform,
        }}))).catch(() => previewRequested.current.delete(source.sourcePath));
      else void generateThumbnails(mediaUrl!, thumbnails => setMediaPreviews(cache => ({ ...cache, [source.sourcePath]: { thumbnails, waveform: [] } })));
    }
  }, [sources, native, url]);
  async function appendSourceAsset(id: string, beforeSegmentId?: string) {
    const p = projectRef.current;
    if (!p) return;
    const asset = projectSources(p).find(source => source.id === id);
    if (!asset) return;
    const take = newProject(asset.name, asset.sourcePath, asset.duration, asset.width, asset.height);
    Object.assign(take, { id: asset.id, sources: [asset], fps: asset.fps, camera: asset.camera, audio: asset.audio, pointerEvents: asset.pointerEvents });
    take.segments[0].sourceId = asset.id;
    await appendRecording(take, beforeSegmentId);
  }
  async function insertLibraryItem(id: string, beforeSegmentId?: string) {
    if (projectRef.current && projectSources(projectRef.current).some(source => source.id === id)) {
      await appendSourceAsset(id, beforeSegmentId); return;
    }
    const take = workspace.recordings.find(item => `take-${item.id}` === id);
    if (!native || !take) throw Error(t("素材已移除或工程已切换，请重新拖入"));
    const generation = editorGeneration.current;
    const incoming = await invoke<Project>("open_project", { path: take.projectPath });
    if (generation !== editorGeneration.current) throw Error(t("工程已切换，已取消插入素材"));
    await appendRecording(incoming, beforeSegmentId);
  }
  const libraryDrop = useLibraryDrop(project?.segments || [], pps, timelineRef, appendBusy || libraryBusy, insertLibraryItem, report, previewStageRef,
    (id, folderId) => { if (projectRef.current) edit(p => { Object.assign(p, moveToFolder(p, [id], folderId)); }); });
  // Keyed by source ids rather than the source list: every edit produces a new list,
  // and restarting this loop per edit re-read takes that were already in flight.
  const timelineSourceIds = useMemo(() => sources.map(source => source.id).join("|"), [sources]);
  const takePreviewAttempted = useRef(new Set<string>());
  useEffect(() => {
    if (!native || standalone || !libraryOpen) return;
    let cancelled = false;
    const onTimeline = new Set(timelineSourceIds.split("|"));
    // Limit background work to one take at a time; opening authorizes its media for previews/properties.
    void (async () => {
      for (const take of workspace.recordings) {
        if (cancelled) break;
        if (onTimeline.has(take.id) || takePreviews[take.projectPath] || takePreviewAttempted.current.has(take.projectPath)) continue;
        takePreviewAttempted.current.add(take.projectPath);
        try {
          const loaded = await invoke<Project>("open_project", { path: take.projectPath });
          if (cancelled) { takePreviewAttempted.current.delete(take.projectPath); break; }
          setTakePreviews(cache => ({ ...cache, [take.projectPath]: { project: loaded } }));
          const preview = await invoke<{thumbnails: string[]}>("get_media_preview", { path: loaded.sourcePath });
          if (cancelled) break;
          const first = preview.thumbnails[0];
          setTakePreviews(cache => ({ ...cache, [take.projectPath]: { project: loaded, thumbnail: first ? (first.startsWith("data:") ? first : convertFileSrc(first)) : undefined } }));
        } catch { /* An unavailable take remains visible and reports its error when opened; it is not re-read on every edit. */ }
      }
    })();
    return () => { cancelled = true; };
  }, [native, standalone, libraryOpen, workspace.recordings, timelineSourceIds]);
  async function mediaProperties(path: string, base: MediaProperties): Promise<MediaProperties> {
    if (native) return { ...await invoke<MediaProperties>("get_media_properties", { path }), name: base.name };
    const current = projectRef.current;
    const source = current ? projectSources(current).find(item => item.sourcePath === path) : null;
    const blob = source ? await loadPreviewMedia(source.id) : null;
    return { ...base, path: /^(blob:|browser-media:)/.test(path) ? t("浏览器导入的本地媒体") : path, sizeBytes: blob?.size };
  }
  // Rebuilt only when the library's inputs change; a fresh list every render made the
  // library re-sort and re-render its rows on each playback frame.
  const libraryItems: LibraryItem[] = useMemo(() => [
    ...sources.map(source => ({ id: source.id, name: source.name, duration: source.duration,
      kind: "video" as const, folderId: folderOf(project, source.id),
      onReveal: native ? () => invoke<void>("reveal_path", { path: source.sourcePath }) : undefined,
      thumbnail: mediaPreviews[source.sourcePath]?.thumbnails[0], onAppend: () => appendSourceAsset(source.id),
      usedCount: project?.segments.filter(segment => (segment.sourceId || project.id) === source.id).length,
      onRename: (name: string) => renameMaterial(source.id, name), onDelete: () => deleteMaterial(source.id),
      onProperties: () => mediaProperties(source.sourcePath, { name: source.name, duration: source.duration, width: source.width, height: source.height, fps: native ? source.fps : undefined }),
    })),
    ...workspace.recordings.filter(take => !sources.some(source => source.id === take.id)).map(take => ({
      id: `take-${take.id}`, name: take.name, usedCount: 0, kind: "video" as const, folderId: folderOf(project, take.id),
      onReveal: native ? () => invoke<void>("reveal_path", { path: take.projectPath }) : undefined,
      duration: takePreviews[take.projectPath]?.project.duration, thumbnail: takePreviews[take.projectPath]?.thumbnail,
      onRename: (name: string) => renameMaterial(take.id, name), onDelete: () => deleteMaterial(take.id),
      onAppend: () => insertLibraryItem(`take-${take.id}`),
      onProperties: async () => {
        const loaded = await invoke<Project>("open_project", { path: take.projectPath });
        return mediaProperties(loaded.sourcePath, { name: take.name });
      },
    })),
    ...(project?.mediaAssets || []).map(asset => ({
      id: asset.id, name: asset.name, kind: asset.kind, folderId: folderOf(project, asset.id),
      duration: asset.kind === "audio" ? asset.duration : undefined,
      thumbnail: asset.kind === "image" && native ? convertFileSrc(asset.sourcePath) : undefined,
      usedCount: asset.kind === "image" ? (project?.stickers || []).filter(sticker => sticker.sourcePath === asset.sourcePath).length
        : ((project?.music as { assetId?: string }[] | undefined) || []).filter(clip => clip.assetId === asset.id).length,
      onAppend: () => placeAsset(asset.id, timeRef.current),
      onRename: async (name: string) => edit(p => { Object.assign(p, renameMediaAsset(p, asset.id, name)); }),
      onDelete: async () => edit(p => { Object.assign(p, removeMediaAsset(p, asset.id)); }),
      onReveal: native ? () => invoke<void>("reveal_path", { path: asset.sourcePath }) : undefined,
      onProperties: () => mediaProperties(asset.sourcePath, { name: asset.name, duration: asset.duration, width: asset.width, height: asset.height }),
    })),
  // Handlers read the latest project through refs, so the list only tracks its visible inputs.
  ], [sources, workspace.recordings, project, mediaPreviews, takePreviews, native]);
  /** Library edits need a project; an empty editor gets an empty one (through the same path as a first recording). */
  async function ensureProject(): Promise<Project> {
    if (projectRef.current) return projectRef.current;
    const format = workspaceFormat.current || { width: 2560, height: 1440, fps: 30 };
    const empty = newProject(workspace.state.current?.name || t("未命名项目"), "", 0, format.width, format.height);
    Object.assign(empty, { segments: [], libraryEmpty: true, sources: [] });
    setProjectFormat(empty, format);
    const created = native ? await invoke<Project>("append_recording", { project: null, recording: empty }) : empty;
    if (projectRef.current) return projectRef.current;
    if (typeof created.workspaceProjectPath === "string") setProjectPath(created.workspaceProjectPath);
    projectRef.current = created; setProject(created); setDirty(true); dirtyRef.current = true;
    return created;
  }
  async function editLibrary(change: (p: Project) => Project) {
    await ensureProject();
    edit(p => { const replaced = change(p); for (const key of Object.keys(p)) if (!(key in replaced)) delete (p as Record<string, unknown>)[key]; Object.assign(p, replaced); });
  }
  /** Image assets become stickers, audio assets become music clips, at `at` seconds. */
  async function placeAsset(assetId: string, at: number) {
    const p = projectRef.current;
    const asset = p?.mediaAssets?.find(item => item.id === assetId);
    if (!p || !asset) return;
    const start = Math.max(0, Math.min(at, Math.max(0, totalDuration(p) - 0.2)));
    if (asset.kind === "image") {
      const sticker = makeSticker(asset.sourcePath, start, Math.max(start + 5, totalDuration(p)), p.stickers?.length || 0);
      sticker.duration = Math.max(0.2, Math.min(5, totalDuration(p) - start || 5));
      edit(next => { next.stickers = [...(next.stickers || []), sticker]; });
      setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
      setSelectedEffects([{ kind: "stickers", id: sticker.id }]); setSelectedEffectId(sticker.id); setPanel("sticker");
      return;
    }
    addMusicClip(asset, start);
  }
  function addMusicClip(asset: MediaAsset, start: number) {
    const p = projectRef.current;
    if (!p) return;
    const clip = makeMusicClip(asset, start, totalDuration(p));
    edit(next => { next.music = [...(next.music || []), clip]; });
    setHiddenTracks(value => ({ ...value, music: false }));
    setCollapsedTracks(value => ({ ...value, music: false }));
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    setSelectedEffects([{ kind: "music", id: clip.id }]); setSelectedEffectId(clip.id); setPanel("sound");
  }
  type ImportedMedia = { kind: "video" | "audio" | "image"; name: string; sourcePath: string; duration: number; width: number; height: number; project?: Project | null };
  /** Copy dropped files into the project and place them by drop zone. */
  async function importFiles(paths: string[], zone: Exclude<DropZone, null>, folderId: string | null, clientX: number) {
    if (!paths.length) return;
    setBusy(t("正在复制素材…"));
    try {
      const result = await invoke<{ imported: ImportedMedia[]; skipped: string[] }>("import_media_files", { paths });
      const videos = result.imported.filter(item => item.kind === "video" && item.project);
      const files = result.imported.filter(item => item.kind !== "video");
      // Everything lands in the library first.
      const libraryIds: string[] = [];
      for (const video of videos) {
        await editLibrary(p => addLibraryVideo(p, video.project!));
        const added = projectRef.current?.sources?.find(source => source.sourcePath === video.sourcePath);
        if (added) libraryIds.push(added.id);
      }
      let assetIds: string[] = [];
      if (files.length) {
        await editLibrary(p => {
          const out = addMediaAssets(p, files.map(file => ({ kind: file.kind as "audio" | "image", name: file.name, sourcePath: file.sourcePath,
            duration: file.kind === "audio" ? file.duration : undefined, width: file.width || undefined, height: file.height || undefined })));
          assetIds = out.ids;
          return out.project;
        });
        libraryIds.push(...assetIds);
      }
      if (folderId && libraryIds.length) edit(p => { Object.assign(p, moveToFolder(p, libraryIds, folderId)); });
      // Timeline and preview drops also place the media.
      if (zone !== "library") {
        const el = timelineRef.current;
        const dropTime = zone === "timeline" && el ? Math.max(0, clientX - el.getBoundingClientRect().left + el.scrollLeft) / pps : timeRef.current;
        for (const video of videos) {
          const added = projectRef.current?.sources?.find(source => source.sourcePath === video.sourcePath);
          if (!added) continue;
          const target = zone === "timeline" ? libraryInsertion(projectRef.current!.segments, dropTime) : undefined;
          await appendSourceAsset(added.id, target?.beforeSegmentId);
        }
        for (const id of assetIds) await placeAsset(id, dropTime);
      }
      const reused = result.imported.filter(item => (item as { reused?: boolean }).reused).length;
      setToast(t("已导入 {count} 个素材", { count: result.imported.length })
        + (reused ? t("（{count} 个已存在，未重复复制）", { count: reused }) : "")
        + (result.skipped.length ? t("；已跳过不支持的文件：{names}", { names: result.skipped.map(path => path.split(/[\\/]/).pop()).join("、") }) : ""));
    } catch (error) { report(error); }
    finally { setBusy(""); }
  }
  const [fileDropHint, setFileDropHint] = useState<{ time: number; label: string } | null>(null);
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  // Native file drops: show the target zone while dragging, import on drop.
  const importFilesRef = useRef(importFiles);
  importFilesRef.current = importFiles;
  useEffect(() => {
    if (!native || standalone) return;
    let disposed = false, unlisten: (() => void) | undefined;
    const zoneAt = (position: { x: number; y: number }) => {
      const scale = window.devicePixelRatio || 1;
      return dropZoneAt(document.elementFromPoint(position.x / scale, position.y / scale));
    };
    let dragged: string[] = [];
    void getCurrentWebview().onDragDropEvent(event => {
      const payload = event.payload;
      if (payload.type === "leave") { delete document.documentElement.dataset.fileDrop; setFileDropHint(null); return; }
      if (payload.type === "enter") dragged = payload.paths;
      const target = zoneAt(payload.position);
      // On the timeline, show where the files will land and what they become.
      const x = payload.position.x / (window.devicePixelRatio || 1);
      const el = timelineRef.current;
      if (payload.type !== "drop" && target.zone === "timeline" && el && projectRef.current) {
        const kind = fileDropKind(dragged);
        const time = Math.max(0, x - el.getBoundingClientRect().left + el.scrollLeft) / ppsRef.current;
        const at = kind === "video" ? libraryInsertion(projectRef.current.segments, time).time : Math.min(time, totalDuration(projectRef.current));
        setFileDropHint({ time: at, label: kind === "video" ? t("插入视频") : kind === "image" ? t("插入贴图") : kind === "audio" ? t("插入音乐") : t("插入素材") });
      } else setFileDropHint(null);
      if (payload.type === "drop") {
        delete document.documentElement.dataset.fileDrop;
        setFileDropHint(null);
        if (target.zone) void importFilesRef.current(payload.paths, target.zone, target.folderId, payload.position.x / (window.devicePixelRatio || 1));
        return;
      }
      if (target.zone) document.documentElement.dataset.fileDrop = target.zone;
      else delete document.documentElement.dataset.fileDrop;
    }).then(stop => { if (disposed) stop(); else unlisten = stop; });
    return () => { disposed = true; unlisten?.(); };
  }, [native, standalone]);
  async function renameMaterial(id: string, name: string) {
    const clean = name.trim(); if (!clean) throw Error(t("素材名称不能为空"));
    const generation = editorGeneration.current;
    const take = workspace.recordings.find(item => item.id === id);
    setLibraryBusy(true);
    try {
      if (native && take) await invoke("rename_workspace_recording", { projectPath: take.projectPath, name: clean });
      if (generation === editorGeneration.current && projectRef.current && projectSources(projectRef.current).some(source => source.id === id)) {
        edit(p => { const promoted = p.sources?.length ? p : appendSources(null, p); Object.assign(p, promoted); const source = p.sources?.find(source => source.id === id); if (source) source.name = clean; });
      }
      if (native) await workspace.refresh();
    } finally { setLibraryBusy(false); }
  }
  function relocateHistoryMedia(snapshot: Project, saved: Project) {
    const p = cloneProject(snapshot), canonical = projectSources(saved);
    const originals = projectSources(p);
    const primary = canonical.find(source => originals.some(old => old.id === source.id && old.sourcePath === p.sourcePath));
    if (primary) {
      p.sourcePath = primary.sourcePath;
      if (p.camera) p.camera.sourcePath = primary.camera.sourcePath;
      if (p.audio) p.audio.microphonePath = primary.audio.microphonePath;
    }
    for (const source of p.sources || []) {
      const target = canonical.find(value => value.id === source.id); if (!target) continue;
      source.sourcePath = target.sourcePath;
      source.camera.sourcePath = target.camera.sourcePath;
      source.audio.microphonePath = target.audio.microphonePath;
    }
    for (const sticker of p.stickers || []) { const target = saved.stickers?.find(value => value.id === sticker.id); if (target) sticker.sourcePath = target.sourcePath; }
    return p;
  }
  async function deleteMaterial(id: string) { return deleteMaterials([id]); }
  async function deleteMaterials(requestedIds: string[]) {
    const knownSources = projectRef.current ? projectSources(projectRef.current) : [];
    const ids = resolveLibraryDeletionIds(requestedIds, knownSources.map(source => source.id), workspace.recordings.map(take => take.id));
    if (!ids.length) return;
    const takes = workspace.recordings.filter(item => ids.includes(item.id));
    const sources = projectRef.current ? projectSources(projectRef.current).filter(item => ids.includes(item.id)) : [];
    const count = projectRef.current?.segments.filter(segment => ids.includes(segment.sourceId || projectRef.current!.id)).length || 0;
    const label = ids.length === 1 ? t("“{name}”", { name: sources[0]?.name || takes[0]?.name || t("视频") }) : t("选中的 {count} 个素材", { count: ids.length });
    const text = t("移除{label}？", { label }) + (count ? t("同时移除时间轴中的 {count} 个引用片段。", { count }) : "") + (takes.length ? t("录制工程移入项目的 .trash 回收区，原始视频保留。") : t("不会删除外部原始文件。"));
    const generation = editorGeneration.current;
    const confirmed = await new Promise<boolean>(resolve => setMaterialConfirmation({ text, resolve }));
    if (!confirmed || generation !== editorGeneration.current) return;
    const work = appendQueue.current.catch(() => {}).then(async () => {
      setLibraryBusy(true);
      try {
        await dragCommit.current;
        let canonical: Project | null = null;
        if (sources.length) await transformLatest(() => projectRef.current, async baseline => {
          if (!baseline || generation !== editorGeneration.current) throw Error(t("工程已切换，删除已取消"));
          const persist = native && !!(projectPath || baseline.workspaceProjectPath || projectDirectory);
          canonical = persist ? await saveForEdit(baseline) : baseline;
          let removed = canonical;
          for (const id of ids) {
            if (!projectSources(removed).some(source => source.id === id)) continue;
            removed = native ? await invoke<Project>("edit_project", { project: removed, action: { type: "removeSource", sourceId: id } }) : removeSource(removed, id);
          }
          return persist ? await saveForEdit(removed) : removed;
        }, (updated, baseline) => {
          if (generation !== editorGeneration.current) throw Error(t("工程已切换，删除已取消"));
          const savedBefore = canonical!;
          setHistory(items => [...items.slice(-49).map(item => relocateHistoryMedia(item, savedBefore)), relocateHistoryMedia(baseline!, savedBefore)]);
          setFuture([]); pause(); projectRef.current = updated; setProject(updated);
          if (typeof updated.workspaceProjectPath === "string") setProjectPath(updated.workspaceProjectPath);
          setDirty(true); dirtyRef.current = true;
          setSelected(updated.segments[0]?.id || ""); seek(Math.min(timeRef.current, totalDuration(updated)));
        });
        if (native && takes.length) {
          for (const take of takes) {
            if (generation !== editorGeneration.current) throw Error(t("工程已切换，未移动录制文件"));
            await invoke("trash_workspace_recording", { projectPath: take.projectPath });
          }
          await workspace.refresh();
        }
        setToast(t("素材已移除，外部原始视频未删除"));
      } finally { setLibraryBusy(false); }
    });
    appendQueue.current = work;
    return work;
  }
  // Held arrow keys repeat at about 30 Hz; a native round trip per step cannot keep up,
  // so keyboard trims apply locally and the native editor reconciles once the key rests.
  const keyboardTrim = useRef<{ timer: number } | null>(null);
  function trimSegmentById(id: string, edge: "start" | "end", direction: number) {
    const p = projectRef.current, s = p?.segments.find(item => item.id === id); if (!p || !s) return;
    const step = direction / (p.fps || 30), limit = resolveSource(p, s).duration;
    const sourceStart = edge === "start" ? Math.max(0, Math.min(s.sourceStart + s.sourceDuration - 0.05, s.sourceStart + step)) : s.sourceStart;
    const sourceEnd = edge === "end" ? Math.max(sourceStart + 0.05, Math.min(limit, s.sourceStart + s.sourceDuration + step)) : s.sourceStart + s.sourceDuration;
    edit(next => Object.assign(next, trimTimelineSegment(next, id, sourceStart, sourceEnd)));
    if (!native) return;
    if (keyboardTrim.current) clearTimeout(keyboardTrim.current.timer);
    keyboardTrim.current = { timer: window.setTimeout(() => {
      keyboardTrim.current = null;
      void reconcileNative({ type: "trim", segmentId: id, sourceStart, sourceEnd });
    }, 300) };
  }
  /** Replays an already applied edit through the native editor without adding an undo step. */
  /** Save and return the canonical project. The native side returns the project only
   *  when saving rewrote it (first save relocates media); otherwise the sent one stands. */
  async function saveForEdit(project: Project): Promise<Project> {
    const result = await invoke<{project: Project | null}>("autosave_project", { project, path: projectPath || null });
    return result.project ?? project;
  }
  async function reconcileNative(action: Record<string, unknown>) {
    if (!projectRef.current) return;
    const generation = editorGeneration.current;
    try {
      await dragCommit.current;
      await transformLatest(() => projectRef.current, async p => {
        await dragCommit.current;
        if (generation !== editorGeneration.current || !p) throw Error(t("工程已切换，此次编辑已取消"));
        return invoke<Project>("edit_project", { project: p, action });
      }, updated => {
        if (generation !== editorGeneration.current) return;
        projectRef.current = updated;
        setProject(updated);
        setDirty(true);
        dirtyRef.current = true;
      });
    } catch (error) { report(error); }
  }
  async function importVideo() {
    try {
      if (!native) {
        fileRef.current?.click();
        return;
      }
      const path = await open({
        multiple: false,
        filters: [
          {
            name: t("视频"),
            extensions: ["mp4", "mov", "mkv", "avi", "webm", "m4v"],
          },
        ],
      });
      if (!path) return;
      setBusy(t("正在读取视频…"));
      const p = await invoke<Project>("import_video", { path });
      await appendRecording(p);
    } catch (e) {
      report(e);
    } finally {
      setBusy("");
    }
  }
  async function browserVideo(file: File) {
    const objectUrl = URL.createObjectURL(file),
      v = document.createElement("video");
    v.src = objectUrl;
    v.preload = "metadata";
    v.onloadedmetadata = async () => {
      if (!Number.isFinite(v.duration)) {
        report(t("无法读取这个视频的时长"));
        URL.revokeObjectURL(objectUrl);
        return;
      }
      const imported = newProject(
          file.name.replace(/\.[^.]+$/, ""),
          file.name,
          v.duration,
          v.videoWidth,
          v.videoHeight,
        );
      try { await storePreviewMedia(imported.id, file); }
      catch (error) { report(t("预览素材缓存失败：{error}", { error: translateMessage(String(error)) })); }
      imported.sourcePath = `browser-media:${imported.id}`;
      mediaUrls.current.set(imported.sourcePath, objectUrl);
      await appendRecording(imported);
      setToast(t("浏览器预览：视频仅在本机播放；录制和导出请使用桌面应用。"));
    };
    v.onerror = () => report(t("浏览器无法解码这个视频，请使用桌面应用。"));
  }
  async function openProject() {
    if (!(await mayDiscard())) return;
    try {
      if (!native) {
        projectFileRef.current?.click();
        return;
      }
      const path = await open({
        multiple: false,
        directory: true,
        title: t("选择 .dogscproject 项目文件夹"),
      });
      if (path) {
        setBusy(t("正在打开项目…"));
        applyProject(await invoke<Project>("open_project", { path }), path);
      }
    } catch (e) {
      report(e);
    } finally {
      setBusy("");
    }
  }
  async function saveProject() {
    if (!project) return;
    try {
      if (native) {
        if (!(await ensureProjectDirectory())) return;
        await persistence.saveNow();
        return;
      } else {
        download(
          JSON.stringify(project, null, 2),
          `${project.name}.dogsc`,
          "application/json",
        );
      }
      setDirty(false);
      dirtyRef.current = false;
      setToast(t("项目已保存"));
    } catch (e) {
      report(e);
    }
  }
  function download(text: string, name: string, type: string) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function split() {
    if (!project) return;
    if (native) {
      void nativeEdit({ type: "split", time });
      return;
    }
    const loc = locate(project, time);
    if (!loc) return;
    const delta = loc.source - loc.segment.sourceStart;
    if (delta < 0.05 || delta > loc.segment.sourceDuration - 0.05) {
      setToast(t("请将播放头移动到片段中间再分割"));
      return;
    }
    const id = uid();
    edit((p) => {
      const s = p.segments[loc.index];
      p.segments.splice(
        loc.index,
        1,
        { ...s, sourceDuration: delta },
        {
          ...s,
          id,
          sourceStart: s.sourceStart + delta,
          sourceDuration: s.sourceDuration - delta,
        },
      );
    });
    setSelected(id);
    pause();
  }
  function removeSegment() {
    if (selectionDomain === "mixed") {
      edit(p => { deleteSelectedEffects(p, selectedEffects); for (const id of selectedClipIds) Object.assign(p,removeTimelineSegment(p,id)); });
      setSelected(projectRef.current?.segments[0]?.id || ""); setSelectedZoom(""); setSelectedEffectId(""); pause(); seek(0); return;
    }
    if (selectionDomain === "effects") {
      if (!selectedEffects.length) return;
      edit(p => { deleteSelectedEffects(p, selectedEffects); });
      setSelectedEffects([]); setSelectedZoom(""); setSelectedEffectId(""); pause(); return;
    }
    if (!project || !selected) return;
    if (selectedClipIds.length > 1) {
      edit(p => { for (const id of selectedClipIds) Object.assign(p, removeTimelineSegment(p, id)); });
      setSelected(projectRef.current?.segments[0]?.id || ""); pause(); seek(0); return;
    }
    if (native) {
      void nativeEdit({ type: "delete", segmentId: selected });
      return;
    }
    const idx = project.segments.findIndex((s) => s.id === selected);
    edit((p) => {
      Object.assign(p, removeTimelineSegment(p, selected));
    });
    setSelected(project.segments[idx ? idx - 1 : 1]?.id || "");
    pause();
    setTimeout(() => seek(0), 0);
  }
  const [editingSubtitle, setEditingSubtitle] = useState<string | null>(null);
  const subtitleBaseline = useRef<Project | null>(null);
  /** New subtitle at the playhead, selected and open for typing on the canvas. */
  function addSubtitle() {
    const p = projectRef.current;
    if (!p) return;
    const at = Math.min(timeRef.current, Math.max(0, totalDuration(p) - 0.3));
    const item = makeSubtitle(at, totalDuration(p));
    edit(next => { next.subtitles = [...((next.subtitles as Subtitle[] | undefined) || []), item]; });
    pause(); seek(item.start + 0.01);
    setHiddenTracks(value => ({ ...value, subtitles: false }));
    setCollapsedTracks(value => ({ ...value, subtitles: false }));
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    setSelectedEffects([{ kind: "subtitles", id: item.id }]); setSelectedEffectId(item.id);
    setPanel("subtitle");
    setEditingSubtitle(item.id);
  }
  /** Live canvas edits (typing, dragging) record one undo step when they finish. */
  function changeSubtitle(id: string, patch: { text?: string; x?: number; y?: number }, commit: boolean) {
    const current = projectRef.current;
    if (!current) return;
    if (commit) {
      const baseline = subtitleBaseline.current;
      subtitleBaseline.current = null;
      if (baseline) { setHistory(h => [...h.slice(-49), baseline]); setFuture([]); }
      return;
    }
    if (!subtitleBaseline.current) subtitleBaseline.current = cloneProject(current);
    const next = cloneProject(current);
    const item = (next.subtitles as Subtitle[] | undefined)?.find(value => value.id === id);
    if (!item) return;
    if (patch.text !== undefined) item.text = patch.text;
    if (patch.x !== undefined || patch.y !== undefined) item.style = { ...item.style, ...(patch.x !== undefined ? { x: patch.x } : {}), ...(patch.y !== undefined ? { y: patch.y } : {}) };
    projectRef.current = next; setProject(next); setDirty(true); dirtyRef.current = true;
  }
  async function importSrt() {
    try {
      const path = await open({ multiple: false, filters: [{ name: t("SRT 字幕"), extensions: ["srt"] }] });
      if (!path || !projectRef.current) return;
      const items = parseSrt(await invoke<string>("read_srt_file", { path }));
      if (!items.length) { report(t("没有在文件中找到字幕")); return; }
      edit(next => { next.subtitles = [...((next.subtitles as Subtitle[] | undefined) || []), ...items]; });
      setHiddenTracks(value => ({ ...value, subtitles: false }));
      setToast(t("已导入 {count} 条字幕", { count: items.length }));
    } catch (error) { report(error); }
  }
  async function exportSrt() {
    try {
      const p = projectRef.current;
      if (!p) return;
      const path = await save({ defaultPath: `${p.name}.srt`, filters: [{ name: t("SRT 字幕"), extensions: ["srt"] }] });
      if (!path) return;
      await invoke("write_srt_file", { path, contents: toSrt((p.subtitles as Subtitle[] | undefined) || []) });
      setToast(t("字幕已导出"));
    } catch (error) { report(error); }
  }
  /** Render the subtitle image sequence at export size and attach it to the project for this export. */
  async function withSubtitleTrack(p: Project, width: number, height: number): Promise<Project> {
    const items = (p.subtitles as Subtitle[] | undefined) || [];
    if (!items.some(item => item.text.trim())) return p;
    await loadSubtitleFonts(p);
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return p;
    const blank = canvas.toDataURL("image/png");
    const frames: { duration: number; image: string | null }[] = [];
    for (const interval of subtitleIntervals(items, totalDuration(p))) {
      if (!interval.ids.length) { frames.push({ duration: interval.end - interval.start, image: null }); continue; }
      ctx.clearRect(0, 0, width, height);
      drawSubtitles(ctx, p, (interval.start + interval.end) / 2, width, height);
      frames.push({ duration: interval.end - interval.start, image: canvas.toDataURL("image/png") });
    }
    const list = await invoke<string>("prepare_subtitle_track", { frames, blank });
    return { ...p, exportSubtitleTrack: list };
  }
  /** Track "+" buttons: a default item at the playhead, selected for editing. */
  async function addTrackItem(kind: EffectKind) {
    const p = projectRef.current;
    if (!p) return;
    const at = Math.min(timeRef.current, Math.max(0, totalDuration(p) - 0.2)), length = totalDuration(p);
    if (kind === "zooms") { addZoom(); setPanel("motion"); return; }
    let item: { id: string } | null = null;
    try {
      if (kind === "screenMotions") item = makeScreenMotion(at, length);
      else if (kind === "redactions") item = makeRedaction(at, length);
      else if (kind === "cameraMotions") item = makeCameraMotion(at, length, { x: 0.86, y: 0.72, roundness: 0.5, opacity: 1, shape: "circle", ...p.camera });
      else if (kind === "subtitles") { addSubtitle(); return; }
      else if (kind === "music") {
        if (!native) { report(t("素材导入需要 Windows 桌面应用")); return; }
        const picked = await open({ multiple: true, filters: [{ name: t("音频"), extensions: ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus", "m4s"] }] });
        const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
        if (paths.length) await importFiles(paths, "preview", null, 0);
        return;
      }
      else if (kind === "stickers") {
        if (!native) { report(t("素材导入需要 Windows 桌面应用")); return; }
        const path = await open({ multiple: false, filters: [{ name: t("素材文件"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }] });
        if (!path) return;
        item = makeSticker(await invoke<string>("import_asset", { path }), at, length, projectRef.current?.stickers?.length || 0);
      }
    } catch (error) { report(error); return; }
    if (!item) return;
    const created = item;
    edit(project => { (project as unknown as Record<string, { id: string }[]>)[kind] = [...((project[kind] as { id: string }[] | undefined) || []), created]; });
    setHiddenTracks(value => ({ ...value, [kind]: false }));
    setCollapsedTracks(value => ({ ...value, [kind]: false }));
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    setSelectedEffects([{ kind, id: created.id }]);
    setSelectedEffectId(created.id);
    setPanel(({ screenMotions: "screen3d", cameraMotions: "camera", stickers: "sticker", redactions: "redaction", music: "sound", subtitles: "subtitle" } as const)[kind]);
  }
  function addZoom() {
    if (!project) return;
    const z: Zoom = {
      id: uid(),
      start: Math.min(time, Math.max(0, duration - 0.2)),
      duration: Math.min(3, Math.max(0.2, duration - time)),
      scale: 1.5,
      x: 0.5,
      y: 0.5,
      transition: 0.4,
      origin: "manual",
    };
    edit((p) => p.zooms.push(z));
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    setSelectedEffects([{kind:"zooms",id:z.id}]); effectAnchor.current = {kind:"zooms",id:z.id};
    setSelectedZoom(z.id);
    setPanel("motion");
    pause();
    setTimeout(() => seek(z.start + Math.min(z.transition, z.duration / 2)), 0);
  }
  function addMarker(at = time) {
    if (!project) return;
    const loc = locate(project, Math.max(0, Math.min(at, totalDuration(project) - 0.0001)));
    if (loc)
      edit((p) =>
        p.markers.push({
          id: uid(),
          sourceTime: loc.source,
          sourceId: loc.segment.sourceId,
          number: p.markers.length + 1,
        }),
      );
  }
  const markerBaseline = useRef<Project | null>(null);
  const [markerNames, setMarkerNames] = useState(() => localStorage.getItem("dogsc-marker-names") === "1");
  useEffect(() => { localStorage.setItem("dogsc-marker-names", markerNames ? "1" : "0"); }, [markerNames]);
  /** Ctrl+drag on the ruler: live moves, one undo step on release. */
  function moveMarker(id: string, outputTime: number, commit: boolean) {
    const current = projectRef.current;
    if (!current) return;
    if (!markerBaseline.current) markerBaseline.current = cloneProject(current);
    const next = cloneProject(current);
    const marker = next.markers.find(item => item.id === id);
    const loc = locate(next, Math.max(0, Math.min(outputTime, totalDuration(next) - 0.0001)));
    if (marker && loc) { marker.sourceTime = loc.source; marker.sourceId = loc.segment.sourceId; }
    projectRef.current = next; setProject(next); setDirty(true); dirtyRef.current = true;
    if (commit) {
      const baseline = markerBaseline.current;
      markerBaseline.current = null;
      if (baseline) { setHistory(h => [...h.slice(-49), baseline]); setFuture([]); }
    }
  }
  function canvasEdit(key: string, value: number | string) {
    edit((p) => {
      p.canvas = { ...p.canvas, [key]: value };
    });
  }
  function zoomEdit(key: string, value: number | string) {
    edit((p) => {
      const z = p.zooms.find((x) => x.id === selectedZoom);
      if (z) Object.assign(z, { [key]: value });
    });
    previewZoomTarget();
  }
  function previewZoomTarget() {
    if (playingRef.current) return;
    const z = projectRef.current?.zooms.find((x) => x.id === selectedZoom);
    if (z) seek(z.start + Math.min(z.transition, z.duration / 2));
  }
  async function pasteTimelineEffects(attributes: boolean) {
    const baseline = projectRef.current, copied = effectClipboard.current;
    if (!baseline || !copied || dragCommit.current) return;
    try {
      const pointer = clipboardPointer.current, viewport = timelineRef.current;
      const hovered = pointer && viewport?.contains(document.elementFromPoint(pointer.x, pointer.y));
      const at = clipboardInsertionTime(hovered ? pointer : null, viewport?.getBoundingClientRect() || null,
        viewport?.querySelector(".timeline-content")?.getBoundingClientRect().left ?? NaN, pps, totalDuration(baseline), timeRef.current);
      const result = attributes ? pasteEffectAttributes(baseline, copied, selectedEffects)
        : pasteEffects(baseline, copied, at, snap ? 7 / pps : 0);
      // Validate/authorize cross-project sticker paths before recording one undo.
      // Package autosave copies referenced images into the destination project.
      if (native && !attributes) {
        const paths = [...new Set(copied.items.filter(item => item.kind === "stickers").map(item => item.effect.sourcePath as string))];
        await Promise.all(paths.map(path => invoke("import_asset", {path})));
      }
      if (projectRef.current !== baseline || dragCommit.current) throw Error(t("粘贴期间时间轴已改变，请重新粘贴。"));
      edit(next => Object.assign(next, result.project));
      setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
      setSelectedEffects(result.selection); effectAnchor.current = result.selection[0] || null;
      const first = result.selection[0];
      if (first?.kind === "zooms") setSelectedZoom(first.id);
      else if (first) setSelectedEffectId(first.id);
      if (first) setPanel(({zooms:"motion",screenMotions:"screen3d",cameraMotions:"camera",stickers:"sticker",redactions:"redaction",music:"sound",subtitles:"subtitle"} as const)[first.kind]);
      pause();
      if ("time" in result && typeof result.time === "number") seek(result.time);
      setToast(attributes ? t("已粘贴 {count} 个效果的属性", { count: result.selection.length }) : t("已粘贴 {count} 个效果片段", { count: result.selection.length }));
    } catch (error) { report(error); }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.target as HTMLElement).closest?.(".material-sidebar")) return;
      // A drag owns a baseline until release; edits here would be overwritten by its next frame.
      if (dragCommit.current) { e.preventDefault(); return; }
      if (standalone === "region") return;
      if (materialConfirmation) {
        if (e.key === "Escape") { e.preventDefault(); materialConfirmation.resolve(false); setMaterialConfirmation(null); }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (standalone) {
          // Keep the standalone view mounted; native close runs the recording/save guards.
          if (native) void getCurrentWindow().close().catch(report);
        } else setModal(null);
        return;
      }
      if (modal || standalone || projectChooser || clipMenu || hubOpen) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") { e.preventDefault(); toggleViewerFullscreen(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "u") { e.preventDefault(); toggleMonitor(); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") { e.preventDefault(); setShowStats(value => !value); return; }
      const target = e.target as HTMLElement;
      if (target.closest("input,textarea,select,[contenteditable=true],[role=slider]")) return;
      const keyName = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && keyName === "a" && project?.segments.length) {
        if (selectionDomain === "mixed") { e.preventDefault(); setSelectedEffects(effectSelectionOrder(project)); setSelectedClips(project.segments.map(segment=>segment.id)); return; }
        if (selectionDomain === "effects") { e.preventDefault(); setSelectedEffects(effectSelectionOrder(project)); return; }
        e.preventDefault(); setSelectedClips(project.segments.map(segment => segment.id));
        setPrimarySelected(selected || project.segments[0].id); return;
      }
      if (e.code === "Space") {
        // Space always plays/pauses, even when a toolbar button kept focus after a click.
        e.preventDefault();
        if (e.repeat) return;
        void togglePlay();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && keyName === "s") {
        e.preventDefault();
        void saveProject();
      }
      if ((e.ctrlKey || e.metaKey) && keyName === "o") {
        e.preventDefault();
        void importVideo();
      }
      if ((e.ctrlKey || e.metaKey) && keyName === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      }
      if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey) split();
      if (e.key === "Delete") {
        e.preventDefault();
        removeSegment();
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && keyName === "c" && selectedEffects.length) {
        e.preventDefault();
        try {
          effectClipboard.current = copyEffects(projectRef.current!, selectedEffects);
          setToast(`已复制 ${effectClipboard.current.items.length} 个效果片段`);
        } catch (error) { report(error); }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && keyName === "v" && effectClipboard.current) {
        e.preventDefault();
        if (e.repeat) return;
        void pasteTimelineEffects(e.shiftKey);
        return;
      }
      // Holding M creates one bookmark, not one per key repeat.
      if (keyName === "m" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) addMarker();
      if (keyName === "t" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) { e.preventDefault(); addSubtitle(); }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        pause();
        seek(time - 1 / (project?.fps || 30));
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        pause();
        seek(time + 1 / (project?.fps || 30));
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [project, time, playing, history, future, selected, selectedClips, selectedEffects, selectionDomain, clipMenu, panel, zoom, modal, standalone, projectChooser, materialConfirmation, pps, snap, hubOpen]);
  async function openRecorder() {
    if (native && !standalone) {
      try {
        if (!recording) {
          const current = await workspace.refresh();
          if (!current.current) { projectChoiceIntent.current = "record"; setProjectChooser(true); return; }
        }
        if (!projectRef.current) setPreviewMode("live");
        await invoke("open_recorder_window");
      } catch (error) { report(error); }
      return;
    }
    setModal("recorder");
    if (!projectRef.current) setPreviewMode("live");
  }
  async function startRecording() {
    setRecorderError("");
    try {
      if (!native) {
        report(t("屏幕录制需要 Windows 桌面应用"));
        return;
      }
      if (!(await ensureProjectDirectory())) return;
      const { outputPath } = await invoke<{ outputPath: string }>("prepare_recording_project");
      setBusy(t("正在启动录制…"));
      await invoke("start_recording", {
        options: {
          ...capture.config,
          outputPath,
        },
      });
      setRecordStart(Date.now());
      setRecordTime(0);
      setRecording(true);
      setRecordPaused(false);
      if (!standalone) setModal(null);
      if (!standalone) setToast(t("录制已开始，Ctrl+Alt+M 可添加书签"));
    } catch (e) {
      setRecorderError(String(e));
      report(e);
    } finally {
      setBusy("");
    }
  }
  async function stopRecording() {
    setRecorderError("");
    try {
      setBusy(t("正在完成录制文件…"));
      const result = await invoke<Project | string>("stop_recording");
      setRecording(false);
      if (standalone === "recorder") {
        closeAllowed.current = true;
        await getCurrentWindow().close();
        return;
      }
      setModal(null);
      // The recording-complete event owns append, including main-window stops.
      void result;
    } catch (e) {
      setRecorderError(String(e));
      report(e);
    } finally {
      setBusy("");
    }
  }
  function previewError(): Promise<boolean> {
    const request = activeMediaRequest.current;
    if (!request || !isCurrentPreviewRequest(request, activeMediaRequest.current, projectRef.current)
      || videoRef.current?.currentSrc !== request.url) return Promise.resolve(false);
    if (recoveringPreview.current?.request === request) return recoveringPreview.current.promise;
    if (!native) {
      if (!request.signal) report(t("视频预览无法加载。请确认素材文件存在且可以解码。"));
      return Promise.resolve(false);
    }
    const promise = recoverMediaPreview.current(request, () => activeMediaRequest.current, () => projectRef.current,
      proxyUrl => {
        mediaUrls.current.set(request.sourcePath, proxyUrl);
        syncVideo(request.target, request.play && playingRef.current, request.signal);
      }, error => { if (!request.signal) report(t("无法生成预览：{error}", { error: translateMessage(String(error)) })); });
    recoveringPreview.current = {request, promise};
    return promise;
  }
  const ratio = project ? resolveCanvasRatio(project.canvas, project.width, project.height) : 16 / 9;
  previewRatio.current = ratio;
  const format = project ? projectFormat(project) : null;
  const exportFps = format?.fps ?? 30;
  const exportDimensions = format ? formatExportDimensions(format, exportScale) : { width: 1920, height: 1080 };
  const outputProject = useMemo(() => withoutDisabledTracks(project), [project]);
  const evaluate = useMemo(
    () => (outputProject ? createSceneEvaluator(outputProject) : null),
    [outputProject],
  );
  const sceneTime = Math.min(previewTime, Math.max(0, duration - 0.00001));
  const scene = evaluate?.(sceneTime) || null;
  // Tilt-while-moving uses the same three samples as the export rasterizer.
  const cursorTilt = project?.cursor?.tilt || 0;
  const cursorRotation = cursorTilt && evaluate && scene?.pointer
    ? cursorTiltDegrees(scene.pointer, evaluate(Math.max(0, sceneTime - TILT_PROFILE.window))?.pointer, evaluate(Math.max(0, sceneTime - 2 * TILT_PROFILE.window))?.pointer, cursorTilt)
    : 0;
  const activeProject = useMemo(() => outputProject && locate(outputProject, previewTime) ? sourceProject(outputProject, locate(outputProject, previewTime)!.segment) : outputProject, [outputProject, scene?.sourceId, scene?.segmentId]);
  const activeSegment = project?.segments.find(segment => segment.id === scene?.segmentId);
  const mediaLayout = project && activeSegment ? segmentLayout(project, activeSegment) : null;
  const scale = scene?.scale || 1;
  const canvasWidth = Math.min(previewSize.width, previewSize.height * ratio),
    canvasHeight = canvasWidth / ratio,
    previewScale = canvasHeight / 1080;
  const crop = project?.canvas.crop || { x: 0, y: 0, width: 1, height: 1 };
  const canvasBackground = project?.canvas.background.startsWith("image:")
    ? `url("${convertFileSrc(project.canvas.background.slice(6))}") center / cover`
    : project?.canvas.background;
  // Same rule as export: blur relative to a 1080-pixel short edge, applied to an
  // enlarged layer so the edges keep image content.
  const backgroundBlurPx = project?.canvas.background.startsWith("image:")
    ? Math.max(0, Math.min(96, project.canvas.backgroundBlur || 0)) * Math.min(canvasWidth, canvasHeight) / 1080
    : 0;
  const contentFactor = project
    ? Math.min(
        (canvasWidth - 2 * project.canvas.padding * previewScale) /
          (project.width * crop.width),
        (canvasHeight - 2 * project.canvas.padding * previewScale) /
          (project.height * crop.height),
      ) * (project.canvas.scale || 1)
    : 1;
  const layout = project
    ? canvasLayout(project, canvasWidth, canvasHeight)
    : null;
  const contentWidth = layout?.width || 0,
    contentHeight = layout?.height || 0;
  const videoStyle = {
    borderRadius: `${(project?.canvas.cornerRadius || 0) * previewScale}px`,
    boxShadow: [`0 0 0 ${(project?.canvas.borderWidth || 0) * previewScale}px ${project?.canvas.borderColor || "#fff"}`,
      ...(project?.canvas.shadow ? [`0 ${8 * previewScale}px ${(project.canvas.shadow * 2 / 3) * previewScale}px ${(project.canvas.borderWidth || 0) * previewScale}px #00000059`] : [])].join(", "),
    transform: "",
    transformOrigin: "0 0",
  };
  if (scene)
    videoStyle.transform = screenTransform(
      scene.effects.screen.corners,
      contentWidth,
      contentHeight,
    );
  const zoomStyle = {
    transform: `translate(${(0.5 - scale * (scene?.focusX ?? 0.5)) * 100}%, ${(0.5 - scale * (scene?.focusY ?? 0.5)) * 100}%) scale(${scale})`,
    transformOrigin: "0 0",
  };
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = Math.min(1, scene?.effects.systemGain ?? 1);
      videoRef.current.muted = muted;
    }
  }, [scene?.effects.systemGain, muted]);
  const capturePreview = () => {
    const v = videoRef.current;
    if (!v || v.readyState < 2) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = (640 * v.videoHeight) / v.videoWidth;
      canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height);
      setPreviewFrame(canvas.toDataURL("image/jpeg", 0.8));
    } catch {}
  };
  async function beginExport() {
    if (!project) return;
    try {
      if (!native) {
        report(t("请在 Windows 桌面应用中导出视频"));
        return;
      }
      const path =
        exportPath ||
        (await save({
          defaultPath: `${project.name}-${exportFps}fps.${audioOnly ? "m4a" : "mp4"}`,
          filters: [
            {
              name: audioOnly ? t("M4A 音频") : t("MP4 视频"),
              extensions: [audioOnly ? "m4a" : "mp4"],
            },
          ],
        }));
      if (!path) return;
      setExportPath(path);
      setExportProgress(0);
      setExportMessage(t("正在准备编码器…"));
      setExportDone(false);
      setExporting(true);
      const { width, height } = formatExportDimensions(projectFormat(project), exportScale);
      const rendered = withoutDisabledTracks(project);
      const exported = audioOnly ? rendered : await withSubtitleTrack(rendered, width, height);
      await invoke("export_project", {
        project: exported,
        options: { outputPath: path, width, height, fps: exportFps, audioOnly },
      });
      setExportProgress(1);
      setExporting(false);
      setExportDone(true);
      setExportMessage(t("导出完成"));
    } catch (e) {
      setExporting(false);
      report(e);
      setExportMessage(String(e));
    }
  }
  async function cancelExport() {
    try {
      await invoke("cancel_export");
      setExporting(false);
      setExportMessage(t("已取消导出"));
    } catch (e) {
      report(e);
    }
  }
  function rulerSeek(e: React.MouseEvent<HTMLElement>) {
    if (!project || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    pause();
    seek((e.clientX - rect.left) / pps);
  }
  function reorderSegment(id: string, toIndex: number) {
    const p = projectRef.current;
    if (!p || p.segments.findIndex(s => s.id === id) === toIndex) return;
    setPreviewMode("timeline"); setSelected(id);
    if (native) { void nativeEdit({ type: "reorder", segmentId: id, toIndex }); return; }
    edit(next => {
      const from = next.segments.findIndex(s => s.id === id);
      if (from < 0) return;
      const [segment] = next.segments.splice(from, 1); next.segments.splice(toIndex, 0, segment);
    });
    pause();
    const current = projectRef.current!;
    seek(current.segments.slice(0, toIndex).reduce((sum, s) => sum + s.sourceDuration / s.playbackRate, 0));
  }
  /** Alt+drag on the video track: copies of the clips are inserted at the drop point. */
  function duplicateSegments(ids: string[], insertionTime: number) {
    const baseline = projectRef.current;
    if (!baseline) return;
    const sources = baseline.segments.filter(segment => ids.includes(segment.id));
    if (!sources.length) return;
    const target = libraryInsertion(baseline.segments, insertionTime);
    const appended = cloneProject(baseline);
    const copies = sources.map(segment => ({ ...structuredClone(segment), id: uid() }));
    appended.segments.push(...copies);
    const next = moveAppendedSegments(appended, baseline.segments.map(segment => segment.id), target.beforeSegmentId);
    edit(p => Object.assign(p, next));
    setSelectionDomain("clips"); setSelectedEffects([]); setSelectedClips(copies.map(copy => copy.id));
    setPrimarySelected(copies[0].id);
    pause(); setPreviewMode("timeline");
    seek(target.time);
    setToast(t("已复制 {count} 个片段", { count: copies.length }));
  }
  function reorderSegments(ids: string[], toIndex: number) {
    const baseline = projectRef.current;
    if (!baseline) return;
    const next = reorderTimelineSegments(baseline, ids, toIndex);
    if (next.segments.every((segment,index) => segment.id === baseline.segments[index]?.id)) return;
    edit(p => Object.assign(p, reorderTimelineSegments(p, ids, toIndex)));
    setSelectionDomain("clips"); setSelectedEffects([]); setSelectedClips(ids);
    setPrimarySelected(ids.includes(selected) ? selected : ids[0]);
    pause(); setPreviewMode("timeline");
    seek(next.segments.slice(0,toIndex).reduce((sum,s) => sum + s.sourceDuration / s.playbackRate,0));
  }
  function beginEffectDrag(
    e: React.PointerEvent,
    kind: EffectKind,
    id: string,
    edge: "move" | "start" | "end" = "move",
  ) {
    if (!projectRef.current || e.button !== 0) return;
    e.stopPropagation();
    effectDragClick.current = false;
    if (edge === "move" && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    e.preventDefault();
    pause();
    // Alt+drag duplicates: copies are created first and the copies move; the
    // original project is the undo step (and is restored if nothing moved).
    const original = cloneProject(projectRef.current);
    const baseline = cloneProject(projectRef.current);
    const selectedGroup = edge === "move" && selectedEffects.some(value => value.kind === kind && value.id === id)
      ? selectedEffects : [{kind,id}];
    // Copies are prepared up front; whether the drag moves or copies follows the
    // Alt key throughout the drag (its state on release decides).
    const copyBase = cloneProject(projectRef.current);
    let copyId = id;
    const copyGroup: EffectSelection[] = edge !== "move" ? [] : selectedGroup.flatMap(value => {
      const list = (copyBase as unknown as Record<string, { id: string }[] | undefined>)[value.kind];
      const source = list?.find(x => x.id === value.id);
      if (!list || !source) return [];
      const copy = { ...structuredClone(source), id: uid() };
      list.push(copy);
      if (value.kind === kind && value.id === id) copyId = copy.id;
      return [{ kind: value.kind, id: copy.id }];
    });
    let duplicate = edge === "move" && e.altKey;
    let group: EffectSelection[] = duplicate ? copyGroup : selectedGroup;
    const item = baseline[kind]?.find((x) => x.id === id);
    if (!item) return;
    const bounds = e.currentTarget
      .closest(".effect-track")
      ?.getBoundingClientRect();
    if (!bounds) return;
    const finishDrag = beginDragTransaction();
    const startX = e.clientX,
      total = totalDuration(baseline),
      threshold = 8 / pps;
    let changed = false;
    const candidates = [
      0,
      total,
      timeRef.current,
      ...(baseline[kind] || [])
        .filter((x) => !group.some(value => value.kind === kind && value.id === x.id))
        .flatMap((x) => [x.start, x.start + x.duration]),
    ];
    function snapValue(value: number, otherEdge?: number) {
      if (!snap) return { value, guide: null as number | null };
      let delta = Infinity,
        guide: number | null = null;
      for (const point of candidates) {
        for (const check of otherEdge === undefined
          ? [value]
          : [value, otherEdge]) {
          if (
            Math.abs(point - check) < Math.abs(delta) &&
            Math.abs(point - check) <= threshold
          ) {
            delta = point - check;
            guide = point;
          }
        }
      }
      return guide === null
        ? { value: Math.round(value * baseline.fps) / baseline.fps, guide }
        : { value: value + delta, guide };
    }
    // Pointer events can outpace the display; apply at most one per frame.
    let pendingMove: PointerEvent | null = null, moveFrame = 0;
    const move = (event: PointerEvent) => {
      pendingMove = event;
      if (!moveFrame) moveFrame = requestAnimationFrame(() => { moveFrame = 0; if (pendingMove) applyMove(pendingMove); pendingMove = null; });
    };
    const applyMove = (event: PointerEvent) => {
      const copying = edge === "move" && event.altKey;
      const modeChanged = copying !== duplicate;
      duplicate = copying;
      group = copying ? copyGroup : selectedGroup;
      const delta = (event.clientX - startX) / pps,
        next = cloneProject(copying ? copyBase : baseline),
        target = next[kind]?.find((x) => x.id === (copying ? copyId : id));
      if (!target) return;
      if (!changed && Math.abs(event.clientX - startX) <= 2 && !modeChanged) return;
      if (!changed || modeChanged) { setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected(""); setSelectedEffects(group); setPreviewMode("timeline"); setEffectGesture({items:group,edge}); }
      changed = true;
      if (edge === "move") {
        const snapped = snapValue(
          item.start + delta,
          item.start + item.duration + delta,
        );
        const actual = moveSelectedEffects(next, group, snapped.value - item.start, total);
        setSnapGuide(Math.abs(actual - (snapped.value - item.start)) < 1e-6 ? snapped.guide : null);
      } else if (edge === "start") {
        const snapped = snapValue(item.start + delta),
          end = item.start + item.duration;
        target.start = Math.max(0, Math.min(end - 0.05, snapped.value));
        target.duration = end - target.start;
        setSnapGuide(snapped.guide);
      } else {
        const snapped = snapValue(item.start + item.duration + delta);
        target.duration = Math.max(
          0.05,
          Math.min(total - item.start, snapped.value - item.start),
        );
        setSnapGuide(snapped.guide);
      }
      projectRef.current = next;
      setProject(next);
    };
    const up = (event: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
      if (moveFrame) { cancelAnimationFrame(moveFrame); moveFrame = 0; }
      if (pendingMove && event.type === "pointerup") applyMove(pendingMove);
      pendingMove = null;
      finishDrag();
      setSnapGuide(null);
      setEffectGesture(null);
      if (event.type === "pointercancel" || event.type === "blur") { projectRef.current = original; setProject(original); effectDragClick.current = changed; return; }
      if (changed) {
        effectDragClick.current = true;
        if (duplicate) setToast(t("已复制 {count} 个片段", { count: group.length }));
        setHistory((h) => [...h.slice(-49), original]);
        setFuture([]);
        setDirty(true);
        dirtyRef.current = true;
      } else {
        projectRef.current = original;
        setProject(original);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", up, { once: true });
    window.addEventListener("blur", up, { once: true });
  }
  function beginDragTransaction() {
    hoverPreview.cancel();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    dragCommit.current = pending;
    return () => { if (dragCommit.current === pending) dragCommit.current = null; release(); };
  }
  function beginTrim(e: React.PointerEvent, id: string, edge: "start" | "end") {
    if (!projectRef.current || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    pause();
    const baseline = cloneProject(projectRef.current),
      segment = baseline.segments.find((s) => s.id === id);
    if (!segment) return;
    const track = e.currentTarget.closest(".video-track");
    if (!track) return;
    const finishDrag = beginDragTransaction();
    setSelected(id);
    setPreviewMode("timeline");
    setTrimFeedback({ id, edge, start: segment.sourceStart, end: segment.sourceStart + segment.sourceDuration });
    const startX = e.clientX;
    const startTime = timeRef.current;
    const clipOffset = baseline.segments.slice(0, baseline.segments.findIndex(s => s.id === id)).reduce((sum, s) => sum + s.sourceDuration / s.playbackRate, 0);
    const initialScroll = timelineRef.current?.scrollLeft || 0;
    let sourceStart = segment.sourceStart,
      sourceEnd = sourceStart + segment.sourceDuration,
      changed = false;
    const applyMove = (event: PointerEvent) => {
      const delta =
        ((event.clientX - startX + (timelineRef.current?.scrollLeft || 0) - initialScroll) / pps) *
        segment.playbackRate;
      if (!changed && Math.abs(event.clientX - startX) <= 2) return;
      changed = true;
      if (edge === "start")
        sourceStart = Math.max(
          0,
          Math.min(
            segment.sourceStart + segment.sourceDuration - 0.05,
            segment.sourceStart + delta,
          ),
        );
      else
        sourceEnd = Math.max(
          segment.sourceStart + 0.05,
          Math.min(
            resolveSource(baseline, segment).duration,
            segment.sourceStart + segment.sourceDuration + delta,
          ),
        );
      setTrimFeedback({ id, edge, start: sourceStart, end: sourceEnd });
      const next = trimTimelineSegment(baseline, id, sourceStart, sourceEnd),
        s = next.segments.find((s) => s.id === id)!;
      projectRef.current = next;
      setProject(next);
      seek(edge === "start" ? clipOffset : Math.max(clipOffset, clipOffset + s.sourceDuration / s.playbackRate - 1 / (baseline.fps || 30)));
    };
    // Pointer events arrive faster than frames; one trim per animation frame is enough.
    let moveFrame = 0, pendingMove: PointerEvent | null = null;
    const move = (event: PointerEvent) => {
      pendingMove = event;
      if (!moveFrame) moveFrame = requestAnimationFrame(() => { moveFrame = 0; const latest = pendingMove; pendingMove = null; if (latest) applyMove(latest); });
    };
    const up = async (event: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
      cancelAnimationFrame(moveFrame); moveFrame = 0;
      if (event.type === "pointerup" && pendingMove) { const latest = pendingMove; pendingMove = null; applyMove(latest); }
      pendingMove = null;
      setTrimFeedback(null);
      if (event.type !== "pointerup") {
        projectRef.current = baseline; setProject(baseline); seek(startTime); finishDrag(); return;
      }
      if (!changed) { finishDrag(); return; }
      try {
        if (native) {
          const updated = await invoke<Project>("edit_project", {
            project: baseline,
            action: { type: "trim", segmentId: id, sourceStart, sourceEnd },
          });
          setProject(updated);
          projectRef.current = updated;
        }
        setHistory((h) => [...h.slice(-49), baseline]);
        setFuture([]);
        setSelected(id);
        setDirty(true);
        dirtyRef.current = true;
        seek(Math.min(timeRef.current, totalDuration(projectRef.current)));
      } catch (error) {
        setProject(baseline);
        projectRef.current = baseline;
        report(error);
      } finally { finishDrag(); }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", up, { once: true });
    window.addEventListener("blur", up, { once: true });
  }
  const title =
    tools.find((t) => t.id === panel)?.name ||
    (
      {
        screen3d: t("运镜 · 屏幕 3D"),
        sticker: t("贴图"),
        redaction: t("聚焦柔化"),
      } as Record<string, string>
    )[panel];
  const [trackOrder, setTrackOrder] = useState(() => loadTrackOrder());
  const trackPositionsBefore = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    const before = trackPositionsBefore.current;
    trackPositionsBefore.current = null;
    if (before) animateTrackOrder(document.querySelector(".timeline-body") || document, before);
  }, [trackOrder]);
  useEffect(() => { saveTrackOrder(trackOrder); }, [trackOrder]);
  // Stable identities so memoized children (effect tracks, inspectors) skip re-rendering on every playback frame.
  const stableReport = useStableCallback(report);
  const stableOpenRecorder = useStableCallback(openRecorder);
  const stableSelectTimelineEffect = useStableCallback(selectTimelineEffect);
  const stableBeginEffectDrag = useStableCallback(beginEffectDrag);
  const stableRulerSeek = useStableCallback(rulerSeek);
  const currentTime = useCallback(() => timeRef.current, []);
  const effectTracks = useMemo(() => {
    const disabled = disabledTracks(project);
    return buildEffectTracks(project, collapsedTracks, trackOrder)
      .filter(track => !hiddenTracks[track.kind])
      .map(track => ({ ...track, disabled: disabled.includes(track.kind) }));
  }, [project, collapsedTracks, hiddenTracks, trackOrder]);
  const markerRows = useMemo(() => recordingMarkerRows(project), [project]);
  useEffect(() => {
    const timeline = timelineRef.current,
      labels = trackLabelsRef.current;
    if (!timeline || !labels) return;
    const align = () => {
      // Reserve the horizontal scrollbar's height in the label pane too.
      labels.style.paddingBottom = `${Math.max(0, timeline.offsetHeight - timeline.clientHeight)}px`;
      synchronizeTrackScroll(timeline);
    };
    const observer = new ResizeObserver(align);
    observer.observe(timeline);
    const frame = requestAnimationFrame(align);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [effectTracks, timelineScale]);
  function selectTimelineEffect(kind: EffectKind, item: TrackEffect, event?: React.MouseEvent) {
    if (effectDragClick.current) { effectDragClick.current = false; return; }
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    const result = selectTimelineEffects(effectSelectionOrder(project!), selectedEffects, effectAnchor.current, {kind,id:item.id}, !!(event?.ctrlKey || event?.metaKey), !!event?.shiftKey);
    setSelectedEffects(result.effects); effectAnchor.current = result.anchor;
    if (kind === "zooms") {
      setSelectedZoom(item.id);
      setPanel("motion");
    } else {
      setSelectedEffectId(item.id);
      setPanel(
        (
          {
            screenMotions: "screen3d",
            cameraMotions: "camera",
            stickers: "sticker",
            redactions: "redaction",
            music: "sound",
            subtitles: "subtitle",
          } as const
        )[kind],
      );
    }
    pause();
    seek(item.start + Math.min(item.transition || 0, item.duration / 2));
  }
  useEffect(() => {
    if (modal !== "export" || !project || !native) return;
    let active = true;
    setCompositePreview("");
    setCompositeError("");
    setCompositeLoading(true);
    const width = Math.max(2, Math.round(Math.min(640, 360 * ratio) / 2) * 2),
      height = Math.max(2, Math.round(width / ratio / 2) * 2);
    invoke<string>("render_project_preview", {
      project: withoutDisabledTracks(project),
      time: Math.min(
        timeRef.current,
        Math.max(0, totalDuration(project) - 0.001),
      ),
      width,
      height,
    })
      .then((path) => {
        if (active) setCompositePreview(convertFileSrc(path));
      })
      .catch((e) => {
        if (active) setCompositeError(String(e));
      })
      .finally(() => {
        if (active) setCompositeLoading(false);
      });
    return () => {
      active = false;
    };
  }, [modal, project]);
  const ticks = useMemo(
    () => rulerTicks(extent, pps),
    [extent, pps],
  );
  // ---- Editor frame: layout, menus, status bar, settings, updates and guide ----
  const [editorLayout, setEditorLayout] = useState<EditorLayout>(loadLayout);
  const updateLayout = useCallback((next: EditorLayout) => { setEditorLayout(next); saveLayout(next); }, []);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("general");
  const [supportOpen, setSupportOpen] = useState(false);
  const [languagePref, setLanguagePref] = useState<LanguagePreference>(languagePreference);
  const [guide, setGuide] = useState<null | "first" | "replay">(() => !standalone && !onboardingCompleted() ? "first" : null);
  const [updateState, setUpdateState] = useState<UpdateState>(() => ({ checking: false, automatic: loadUpdatePreferences().automatic }));
  const openSettings = (tab: SettingsTab = "general") => { setSettingsTab(tab); setModal("settings"); };
  const openExport = () => {
    if (!project) return;
    pause();
    capturePreview();
    setExportDone(false);
    setModal("export");
  };
  const openUrl = (url: string) => {
    if (native) void invoke("plugin:opener|open_url", { url }).catch(report);
    else window.open(url, "_blank", "noopener,noreferrer");
  };
  const changeLanguage = (value: LanguagePreference) => { setLanguagePreference(value); setLanguagePref(value); };
  const toggleRegion = (region: OptionalRegion) => updateLayout({ ...editorLayout, visible: { ...editorLayout.visible, [region]: !editorLayout.visible[region] } });
  const startGuide = () => { setModal(null); setPresetOpen(false); setGuide("replay"); };
  const copySelectedEffects = () => {
    if (!selectedEffects.length || !projectRef.current) return;
    try {
      effectClipboard.current = copyEffects(projectRef.current, selectedEffects);
      setToast(t("已复制 {count} 个效果片段", { count: effectClipboard.current.items.length }));
    } catch (error) { report(error); }
  };
  const runUpdateCheck = useCallback(async (manual: boolean) => {
    setUpdateState(state => ({ ...state, checking: true, error: undefined }));
    try {
      const result = await checkForUpdates();
      saveUpdatePreferences({ ...loadUpdatePreferences(), lastCheck: result.checkedAt });
      setUpdateState(state => ({ ...state, checking: false, result }));
      if (!manual && result.status === "available") setToast(t("发现 DogSC 新版本 {version}，可在「帮助 › 检查更新」中下载。", { version: result.release.version }));
    } catch (error) {
      const message = translateMessage(error instanceof Error ? error.message : String(error));
      setUpdateState(state => ({ ...state, checking: false, error: manual ? (/fetch|network/i.test(message) ? t("无法连接 GitHub，请检查网络后重试。") : message) : undefined }));
    }
  }, []);
  useEffect(() => {
    if (!native || standalone || !automaticCheckDue(loadUpdatePreferences())) return;
    const timer = setTimeout(() => void runUpdateCheck(false), 8000);
    return () => clearTimeout(timer);
  }, [native, standalone, runUpdateCheck]);
  const presetItems = [
    { id: "minimal", name: t("简洁画面") },
    { id: "warm", name: t("暖色演示") },
    { id: "dark", name: t("深色工作台") },
    { id: "save", name: t("保存当前预设") },
    { id: "saved", name: t("应用我的预设") },
  ];
  const menus: MenuDefinition[] = [
    { id: "file", label: t("文件"), items: [
      { id: "project", label: t("返回项目列表…"), disabled: recording, onSelect: () => setHubOpen(true) },
      { id: "folder", label: t("打开工程文件夹"), onSelect: () => void openProject() },
      { id: "import", label: t("导入视频…"), shortcut: "Ctrl+O", onSelect: () => void importVideo() },
      { type: "separator", id: "file-1" },
      { id: "save", label: t("保存项目"), shortcut: "Ctrl+S", disabled: !project, onSelect: () => void saveProject() },
      { id: "export", label: t("导出成片…"), disabled: !project, onSelect: openExport },
      { type: "separator", id: "file-2" },
      { id: "settings", label: t("设置…"), onSelect: () => openSettings("general") },
    ] },
    { id: "edit", label: t("编辑"), items: [
      { id: "undo", label: t("撤销"), shortcut: "Ctrl+Z", disabled: !history.length, onSelect: undo },
      { id: "redo", label: t("重做"), shortcut: "Ctrl+Shift+Z", disabled: !future.length, onSelect: redo },
      { type: "separator", id: "edit-1" },
      { id: "split", label: t("分割片段"), shortcut: "S", disabled: duration <= 0, onSelect: split },
      { id: "delete", label: t("删除所选"), shortcut: "Delete", disabled: selectionDomain === "effects" ? !selectedEffects.length : !selected, onSelect: removeSegment },
      { id: "marker", label: t("添加书签"), shortcut: "M", disabled: duration <= 0, onSelect: addMarker },
      { id: "zoom", label: t("在播放头添加缩放运镜"), disabled: !project || duration <= 0, onSelect: () => { addZoom(); setPanel("motion"); } },
      { type: "separator", id: "edit-2" },
      { id: "copy", label: t("复制所选效果"), shortcut: "Ctrl+C", disabled: !selectedEffects.length, onSelect: copySelectedEffects },
      { id: "paste", label: t("粘贴效果"), shortcut: "Ctrl+V", disabled: !effectClipboard.current, onSelect: () => void pasteTimelineEffects(false) },
      { id: "paste-attributes", label: t("粘贴效果属性"), shortcut: "Ctrl+Shift+V", disabled: !effectClipboard.current || !selectedEffects.length, onSelect: () => void pasteTimelineEffects(true) },
      { type: "separator", id: "edit-3" },
      { type: "submenu", id: "presets", label: t("场景预设"), disabled: !project, items: presetItems.map(item => ({ id: item.id, label: t(item.name), onSelect: () => applyPreset(item.id) })) },
    ] },
    { id: "view", label: t("视图"), items: [
      ...OPTIONAL_REGIONS.map(region => ({ id: region, label: t(REGION_LABELS[region]), checked: editorLayout.visible[region], onSelect: () => toggleRegion(region) })),
      { id: "reset-layout", label: t("重置布局"), onSelect: () => updateLayout(DEFAULT_LAYOUT) },
      { type: "separator", id: "view-1" },
      { id: "live", label: t("实时监看"), checked: showLive, onSelect: () => { pause(); setPreviewMode("live"); } },
      { id: "timeline-preview", label: t("时间轴预览"), checked: !showLive, disabled: duration <= 0, onSelect: () => setPreviewMode("timeline") },
      { id: "fullscreen", label: t("全屏预览"), shortcut: "Ctrl+F", checked: viewerFullscreen, onSelect: toggleViewerFullscreen },
      { id: "monitor", label: t("监视器模式"), shortcut: "Ctrl+U", checked: !!monitorRect || monitorOpen, onSelect: toggleMonitor },
      { type: "separator", id: "view-2" },
      { type: "submenu", id: "theme", label: t("外观"), items: ([["system", t("跟随系统")], ["light", t("浅色")], ["dark", t("深色")]] as const).map(([value, label]) => ({ id: value, label: t(label), checked: theme === value, onSelect: () => setTheme(value) })) },
      { type: "submenu", id: "language", label: t("语言"), items: ([["system", t("跟随系统")], ["zh", t("简体中文")], ["en", "English"]] as const).map(([value, label]) => ({ id: value, label, checked: languagePref === value, onSelect: () => changeLanguage(value) })) },
    ] },
    { id: "record", label: t("录制"), items: [
      { id: "record", label: recording ? t("录制控制") : t("开始录制"), onSelect: () => void openRecorder() },
      { id: "memo", label: t("录制备忘录"), onSelect: () => { if (native) void invoke("open_memo_window").catch(report); else setModal("memo"); } },
      { id: "recording-marker", label: t("添加录制标记"), shortcut: "Ctrl+Alt+M", disabled: !recording, onSelect: () => void recordingMarker() },
    ] },
    { id: "help", label: t("帮助"), items: [
      { id: "guide", label: t("首次使用引导…"), disabled: recording, onSelect: startGuide },
      { id: "shortcuts", label: t("快捷键速查"), onSelect: () => openSettings("shortcuts") },
      { type: "separator", id: "help-1" },
      { id: "update", label: t("检查更新…"), disabled: !native, onSelect: () => { openSettings("about"); void runUpdateCheck(true); } },
      { id: "feedback", label: t("反馈问题"), onSelect: () => openUrl(ISSUES_URL) },
      { id: "diagnostics", label: t("录制诊断报告…"), disabled: !native, onSelect: () => { void invoke("open_recording_diagnostics").catch(report); } },
      { id: "source", label: t("源码仓库"), onSelect: () => openUrl(REPOSITORY_URL) },
      { id: "support", label: t("请杯咖啡"), onSelect: () => setSupportOpen(true) },
      { type: "separator", id: "help-2" },
      { id: "about", label: t("关于 DogSC"), onSelect: () => openSettings("about") },
    ] },
  ];
  const selectedClipIndex = project?.segments.findIndex((s) => s.id === selected) ?? -1;
  const statusStart: StatusItem[] = [
    ...(recording ? [{ id: "recording", tone: "recording" as const, content: <><span className="status-dot" />{recordPaused ? t("录制已暂停") : t("正在录制")} {timecode(recordTime)}</> }] : []),
    ...(persistence.status ? [{ id: "save", content: translateMessage(persistence.status), title: projectPath }] : []),
    { id: "selection", content: currentSegment && selectedClipIndex >= 0
      ? t("片段 {n} · 源 {start} — {end}", { n: selectedClipIndex + 1, start: timecode(currentSegment.sourceStart), end: timecode(currentSegment.sourceStart + currentSegment.sourceDuration) })
      : t("准备就绪") },
    { id: "hint", tone: "muted", content: selectionDomain === "mixed"
      ? t("已选 {clips} 段视频 / {effects} 个效果 · Delete 删除", { clips: selectedClipIds.length, effects: selectedEffects.length })
      : selectionDomain === "effects"
        ? t("已选 {count} 个效果 · 空白处拖动框选", { count: selectedEffects.length })
        : selectedClipIds.length > 1 ? t("已选 {count} 段 · 空白处框选 · Alt+滚轮缩放", { count: selectedClipIds.length }) : t("空白处框选 · Alt+滚轮缩放") },
  ];
  const statusEnd: StatusItem[] = [
    ...(project ? [{ id: "format", content: `${project.width} × ${project.height} · ${project.fps} fps` }] : []),
    { id: "engine", tone: native && !capabilities.ffmpegAvailable ? "warning" : "muted", content: native ? (capabilities.ffmpegAvailable ? t("媒体引擎就绪") : t("媒体引擎检查中")) : t("浏览器界面预览") },
    ...(updateState.result?.status === "available" ? [{ id: "update", tone: "warning" as const, content: <button type="button" className="status-link" onClick={() => openSettings("about")}>{t("新版本 {version}", { version: updateState.result.release.version })}</button> }] : []),
    { id: "version", tone: "muted", content: `${APP_EDITION} ${APP_VERSION}` },
  ];
  const mainVideoHandlers = {
    onLoadedMetadata: () => {
      if (restoredTime.current != null) { seek(restoredTime.current); restoredTime.current = null; }
      else completeMediaLoad();
    },
    onEnded: onVideoTime,
    onPlaying: () => setVideoRunning(playingRef.current && !pendingMedia.current),
    onWaiting: () => setVideoRunning(false),
    onSeeking: () => setVideoRunning(false),
    onSeeked: () => { setVideoRunning(playingRef.current && !pendingMedia.current && !videoRef.current?.paused); },
    onError: previewError,
  };
  // The composite is rendered by the viewer and, as a muted copy, by the floating monitor.
  const renderComposite = (mirror: boolean) => !project || !url ? null : (
                <div
                  className="canvas-fit"
                  style={{
                    aspectRatio: ratio,
                    width: canvasWidth,
                    height: canvasHeight,
                  }}
                >
                  <div
                    className="video-canvas"
                    style={{ background: backgroundBlurPx > 0 ? undefined : canvasBackground }}
                  >
                  {backgroundBlurPx > 0 && <div className="canvas-background-media" aria-hidden="true"
                    style={{ inset: -Math.ceil(backgroundBlurPx * 3), background: canvasBackground, filter: `blur(${backgroundBlurPx.toFixed(2)}px)` }} />}
                    <div
                      className="video-clip"
                      style={{
                        ...videoStyle,
                        width: contentWidth,
                        height: contentHeight,
                        left: layout?.left,
                        top: layout?.top,
                        opacity: scene?.effects.screen.opacity ?? 1,
                        border: 0,
                      }}
                    >
                      <div className="screen-content" style={zoomStyle}>
                        <div
                          className="source-frame"
                          style={{
                            width: contentWidth / crop.width,
                            height: contentHeight / crop.height,
                            left: (-crop.x * contentWidth) / crop.width,
                            top: (-crop.y * contentHeight) / crop.height,
                          }}
                        >
                          <video
                            ref={mirror ? mirrorVideoRef : videoRef}
                            src={url}
                            muted={mirror || undefined}
                            style={mediaLayout ? {left:`${mediaLayout.left / project.width * 100}%`,top:`${mediaLayout.top / project.height * 100}%`,width:`${mediaLayout.width / project.width * 100}%`,height:`${mediaLayout.height / project.height * 100}%`} : undefined}
                            preload="auto"
                            playsInline
                            {...(mirror ? {} : mainVideoHandlers)}
                          />
                          <SourceEffects
                            project={activeProject || project}
                            scene={scene}
                            sourceVideo={mirror ? mirrorVideoRef : videoRef}
                            sourceScale={contentFactor}
                            cursorRotation={cursorRotation}
                          />
                        </div>
                        <FocusOverlay
                          scene={scene}
                          width={contentWidth}
                          height={contentHeight}
                        />
                      </div>
                      {project.canvas.frameStyle &&
                        project.canvas.frameStyle !== "none" && (
                          <div
                            className={`window-frame ${project.canvas.frameStyle}`}
                            style={{
                              fontSize: 14 * previewScale,
                              height: project.canvas.frameStyle.startsWith(
                                "device",
                              )
                                ? undefined
                                : 24 * previewScale,
                            }}
                          >
                            <i />
                            <i />
                            <i />
                            <span>{project.name}</span>
                          </div>
                        )}
                    </div>
                    <CanvasLayers
                      project={activeProject || project}
                      scene={scene}
                      playing={playing && videoRunning}
                      onError={report}
                      silent={mirror}
                    />
                    <SubtitleLayer project={outputProject || project} time={time} width={canvasWidth} height={canvasHeight}
                      interactive={!mirror && !playing} selectedId={selectedEffectId} editingId={mirror ? null : editingSubtitle}
                      onSelect={id => { setSelectionDomain("effects"); setSelectedEffects([{ kind: "subtitles", id }]); setSelectedEffectId(id); setPanel("subtitle"); }}
                      onEdit={setEditingSubtitle} onChange={changeSubtitle} />
                  </div>
                </div>
  );

  return (
    <div
      className={`app ${standalone ? "standalone" : ""} ${standalone === "memo" ? "memo-window" : ""} ${standalone === "recorder" ? "recorder-window" : ""}`}
      style={{ "--memo-opacity": memoOpacity, "--timeline-height": timelineHeight ? `${timelineHeight}px` : undefined } as React.CSSProperties}
    >
      <input
        ref={fileRef}
        type="file"
        accept="video/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void browserVideo(f);
          e.target.value = "";
        }}
      />
      <input
        ref={projectFileRef}
        type="file"
        accept=".dogsc,.json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f)
            try {
              const p = JSON.parse(await f.text()) as Project;
              if (!p.segments || !p.canvas)
                throw Error(t("无效的 DogSC Windows 项目"));
              applyProject(p);
              setToast(
                t("项目已载入。浏览器无法访问项目的视频路径，请在桌面应用打开以恢复素材。"),
              );
            } catch (err) {
              report(err);
            }
          e.target.value = "";
        }}
      />
      {!standalone && <AppShell layout={editorLayout} onLayoutChange={updateLayout}
        menuBar={<MenuBar menus={menus} closeSignal={modal}>
          <header className="topbar">
            <div className="topbar-side">
              <div className="undo-group">
                <IconButton
                  icon={Undo2}
                  label={t("撤销 Ctrl+Z")}
                  onClick={undo}
                  disabled={!history.length}
                />
                <IconButton
                  icon={Redo2}
                  label={t("重做 Ctrl+Shift+Z")}
                  onClick={redo}
                  disabled={!future.length}
                />
              </div>
              <button
                className="button subtle"
                onClick={() => setPresetOpen(!presetOpen)}
                disabled={!project}
              >
                <Layers size={15} />
                {t("场景预设")}
                <ChevronDown size={11} />
              </button>
            </div>
            <div className="topbar-center">
              <button
                className="folder-action"
                onClick={() => setHubOpen(true)}
                title={t("项目管理")}
                aria-label={t("项目管理")}
                disabled={recording}
              >
                <LayoutGrid size={17} />
              </button>
              <div className="project-title">
                {project ? (
                  <input
                    aria-label={t("项目名称")}
                    value={project.name}
                    onChange={(e) =>
                      edit((p) => {
                        p.name = e.target.value;
                      })
                    }
                  />
                ) : (
                  <span>
                    {workspace.state.current?.name || <>DogSC <span className="title-dot">·</span> {t("录屏与剪辑")}</>}
                  </span>
                )}
                {dirty && <span className="unsaved" title={t("正在自动保存…")} />}
              </div>
            </div>
            <div className="topbar-side end">
              {pendingRecordings.length > 0 && <button className="button pending-recording" disabled={appendBusy} onClick={async () => {
                const pending = pendingRecordings[0];
                try { await appendRecording(pending); setPendingRecordings(items => items.filter(item => item !== pending)); } catch (error) { report(error); }
              }}><Video size={15} />{t("加入新录制 ({count})", { count: pendingRecordings.length })}</button>}
              <button
                className="button export-button"
                data-tour="export"
                disabled={!project}
                onClick={openExport}
              >
                <Share size={16} />
                {t("导出")}
              </button>
              <IconButton
                icon={Settings}
                label={t("设置")}
                onClick={() => setModal("settings")}
              />
              <IconButton
                icon={theme === "light" ? Sun : Moon}
                label={t("切换外观")}
                onClick={() => setTheme(theme === "light" ? "dark" : "light")}
              />
            </div>
          </header>
          {!native && (
            <div className="browser-banner">
              <Monitor size={13} /> {t("浏览器界面预览")}{" "}
              <span>
                {t("可导入本地视频进行剪辑；录制与成片导出需要 Windows 桌面应用。")}
              </span>
            </div>
          )}
          {presetOpen && (
            <div className="preset-menu">
              {presetItems.map((p) => (
                <button key={p.id} onClick={() => applyPreset(p.id)}>
                  {t(p.name)}
                </button>
              ))}
            </div>
          )}
        </MenuBar>}
        library={
          <MaterialLibrary actions={<>
            <button className="button" onClick={importVideo} title={t("导入视频…")}>
              <FolderOpen size={13} />
              {t("导入")}
            </button>
            <button className={`button record-button ${recording ? "is-recording" : ""}`} data-tour="record" onClick={openRecorder}>
              <span className="record-dot" aria-hidden />
              {recording ? t("录制控制") : t("录制")}
            </button>
          </>} busy={appendBusy || libraryBusy}
          folders={project?.libraryFolders || []}
          onCreateFolder={async name => { await editLibrary(p => createFolder(p, name).project); }}
          onRenameFolder={async (id, name) => edit(p => { Object.assign(p, renameFolder(p, id, name)); })}
          onDeleteFolder={async id => edit(p => { Object.assign(p, deleteFolder(p, id)); })}
          onMoveItems={async (ids, folderId) => edit(p => { Object.assign(p, moveToFolder(p, ids, folderId)); })} onWidthChange={setLibraryWidth} onDeleteItems={deleteMaterials} onError={report} items={libraryItems} onPointerDragStart={libraryDrop.startPointerDrag} />
        }
        viewer={
          <section className={`preview-area ${showLive ? "showing-live" : ""}`}>
            <div className="preview-mode-switch" role="group" aria-label={t("预览模式")}>
              <button aria-label={t("实时监看")} title={t("实时监看")} aria-pressed={showLive} onClick={() => { pause(); setPreviewMode("live"); }}><Clock3 size={17} /></button>
              <button aria-label={t("时间轴预览")} title={t("时间轴预览")} disabled={duration <= 0} aria-pressed={!showLive} onClick={() => setPreviewMode("timeline")}><Clapperboard size={17} /></button>
            </div>
            <div className={`preview-stage ${libraryDrop.previewActive ? "library-drop-active" : ""} ${viewerFullscreen ? "is-fullscreen" : ""}`} ref={previewStageRef} {...libraryDrop.previewHandlers}
              onDoubleClick={event => { if (viewerFullscreen && event.target === event.currentTarget) toggleViewerFullscreen(); }}>
              <ViewerChrome monitor={null} fullscreen={viewerFullscreen} playing={playing} time={time} duration={duration}
                onTogglePlay={() => void togglePlay()} onSeek={value => { pause(); seek(value); }}
                onToggleFullscreen={toggleViewerFullscreen} onToggleMonitor={toggleMonitor} onMonitorChange={setMonitorRect} />
              {showStats && <PlaybackStats video={videoRef} playing={playing} expectedFps={project?.fps || 30} onClose={() => setShowStats(false)} />}
              {libraryDrop.previewActive && <div className="preview-drop-hint">{t("松开加入时间轴 · 自动适应项目")}</div>}
              <LiveMonitor native={native} config={capture.config} visible={!standalone && showLive && pageVisible}
                sourceName={captureTargetLabel(capture.config, capture.sources)}
                sources={capture.sources} locked={recording}
                onSourceChange={id => { void capture.update({ ...capture.config, sourceId: id, sourceKind: "display", region: undefined }).catch(report); }}
                onSelect={() => { void openRecorder(); }} />
              {project && url ? (
                renderComposite(false)
              ) : (
                <div className="empty-preview">
                  <div className="empty-landscape">
                    <img src="/soft-light.png" alt={t("柔和山景背景")} />
                    <div className="empty-icon">
                      <Monitor size={37} />
                    </div>
                  </div>
                  <h1>{project ? t("素材未连接") : t("每一次演示，都值得更精彩")}</h1>
                  <p>
                    {project
                      ? t("请在桌面应用中打开此项目，以读取原始视频素材。")
                      : t("录下灵感，用细腻的运镜讲好每个细节。")}
                  </p>
                  <div>
                    <button className="button record-button" onClick={openRecorder}>
                      <span className="record-dot" aria-hidden />
                      {t("开始录制")}
                    </button>
                    <button className="button" onClick={importVideo}>
                      <Upload size={16} />
                      {t("导入视频")}
                    </button>
                  </div>
                  <span className="empty-hint">
                    {t("支持 MP4、MOV、MKV、WebM 等常见视频格式")}
                  </span>
                </div>
              )}
            </div>
            {project && (
              <div className="preview-caption">
                <span>
                  {project.width} × {project.height}
                </span>
                <span>•</span>
                <span>{project.fps} fps</span>
                <span>•</span>
                <span>{t("预览适应窗口")}</span>
              </div>
            )}
          </section>
        }
        inspector={<>
          <nav className="tool-rail" data-tour="tools" aria-label={t("参数工具栏")}>
            {tools.map(({ id, name, icon: Icon }) => (
              <button
                key={id}
                className={panel === id ? "active" : ""}
                onClick={() => setPanel(id)}
                title={t(name)}
              >
                <Icon size={22} />
                <span>{t(name)}</span>
              </button>
            ))}
          </nav>
          <aside className="inspector" data-tour="inspector" onPointerDownCapture={() => setPreviewMode("timeline")}>
            <div className="inspector-title">
              <strong>{t(title)}</strong>
              {panel === "motion" && <span>{t("缩放片段")}</span>}
            </div>
            {panel === "canvas" && (
              <MemoCanvasInspector
                editLive={editLive}
                project={project}
                selectedSegmentId={selected}
                selectedSegmentIds={selectedClipIds}
                edit={edit}
                onPanel={setPanel}
                onError={stableReport}
              />
            )}
            {panel === "motion" && (
              <div className="inspector-body">
                <h3>{t("运镜类型")}</h3>
                <div className="segmented">
                  <button className="selected">
                    <ZoomIn size={14} />
                    {t("缩放")}
                  </button>
                  <button onClick={() => setPanel("screen3d")}>
                    <Expand size={14} />
                    {t("屏幕 3D")}
                  </button>
                </div>
                <button
                  className="button full add-motion"
                  disabled={!project || duration <= 0}
                  onClick={addZoom}
                >
                  <Plus size={15} />
                  {t("在播放头添加缩放")}
                </button>
                <p className="fine-print">
                  {t("每个缩放片段会先放大到焦点、保持，再缩回原大小。持续时长包含进入和退出；过渡时长分别用于这两段动画。")}
                </p>
                {zoom ? (
                  <>
                    <h3>{t("构图")}</h3>
                    <div className="property-label">
                      {t("缩放焦点")}<span>{t("拖动以定位")}</span>
                    </div>
                    <div
                      className="focus-picker"
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        const r = e.currentTarget.getBoundingClientRect();
                        zoomEdit(
                          "x",
                          Math.max(
                            0,
                            Math.min(1, (e.clientX - r.left) / r.width),
                          ),
                        );
                        zoomEdit(
                          "y",
                          Math.max(
                            0,
                            Math.min(1, (e.clientY - r.top) / r.height),
                          ),
                        );
                      }}
                      onPointerMove={(e) => {
                        if (!e.buttons) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        edit((p) => {
                          const z = p.zooms.find((x) => x.id === selectedZoom);
                          if (z) {
                            z.x = Math.max(
                              0,
                              Math.min(1, (e.clientX - r.left) / r.width),
                            );
                            z.y = Math.max(
                              0,
                              Math.min(1, (e.clientY - r.top) / r.height),
                            );
                          }
                        });
                      }}
                    >
                      <span
                        style={{
                          left: `${zoom.x * 100}%`,
                          top: `${zoom.y * 100}%`,
                        }}
                      />
                    </div>
                    <Range
                      label={t("目标放大倍数")}
                      min={1}
                      max={3}
                      step={0.05}
                      unit="×"
                      value={zoom.scale}
                      onChange={(v) => zoomEdit("scale", v)}
                    />
                    <Range
                      label={t("开始时间")}
                      min={0}
                      max={duration}
                      step={0.1}
                      unit="s"
                      value={zoom.start}
                      onChange={(v) => zoomEdit("start", v)}
                    />
                    <Range
                      label={t("持续时长")}
                      min={0.2}
                      max={Math.max(0.2, duration - zoom.start)}
                      step={0.1}
                      unit="s"
                      value={zoom.duration}
                      onChange={(v) => zoomEdit("duration", v)}
                    />
                    <Range
                      label={t("单侧过渡时长")}
                      min={0}
                      max={Math.min(2, zoom.duration / 2)}
                      step={0.05}
                      unit="s"
                      value={zoom.transition}
                      onChange={(v) => zoomEdit("transition", v)}
                    />
                    <p className="fine-print">
                      {t("当前：放大 {enter} 秒 → 保持 {hold} 秒 → 缩回 {exit} 秒。", { enter: Math.min(zoom.transition, zoom.duration / 2).toFixed(2), hold: Math.max(0, zoom.duration - 2 * zoom.transition).toFixed(2), exit: Math.min(zoom.transition, zoom.duration / 2).toFixed(2) })}{t("暂停调参时显示放大后的构图，播放可查看完整动画。")}
                    </p>
                    <ZoomPhaseBar zoom={zoom} />
                    <FocusControls
                      value={zoom.focusEffect}
                      onChange={(value) =>
                        edit((p) => {
                          const z = p.zooms.find((z) => z.id === zoom.id);
                          if (z) z.focusEffect = value;
                        })
                      }
                    />
                    <button
                      className="text-button danger"
                      onClick={() => {
                        edit(
                          (p) =>
                            (p.zooms = p.zooms.filter(
                              (z) => z.id !== selectedZoom,
                            )),
                        );
                        setSelectedZoom("");
                      }}
                    >
                      <Trash2 size={14} />
                      {t("删除缩放片段")}
                    </button>
                  </>
                ) : (
                  <p className="fine-print">
                    {t("在时间线上选择一个缩放片段，或在当前播放头位置添加。")}
                  </p>
                )}
                <button
                  className="button full"
                  disabled={!sources.some(source => source.pointerEvents.length)}
                  title={t("根据录制中的真实光标轨迹生成")}
                  onClick={() =>
                    native
                      ? void nativeEdit({ type: "autoZoom", scale: 1.5 })
                      : report(t("自动运镜需要桌面应用"))
                  }
                >
                  <MousePointer2 size={15} />
                  {t("生成自动运镜")}
                </button>
                <p className="fine-print">
                  {t("自动运镜根据录制中的鼠标点击位置生成缩放，不会一直跟随光标。普通导入视频没有独立轨迹。")}
                </p>
              </div>
            )}
            {[
              "intro",
              "camera",
              "cursor",
              "sound",
              "screen3d",
              "sticker",
              "redaction",
            ].includes(panel) && (
              <MemoEffectInspector
                editLive={editLive}
                panel={panel}
                project={project}
                edit={edit}
                sourceId={scene?.sourceId ?? null}
                getTime={currentTime}
                onError={stableReport}
                onOpenRecorder={stableOpenRecorder}
                selection={selectedEffectId}
              />
            )}
            {panel === "subtitle" && (
              <SubtitleInspector project={project} edit={edit} editLive={editLive} native={native}
                selectedId={(project?.subtitles as Subtitle[] | undefined)?.some(item => item.id === selectedEffectId) ? selectedEffectId : undefined}
                onAdd={addSubtitle} onImportSrt={() => void importSrt()} onExportSrt={() => void exportSrt()}
                onEditText={id => { const item = (projectRef.current?.subtitles as Subtitle[] | undefined)?.find(value => value.id === id); if (item) { pause(); seek(item.start + Math.min(0.05, item.duration / 2)); } setEditingSubtitle(id); }} />
            )}
          </aside>
        </>}
        timeline={
        <section className="timeline" onPointerDownCapture={() => setPreviewMode("timeline")}>
          <div className="timeline-resizer" role="separator" aria-label={t("调整时间轴高度")} aria-orientation="horizontal" tabIndex={0}
            onPointerDown={event => {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              timelineDrag.current = { y: event.clientY, height: event.currentTarget.parentElement!.getBoundingClientRect().height };
            }}
            onPointerMove={event => {
              if (timelineDrag.current) resizeTimeline(timelineDrag.current.height + timelineDrag.current.y - event.clientY);
            }}
            onPointerUp={event => { timelineDrag.current = null; event.currentTarget.releasePointerCapture(event.pointerId); }}
            onLostPointerCapture={() => { timelineDrag.current = null; }}
            onKeyDown={event => {
              if (["ArrowUp", "ArrowDown", "Home"].includes(event.key)) {
                event.preventDefault(); event.stopPropagation();
                resizeTimeline(event.key === "Home" ? window.innerHeight * .44 : event.currentTarget.parentElement!.getBoundingClientRect().height + (event.key === "ArrowUp" ? 20 : -20));
              }
            }} />
          <div className="timeline-toolbar">
            <div className="timeline-tools">
              <IconButton
                icon={Scissors}
                label={t("分割片段 S")}
                disabled={duration <= 0}
                onClick={split}
              />
              <IconButton
                icon={Trash2}
                label={t("删除所选片段 Delete")}
                disabled={selectionDomain === "effects" ? !selectedEffects.length : !selected}
                onClick={removeSegment}
              />
              <IconButton
                icon={Bookmark}
                label={t("添加书签 M")}
                disabled={duration <= 0}
                onClick={addMarker}
              />
              <IconButton icon={ListVideo} label={t("录制标记列表")} active={timelinePanel === "markers"}
                onClick={() => setTimelinePanel(value => value === "markers" ? null : "markers")} />
              <span className="divider" />
              <div className="timeline-clip-fields" role="group" aria-label={t("片段属性")} aria-disabled={!currentSegment || undefined}>
                <label>
                  {t("播放速度")}
                  <select
                    aria-label={t("片段播放速度")}
                    disabled={!currentSegment}
                    value={currentSegment?.playbackRate ?? 1}
                    onChange={(e) => {
                      if (!currentSegment) return;
                      const rate = +e.target.value;
                      if (native) {
                        void nativeEdit({ type: "rate", segmentId: selected, rate });
                        return;
                      }
                      edit((p) => {
                        const s = p.segments.find((s) => s.id === selected);
                        if (s) s.playbackRate = rate;
                      });
                      pause();
                      setTimeout(() => seek(0), 0);
                    }}
                  >
                    {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 10].map((v) => (
                      <option key={v} value={v}>{v}×</option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("入点")}
                  <input
                    aria-label={t("片段入点（秒）")}
                    type="number"
                    step="0.01"
                    disabled={!currentSegment}
                    key={`in-${selected}-${currentSegment?.sourceStart}`}
                    defaultValue={currentSegment ? currentSegment.sourceStart.toFixed(2) : ""}
                    onBlur={(e) => {
                      if (currentSegment && +e.target.value !== currentSegment.sourceStart)
                        trim(+e.target.value, currentSegment.sourceStart + currentSegment.sourceDuration);
                    }}
                  />
                </label>
                <label>
                  {t("出点")}
                  <input
                    aria-label={t("片段出点（秒）")}
                    type="number"
                    step="0.01"
                    disabled={!currentSegment}
                    key={`out-${selected}-${currentSegment?.sourceDuration}`}
                    defaultValue={currentSegment ? (currentSegment.sourceStart + currentSegment.sourceDuration).toFixed(2) : ""}
                    onBlur={(e) => {
                      if (currentSegment && Math.abs(+e.target.value - currentSegment.sourceStart - currentSegment.sourceDuration) > 0.009)
                        trim(currentSegment.sourceStart, +e.target.value);
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="transport">
              <IconButton
                icon={SkipBack}
                label={t("回到开头")}
                disabled={duration <= 0}
                onClick={() => {
                  pause();
                  seek(0);
                }}
              />
              <IconButton
                icon={playing ? Pause : Play}
                label={playing ? t("暂停 Space") : t("播放 Space")}
                className="play-button"
                disabled={!url}
                onClick={togglePlay}
              />
              <IconButton
                icon={SkipForward}
                label={t("下一片段")}
                disabled={duration <= 0}
                onClick={() => {
                  if (project) {
                    pause();
                    const loc = locate(project, time);
                    if (loc)
                      seek(
                        loc.offset +
                          loc.segment.sourceDuration / loc.segment.playbackRate,
                      );
                  }
                }}
              />
              <span className="time-display">
                {timecode(time)}
                <span> / {timecode(duration)}</span>
              </span>
            </div>
            <div className="timeline-tools right">
              <IconButton icon={MousePointer2} label={hoverPreviewEnabled ? t("关闭悬停预览") : t("开启悬停预览")} active={hoverPreviewEnabled}
                onClick={() => setHoverPreviewEnabled(value => !value)} />
              <button
                className={`small-button ${snap ? "selected" : ""}`}
                onClick={() => setSnap(!snap)}
                title={t("点击片段时定位到片段起点")}
              >
                <Magnet size={13} />
                {t("吸附")}
              </button>
              <IconButton
                icon={Minus}
                label={t("缩小时间线")}
                onClick={() => zoomTimeline(timelineScale / 1.5)}
              />
              <input
                aria-label={t("时间线缩放")}
                type="range"
                min="0.125"
                max="8"
                step=".125"
                value={timelineScale}
                onChange={(e) => zoomTimeline(+e.target.value)}
              />
              <IconButton
                icon={Plus}
                label={t("放大时间线")}
                onClick={() => zoomTimeline(timelineScale * 1.5)}
              />
            </div>
          </div>
          {timelinePanel && createPortal(<div className="timeline-assist-popover" style={{
            left: Math.max(8, (timelineRef.current?.closest(".timeline")?.getBoundingClientRect().left || 60) + 14),
            top: Math.max(8, (timelineRef.current?.closest(".timeline")?.getBoundingClientRect().top || 400) - 360),
          }}>
            {timelinePanel === "markers" ? <MarkerListPanel project={project} onClose={() => setTimelinePanel(null)}
              onSeek={row => { pause(); seek(row.outputTime); }}
              onRemove={id => edit(p => { p.markers = p.markers.filter(marker => marker.id !== id); })}
              colors={MARKER_COLORS}
              onRename={(id, name) => edit(p => { const marker = p.markers.find(item => item.id === id); if (marker) marker.name = name || undefined; })}
              onColor={(id, color) => edit(p => { const marker = p.markers.find(item => item.id === id); if (marker) marker.color = color; })} />
              : <TrackVisibilityPanel project={project} hiddenTracks={hiddenTracks} order={trackOrder} onClose={() => setTimelinePanel(null)}
                onToggle={kind => {
                  if (dragCommit.current) return;
                  setHiddenTracks(value => ({ ...value, [kind]: !value[kind] }));
                  setSelectedEffects(value => value.filter(item => item.kind !== kind));
                  if (kind === "zooms") setSelectedZoom("");
                  else if (project?.[kind]?.some(item => item.id === selectedEffectId)) setSelectedEffectId("");
                }} />}
          </div>, document.body)}
          <div className="timeline-body">
            <div
              className="track-labels"
              ref={trackLabelsRef}
              onScroll={(e) => synchronizeTrackScroll(e.currentTarget)}
              onWheel={(e) => {
                if (e.altKey) return;
                if (timelineRef.current)
                  timelineRef.current.scrollTop += e.deltaY;
              }}
            >
              <div className="ruler-label">
                <button className="track-visibility-trigger" aria-label={t("轨道显示设置")} aria-expanded={timelinePanel === "tracks"}
                  onClick={() => setTimelinePanel(value => value === "tracks" ? null : "tracks")}>
                  <Layers size={13} />{t("轨道")}<ChevronDown size={12} />
                </button>
              </div>
              <div className="video-track-label">
                <Video size={15} />
                <span>{t("视频")}</span>
                <button
                  onPointerDown={event => event.preventDefault()}
                  className={`track-mode-toggle ${trackMode === "wave" ? "active" : ""}`}
                  title={trackMode === "frames" ? t("显示音频波形") : t("显示画面帧")}
                  aria-label={trackMode === "frames" ? t("显示音频波形") : t("显示画面帧")}
                  aria-pressed={trackMode === "wave"}
                  onClick={() => setTrackMode(mode => mode === "frames" ? "wave" : "frames")}
                >
                  {trackMode === "frames" ? <AudioLines size={13} /> : <Film size={13} />}
                </button>
                <button className={`track-power ${project?.audio?.systemMuted ? "off" : ""}`} onPointerDown={event => event.preventDefault()}
                  disabled={!project} aria-pressed={!project?.audio?.systemMuted}
                  title={project?.audio?.systemMuted ? t("取消视频静音") : t("视频静音")} aria-label={project?.audio?.systemMuted ? t("取消视频静音") : t("视频静音")}
                  onClick={() => edit(p => { p.audio = { ...modelDefaults.audio, ...p.audio, systemMuted: !p.audio?.systemMuted }; })}>
                  {project?.audio?.systemMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                </button>
                <button className="track-add" onPointerDown={event => event.preventDefault()} title={t("导入视频…")} aria-label={t("导入视频…")} onClick={importVideo}>
                  <Plus size={12} />
                </button>
              </div>
              <EffectTrackLabels
                tracks={effectTracks}
                onToggle={(kind) =>
                  setCollapsedTracks((v) => ({ ...v, [kind]: !v[kind] }))
                }
                onAdd={(kind) => { if (project && duration > 0) void addTrackItem(kind); }}
                addDisabled={!project || duration <= 0}
                onToggleDisabled={project ? (kind) => edit(p => {
                  const current = disabledTracks(p);
                  p.disabledTracks = current.includes(kind) ? current.filter(item => item !== kind) : [...current, kind];
                }) : undefined}
                onReorder={(kind, target) => {
                  trackPositionsBefore.current = trackPositions(document.querySelector(".timeline-body") || document);
                  setTrackOrder(order => moveTrack(order, kind, target));
                }}
              />
            </div>
            <div
              className="timeline-scroll"
              ref={timelineRef}
              {...libraryDrop.handlers}
              {...marquee.handlers}
              onPointerMove={event => { marquee.handlers.onPointerMove(event); hoverPreview.handlers.onPointerMove(event); }}
              onPointerLeave={hoverPreview.handlers.onPointerLeave}
              onContextMenu={event => {
                // Clips open their own menu; empty space has none.
                if (!(event.target as HTMLElement).closest("[data-timeline-clip]")) event.preventDefault();
              }}
              onPointerDownCapture={hoverPreview.handlers.onPointerDownCapture}
              onScroll={(e) => {
                synchronizeTrackScroll(e.currentTarget);
                hoverPreview.onScroll();
                sampleTimelineScroll();
              }}
            >
              <div
                className="timeline-content"
                style={{
                  width: extent * pps,
                  height:
                    TIMELINE_LAYOUT.rulerHeight + TIMELINE_LAYOUT.videoTrackHeight + effectTracks.reduce((h, t) => h + t.height, 0),
                }}
              >
                <div className="ruler" {...scrub.handlers} style={{ backgroundSize: `${(ticks[1]?.x || 128) / 4}px 6px` }}
                  onContextMenu={event => event.preventDefault()}>
                  <RulerMarkers pps={pps}
                    markers={markerRows.map(row => { const marker = project?.markers.find(item => item.id === row.markerId); return { ...row, name: marker?.name, color: marker?.color }; })}
                    onSeek={value => { pause(); seek(value); }}
                    onMove={moveMarker}
                    onRename={(id, name) => edit(p => { const marker = p.markers.find(item => item.id === id); if (marker) marker.name = name || undefined; })}
                    onColor={(id, color) => edit(p => { const marker = p.markers.find(item => item.id === id); if (marker) marker.color = color; })}
                    onDelete={id => edit(p => { p.markers = p.markers.filter(item => item.id !== id); })}
                    onDeleteAll={() => edit(p => { p.markers = []; })}
                    showNames={markerNames} onShowNamesChange={setMarkerNames} />
                  {ticks.map((t, i) => (
                    <span key={i} style={{ left: t.x }}>
                      {t.label}
                    </span>
                  ))}
                </div>
                {marquee.box && <div className="timeline-marquee" aria-hidden="true" style={marquee.box} />}
                <div className="video-track">
                  {project?.segments.map((s, i) => {
                    const source = resolveSource(project, s);
                    const { thumbnails = [], waveform = [] } = mediaPreviews[source.sourcePath] || {};
                    const offset = project.segments
                      .slice(0, i)
                      .reduce((t, s) => t + s.sourceDuration / s.playbackRate, 0);
                    return (
                      <button
                        {...clipReorder.handlers(s.id)}
                        onPointerDown={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) clipReorder.handlers(s.id).onPointerDown(event); }}
                        draggable={false}
                        onClick={(event) => {
                          if (clipReorder.consumeClick()) return;
                          setPreviewMode("timeline");
                          selectClip(s.id, event.ctrlKey || event.metaKey, event.shiftKey);
                          if (snap && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                            pause();
                            seek(offset);
                          }
                        }}
                        key={s.id}
                        data-timeline-clip={s.id}
                        onContextMenu={event => {
                          event.preventDefault(); event.stopPropagation();
                          const ids = selectedClipIds.includes(s.id) ? selectedClipIds : [s.id];
                          if (!selectedClipIds.includes(s.id)) setSelected(s.id); else setPrimarySelected(s.id);
                          setClipMenu({x:event.clientX,y:event.clientY,ids});
                        }}
                        aria-pressed={selectedClipIds.includes(s.id)}
                        className={`segment ${segmentDensity(s.sourceDuration / s.playbackRate * pps)} ${selectedClipIds.includes(s.id) ? "selected" : ""} ${clipReorder.drag?.ids.includes(s.id) ? "drag-origin" : ""} ${trimFeedback?.id === s.id ? "trimming" : ""}`}
                        style={{
                          width: s.sourceDuration / s.playbackRate * pps,
                          left: offset * pps,
                          transform: clipReorder.drag ? `translateX(${clipReorder.drag.shifts[s.id] || 0}px)` : undefined,
                        }}
                        title={`${source.name} · ${timecode(s.sourceDuration / s.playbackRate)}`}
                      >
                        <span
                          className="trim-handle start"
                          role="slider" tabIndex={0} aria-label={t("裁切 {name} 入点", { name: source.name })} title={t("拖动裁切入点")}
                          aria-valuemin={0} aria-valuemax={s.sourceStart + s.sourceDuration - 0.05} aria-valuenow={s.sourceStart}
                          onKeyDown={event => { if (["ArrowLeft", "ArrowRight"].includes(event.key)) { event.preventDefault(); event.stopPropagation(); setSelected(s.id); trimSegmentById(s.id, "start", event.key === "ArrowLeft" ? -1 : 1); } }}
                          onPointerDown={(e) => beginTrim(e, s.id, "start")}
                          onClick={(e) => e.stopPropagation()}
                          draggable={false}
                        />
                        <span
                          className="trim-handle end"
                          role="slider" tabIndex={0} aria-label={t("裁切 {name} 出点", { name: source.name })} title={t("拖动裁切出点")}
                          aria-valuemin={s.sourceStart + 0.05} aria-valuemax={source.duration} aria-valuenow={s.sourceStart + s.sourceDuration}
                          onKeyDown={event => { if (["ArrowLeft", "ArrowRight"].includes(event.key)) { event.preventDefault(); event.stopPropagation(); setSelected(s.id); trimSegmentById(s.id, "end", event.key === "ArrowLeft" ? -1 : 1); } }}
                          onPointerDown={(e) => beginTrim(e, s.id, "end")}
                          onClick={(e) => e.stopPropagation()}
                          draggable={false}
                        />
                        <div className="segment-film">
                          {trackMode === "frames" && thumbnails.length ? (
                            visibleFilm(filmSamples(s, source.duration, s.sourceDuration / s.playbackRate * pps), offset * pps, timelineScrollLeft, timelineViewport).map(cell => cell.kind === "gap" ? (
                              <span key={cell.key} className="film-gap" style={{ width: cell.width, flex: `0 0 ${cell.width}px` }} aria-hidden />
                            ) : (
                              <img key={cell.key} draggable={false} style={{ width: cell.sample.width, flex: `0 0 ${cell.sample.width}px` }}
                                src={thumbnails[Math.min(thumbnails.length - 1, Math.floor(cell.sample.sourceTime / source.duration * thumbnails.length))]} alt={t("视频实际帧")} />
                            ))
                          ) : trackMode === "wave" && waveform.length ? (
                            <svg
                              viewBox="0 0 300 40"
                              preserveAspectRatio="none"
                              aria-label={t("实际音频波形")}
                            >
                              {waveform
                                .slice(
                                  Math.floor(
                                    (s.sourceStart / source.duration) *
                                      waveform.length,
                                  ),
                                  Math.max(
                                    Math.floor(
                                      (s.sourceStart / source.duration) *
                                        waveform.length,
                                    ) + 1,
                                    Math.ceil(
                                      ((s.sourceStart + s.sourceDuration) /
                                        source.duration) *
                                        waveform.length,
                                    ),
                                  ),
                                )
                                .map((v, i, a) => (
                                  <line
                                    key={i}
                                    x1={(i / a.length) * 300}
                                    x2={(i / a.length) * 300}
                                    y1={20 - v * 18}
                                    y2={20 + v * 18}
                                  />
                                ))}
                            </svg>
                          ) : (
                            <span className="segment-placeholder">
                              <FileVideo size={18} />
                              {trackMode === "wave"
                                ? t("暂无音频波形")
                                : source.name}
                            </span>
                          )}
                        </div>
                        <span className="segment-duration">
                          {timecode(s.sourceDuration / s.playbackRate)}
                        </span>
                        <span className="segment-footer">
                          {source.name} · {t("片段 {n}", { n: i + 1 })}
                          {s.playbackRate !== 1 && ` · ${s.playbackRate}×`}
                        </span>
                      </button>
                    );
                  })}
                  {trimFeedback && <div className="trim-feedback" role="status" style={{ left: Math.max(4, (project?.segments.slice(0, project.segments.findIndex(s => s.id === trimFeedback.id)).reduce((sum, s) => sum + s.sourceDuration / s.playbackRate, 0) || 0) * pps) }}>
                    {trimFeedback.edge === "start" ? t("入点") : t("出点")} {timecode(trimFeedback.edge === "start" ? trimFeedback.start : trimFeedback.end)} · {t("时长 {duration}", { duration: timecode(trimFeedback.end - trimFeedback.start) })}
                  </div>}
                  {clipReorder.drag && <div className="clip-insertion" style={{ left: clipReorder.drag.insertionTime * pps }}><span>{t("插入此处")}</span></div>}
                  {libraryDrop.indicator && <div className="clip-insertion library-insertion" style={{ left: libraryDrop.indicator.time * pps }}><span>{t("加入此处")}</span></div>}
                  {fileDropHint && <div className="clip-insertion file-drop-insertion" style={{ left: fileDropHint.time * pps, height: TIMELINE_LAYOUT.videoTrackHeight + effectTracks.reduce((h, track) => h + track.height, 0) - 4, bottom: "auto" }}><span>{fileDropHint.label}</span></div>}
                  {!project?.segments.length && (
                    <span className="empty-track">
                      {t("空轨道 · 正在实时监看，录制完成或从素材库加入视频后开始剪辑")}
                    </span>
                  )}
                </div>
                <MemoEffectTrackRows
                  tracks={effectTracks}
                  duration={extent}
                  selectedZoom={selectedZoom}
                  selectedEffect={selectedEffectId}
                  selectedEffects={selectedEffects}
                  gesture={effectGesture}
                  onSelect={stableSelectTimelineEffect}
                  onDrag={stableBeginEffectDrag}
                  onSeek={stableRulerSeek}
                />
                {snapGuide !== null && (
                  <div
                    className="snap-guide"
                    style={{
                      left: snapGuide * pps,
                    }}
                  />
                )}
                {!!project?.segments.length && (
                  <div
                    className={`playhead ${scrub.dragging ? "dragging" : ""}`}
                    role="slider" tabIndex={0} aria-label={t("播放头")}
                    aria-valuemin={0} aria-valuemax={duration} aria-valuenow={time} aria-valuetext={timecode(time)}
                    {...scrub.handlers}
                    onKeyDown={event => {
                      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                      event.preventDefault(); event.stopPropagation(); pause();
                      seek(event.key === "Home" ? 0 : event.key === "End" ? duration : time + (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 1 : 1 / (project.fps || 30)));
                    }}
                    style={{ left: time * pps }}
                  >
                    <span />
                  </div>
                )}
                <TimelineHoverGuide time={hoverPreview.hoverTargetTime} x={hoverPreview.hoverX}
                  height={TIMELINE_LAYOUT.rulerHeight + TIMELINE_LAYOUT.videoTrackHeight + effectTracks.reduce((height, track) => height + track.height, 0)}
                  viewportLeft={timelineRef.current?.scrollLeft || 0} viewportWidth={timelineViewport} />
              </div>
            </div>
          </div>
        </section>
        }
        statusBar={<StatusBar start={statusStart} end={statusEnd} />}
      />}
      {(modal === "recorder" || standalone === "recorder") && (
        <div className={standalone ? "recorder-host" : `recorder-preview-host ${recorderExpanded ? "expanded" : ""}`}>
          <RecorderPanel config={capture.config} onConfigChange={async next => { setRecorderError(""); await capture.update(next); }}
            sources={capture.sources} devices={capture.devices} recording={recording} paused={recordPaused}
            elapsed={recordTime} busy={!!busy} error={recorderError}
            capabilities={{ ...capabilities, captureAvailable: native && capabilities.captureAvailable !== false }}
            onStart={startRecording} onPauseToggle={toggleRecordPause} onStop={stopRecording} onDiscard={discardRecording}
            onMarker={recordingMarker} onRefresh={capture.refresh} onExpandedChange={resizeRecorderPanel}
            onMemo={async () => { if (native) await invoke("open_memo_window"); else setModal("memo"); }}
            onClose={async () => { if (native && standalone) await getCurrentWindow().close(); else setModal(null); }}
            onRegionSelect={capture.selectRegion} />
        </div>
      )}
      {libraryDrop.ghost && <div className="material-drag-preview" aria-hidden="true" style={{ left: libraryDrop.ghost.x, top: libraryDrop.ghost.y }}>
        {libraryItems.find(item => item.id === libraryDrop.ghost!.id)?.thumbnail
          ? <img src={libraryItems.find(item => item.id === libraryDrop.ghost!.id)!.thumbnail} alt="" /> : <FileVideo size={24} />}
        <span>{libraryItems.find(item => item.id === libraryDrop.ghost!.id)?.name}</span>
      </div>}
      {clipMenu && (project || !clipMenu.ids.length) && <ClipContextMenu x={clipMenu.x} y={clipMenu.y} selectedCount={clipMenu.ids.length}
        showPlacement={clipMenu.ids.length > 0}
        mode={(() => { if (!project) return undefined; const modes = project.segments.filter(s => clipMenu.ids.includes(s.id)).map(s => s.placement?.mode || "fit"); return modes.every(mode => mode === modes[0]) ? modes[0] : undefined; })()}
        onClose={closeClipMenu} onSelect={mode => {
          if (!project) return;
          edit(p => applyClipPlacementMode(p, clipMenu.ids, mode)); pause(); setPanel("canvas");
          const index = project.segments.findIndex(s => s.id === selected);
          if (index >= 0) seek(project.segments.slice(0,index).reduce((sum,s)=>sum+s.sourceDuration/s.playbackRate,0));
        }} />}
      {!standalone && native && !!project?.music?.length && (
        <MusicPlayer clips={outputProject?.music || []} time={time} playing={playing && videoRunning} resolve={convertFileSrc} />
      )}
      {monitorRect && !standalone && !hubOpen && (
        <MonitorWindow rect={monitorRect} contentWidth={canvasWidth} contentHeight={canvasHeight}
          onRectChange={setMonitorRect} onTogglePlay={() => void togglePlay()}>
          {renderComposite(true) || <div className="monitor-empty">{t("暂无可播放的画面")}</div>}
        </MonitorWindow>
      )}
      {hubOpen && !standalone && <ProjectHub native={native} projects={hubProjects} loading={hubLoading}
        currentId={workspace.state.current?.id} defaultDirectory={workspace.state.defaultDirectory}
        onClose={project || workspace.state.current ? () => setHubOpen(false) : undefined}
        onOpen={openFromHub}
        onTemporary={temporaryFromHub}
        onCreate={({ name, directory, format }) => { projectChoiceIntent.current = "open"; return activateWorkspace(() => invoke<WorkspaceProject>("create_workspace_project", { name, directory: directory || null, format })); }}
        onBrowseDirectory={browseWorkspaceDirectory}
        onBrowseProject={async () => {
          const directory = await browseWorkspaceDirectory();
          if (directory) { projectChoiceIntent.current = "open"; await activateWorkspace(() => invoke<WorkspaceProject>("open_workspace_project", { directory })); }
        }}
        onRename={async (item, name) => {
          await invoke("rename_workspace_project", { directory: item.directory, name });
          if (item.id === workspace.state.current?.id && projectRef.current) edit(p => { p.name = name; });
          await refreshHub();
        }}
        onForget={async item => { await invoke("forget_workspace_project", { directory: item.directory }); await workspace.refresh(); await refreshHub(); }}
        onTrash={async item => { await invoke("trash_workspace_project", { directory: item.directory }); await workspace.refresh(); await refreshHub(); }}
        onReveal={item => invoke("reveal_path", { path: item.directory })}
        loadCover={native ? item => invoke<{ cover: string; video: string; duration: number } | null>("project_cover", { directory: item.directory }) : undefined} />}
      {projectChooser && <div className="modal-overlay"><ProjectChooser recent={workspace.state.recent} defaultDirectory={workspace.state.defaultDirectory}
        onCancel={() => { setProjectChooser(false); projectChoiceIntent.current = "open"; }}
        onBrowseDirectory={browseWorkspaceDirectory}
        onCreate={({ name, directory }) => activateWorkspace(() => invoke<WorkspaceProject>("create_workspace_project", { name, directory: directory || null }))}
        onChoose={item => activateWorkspace(() => invoke<WorkspaceProject>("open_workspace_project", { directory: item.directory }))}
        onTemporary={() => activateWorkspace(() => invoke<WorkspaceProject>("create_temporary_project"))}
        onBrowseProject={async () => {
          const directory = await browseWorkspaceDirectory();
          if (directory) await activateWorkspace(() => invoke<WorkspaceProject>("open_workspace_project", { directory }));
        }} /></div>}
      {materialConfirmation && <Dialog title={t("删除素材")} subtitle={t("移除素材及其时间轴引用")} icon={Trash2}
        onClose={() => { materialConfirmation.resolve(false); setMaterialConfirmation(null); }}>
        <p style={{ padding: "24px 28px", lineHeight: 1.8 }}>{materialConfirmation.text}</p>
        <footer>
          <button className="button" autoFocus onClick={() => { materialConfirmation.resolve(false); setMaterialConfirmation(null); }}>{t("取消")}</button>
          <button className="button primary" onClick={() => { materialConfirmation.resolve(true); setMaterialConfirmation(null); }}>{t("移除素材")}</button>
        </footer>
      </Dialog>}
      {modal === "export" && project && (
        <Dialog
          title={t("导出作品")}
          subtitle={project.name}
          icon={Share}
          wide
          onClose={() => {
            if (!exporting) setModal(null);
          }}
        >
          <div className="export-body">
            <div className="export-options">
              <label className="export-label">{t("文件名")}</label>
              <div className="export-filename">
                <span>
                  {project.name}-{exportFps}fps
                </span>
                <span>.{audioOnly ? "m4a" : "mp4"}</span>
              </div>
              <button
                className="export-destination"
                onClick={async () => {
                  if (!native) return;
                  const p = await save({
                    defaultPath: `${project.name}.${audioOnly ? "m4a" : "mp4"}`,
                    filters: [
                      {
                        name: audioOnly ? t("音频") : t("视频"),
                        extensions: [audioOnly ? "m4a" : "mp4"],
                      },
                    ],
                  });
                  if (p) setExportPath(p);
                }}
                disabled={exporting}
              >
                <Folder size={17} />
                <span>{exportPath || t("选择保存位置")}</span>
                <ChevronDown size={15} />
              </button>
              <h3>{t("导出内容")}</h3>
              <div className="export-choices">
                <button
                  className={!audioOnly ? "selected" : ""}
                  onClick={() => {
                    setAudioOnly(false);
                    setExportPath("");
                  }}
                  disabled={exporting}
                >
                  {t("视频成片")} {!audioOnly && <Check size={15} />}
                </button>
                <button
                  className={audioOnly ? "selected" : ""}
                  onClick={() => {
                    setAudioOnly(true);
                    setExportPath("");
                  }}
                  disabled={exporting}
                >
                  {t("仅音频")} {audioOnly && <Check size={15} />}
                </button>
              </div>
              <h3>{t("输出比例")}</h3>
              <div className="export-choices resolution">
                {EXPORT_SCALES.map((scale) => (
                  <button
                    key={scale}
                    className={exportScale === scale ? "selected" : ""}
                    disabled={audioOnly || exporting}
                    onClick={() => setExportScale(scale)}
                  >
                    {scale === 1 ? t("100% 原尺寸") : `${scale * 100}%`}
                    {exportScale === scale && <Check size={13} />}
                  </button>
                ))}
              </div>
              <p className="fine-print">{t("分辨率与帧率跟随项目格式，可在右侧画面栏修改。")}</p>
            </div>
            <div className="export-preview">
              <label className="export-label">
                {native ? t("当前画面") : t("素材画面 · 浏览器预览")}
              </label>
              <div
                className="export-still"
                style={{ aspectRatio: ratio, background: "var(--soft)" }}
              >
                {native ? (
                  compositeLoading ? (
                    <div className="composite-status">
                      <LoaderCircle size={22} className="spin" />
                      <span>{t("正在合成当前画面…")}</span>
                    </div>
                  ) : compositeError ? (
                    <div className="composite-status">
                      <CircleHelp size={20} />
                      <span>{t("预览合成失败")}</span>
                      <small>{compositeError}</small>
                    </div>
                  ) : (
                    compositePreview && (
                      <img
                        src={compositePreview}
                        alt={t("使用实际导出渲染器合成的当前画面")}
                        style={{ borderRadius: 0, boxShadow: "none" }}
                      />
                    )
                  )
                ) : (
                  previewFrame && (
                    <img
                      src={previewFrame}
                      alt={t("原始素材静帧")}
                      style={{ borderRadius: 0, boxShadow: "none" }}
                    />
                  )
                )}
              </div>
              <dl>
                <div>
                  <dt>{t("格式")}</dt>
                  <dd>{audioOnly ? "M4A / AAC" : "MP4 / H.264"}</dd>
                </div>
                <div>
                  <dt>{t("分辨率")}</dt>
                  <dd>
                    {exportDimensions.width} × {exportDimensions.height}
                  </dd>
                </div>
                <div>
                  <dt>{t("帧率")}</dt>
                  <dd>{exportFps} fps</dd>
                </div>
                <div>
                  <dt>{t("时长")}</dt>
                  <dd>{timecode(duration)}</dd>
                </div>
              </dl>
              {!native && (
                <p className="fine-print">{t("浏览器预览不支持成片导出。")}</p>
              )}
              {exporting && (
                <div className="export-progress">
                  <progress max={1} value={exportProgress} />
                  <span>
                    {exportMessage} {Math.round(exportProgress * 100)}%
                  </span>
                </div>
              )}
              {exportDone && (
                <div className="export-success">
                  <Check size={19} />
                  {t("导出完成")}<p>{exportPath}</p>
                </div>
              )}
            </div>
          </div>
          <footer>
            <span className="fine-print">
              {exporting
                ? t("根据实际编码进度显示；大尺寸视频需要更长时间。")
                : t("背景与运镜会合成到导出的视频中。")}
            </span>
            <div>
              <button
                className="text-button"
                onClick={() =>
                  exporting ? void cancelExport() : setModal(null)
                }
              >
                {exporting ? t("取消导出") : t("取消")}
              </button>
              <button
                className="button primary"
                disabled={exporting || !native}
                onClick={beginExport}
              >
                {exporting ? (
                  <LoaderCircle size={17} className="spin" />
                ) : (
                  <Share size={17} />
                )}{" "}
                {exportDone
                  ? t("再次导出")
                  : audioOnly
                    ? t("开始导出音频")
                    : t("开始导出视频")}
              </button>
            </div>
          </footer>
        </Dialog>
      )}
      {modal === "memo" && (
        <Dialog
          title={t("录制备忘录")}
          subtitle={t("把想说的话留在手边")}
          icon={StickyNote}
          onClose={() =>
            standalone && native
              ? void getCurrentWindow().close()
              : setModal(null)
          }
        >
          <div className="memo-body">
            <div className="memo-controls">
              <label>
                {t("字号")}
                <input
                  type="range"
                  min={12}
                  max={40}
                  value={memoFont}
                  onChange={(e) => setMemoFont(+e.target.value)}
                />
                <output>{memoFont}</output>
              </label>
              <label>
                {t("不透明度")}
                <input
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.01}
                  value={memoOpacity}
                  onChange={(e) => setMemoOpacity(+e.target.value)}
                />
                <output>{Math.round(memoOpacity * 100)}%</output>
              </label>
            </div>
            <textarea
              aria-label={t("备忘录内容")}
              autoFocus
              placeholder={t("写下讲解提纲、演示步骤和需要强调的细节…")}
              value={memo}
              style={{ fontSize: memoFont }}
              onChange={(e) => {
                setMemo(e.target.value);
                localStorage.setItem("dogsc-memo", e.target.value);
              }}
            />
            <p className="fine-print">
              {t("备忘录仅供自己参考，不会作为图层合成到导出视频。")}
            </p>
          </div>
          <footer>
            <span className="fine-print">{t("{count} 字", { count: memo.length })}</span>
            <button
              className="button primary"
              onClick={() => {
                if (native)
                  invoke("save_preferences", {
                    preferences: { memo, memoFont, memoOpacity },
                  }).catch(report);
                if (standalone && native) void getCurrentWindow().close();
                else setModal(null);
              }}
            >
              <Check size={15} />
              {t("完成")}
            </button>
          </footer>
        </Dialog>
      )}
      {modal === "settings" && (
        <SettingsDialog tab={settingsTab} onTabChange={setSettingsTab}
          onClose={() => { if (native) void invoke("save_preferences", { preferences: { theme } }).catch(report); if (standalone && native) void getCurrentWindow().close(); else setModal(null); }}
          native={native} recording={recording}
          defaultDirectory={workspace.state.defaultDirectory || ""}
          currentProject={workspace.state.current ? `${workspace.state.current.name} · ${projectDirectory}` : ""}
          onChooseDirectory={() => { void chooseProjectDirectory(); }}
          onSwitchProject={() => { setModal(null); setHubOpen(true); }}
          recoveries={recoveries} onRecover={directory => void recover(directory)}
          onDiscardRecoveries={async directories => {
            try {
              await invoke("discard_recoverable_recordings", { directories });
              setRecoveries(items => items.filter(item => !directories.includes(item.directory)));
              setToast(t("已删除 {count} 份中断的录制", { count: directories.length }));
            } catch (error) {
              report(error);
              setRecoveries(await invoke<typeof recoveries>("list_recoverable_recordings").catch(() => recoveries));
            }
          }}
          onReplayGuide={startGuide}
          theme={theme as ThemePreference} onThemeChange={setTheme}
          language={languagePref} onLanguageChange={changeLanguage}
          onResetLayout={() => updateLayout(DEFAULT_LAYOUT)}
          mediaEngine={native ? (capabilities.ffmpegAvailable ? "ready" : "checking") : "browser"}
          update={updateState} onCheckUpdate={() => void runUpdateCheck(true)}
          onAutomaticUpdateChange={value => { saveUpdatePreferences({ ...loadUpdatePreferences(), automatic: value }); setUpdateState(state => ({ ...state, automatic: value })); }}
          onOpenUrl={openUrl} onOpenSupport={() => setSupportOpen(true)} />
      )}
      {supportOpen && <SupportSheet onClose={() => setSupportOpen(false)} />}
      {guide && !standalone && !hubOpen && <FirstUseGuide replay={guide === "replay"} onFinish={() => setGuide(null)} />}
      {busy && (
        <div className="busy-overlay">
          <LoaderCircle size={23} className="spin" />
          <span>{translateMessage(busy)}</span>
        </div>
      )}
      {clipReorder.drag && <div className="clip-drag-preview" aria-hidden="true" style={{ left: clipReorder.drag.x, top: clipReorder.drag.y, width: Math.max(110, clipReorder.drag.width) }}>
        {(() => { const segment = project?.segments.find(s => s.id === clipReorder.drag!.id); const source = segment && project && resolveSource(project, segment); return <><div style={{ backgroundImage: source && mediaPreviews[source.sourcePath]?.thumbnails[0] ? `url("${mediaPreviews[source.sourcePath].thumbnails[0]}")` : undefined }} /><span>{clipReorder.drag.count > 1 ? t("{count} 个片段", { count: clipReorder.drag.count }) : source?.name} · {t("第 {n} 位", { n: clipReorder.drag.toIndex + 1 })}</span></>; })()}
      </div>}
      {toast && standalone !== "recorder" && (
        <div className="toast" role="status">
          <span>{translateMessage(toast)}</span>
          <IconButton icon={X} label={t("关闭提示")} onClick={() => setToast("")} />
        </div>
      )}
    </div>
  );
}
async function generateThumbnails(
  url: string,
  onDone: (frames: string[]) => void,
) {
  const v = document.createElement("video");
  v.src = url;
  v.muted = true;
  v.preload = "auto";
  try {
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve();
      v.onerror = reject;
    });
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = Math.max(
      1,
      Math.round((160 * v.videoHeight) / v.videoWidth),
    );
    const frames: string[] = [];
    for (let i = 0; i < 12; i++) {
      await new Promise<void>((resolve) => {
        v.onseeked = () => resolve();
        v.currentTime = Math.max(0.001, (v.duration * i) / 12);
      });
      canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL("image/jpeg", 0.65));
    }
    onDone(frames);
  } catch {
  } finally {
    v.removeAttribute("src");
    v.load();
  }
}
