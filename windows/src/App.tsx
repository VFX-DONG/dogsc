import { TimelineVideoTransitions, VideoTransitionInspector } from "./VideoTransitionControls";
import { Link2, ListPlus } from "lucide-react";
import { adoptTake, containingClip, followers, linkGenerated, linkItems, owner, pruneLinks, retainTracks, splitLinks } from "./clipLinks";
import { transitionJoins, setVideoTransition } from "./videoTransitions";
import { hasAutoZoomActivity, prepareAutoZoom } from "./autoZoom";
import { AutoZoomButton, AutoZoomConfirmation, type AutoZoomExisting } from "./ui/AutoZoomControls";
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
import EffectInspector, { EasingControls, FocusControls } from "./EffectInspector";
import { dragTargets, effectEdges, snapEdges } from "./timelineSnap";
import { ExportFileName } from "./ui/ExportFileName";
import { changeZoomPhase, zoomPhaseValues, ZoomPhases } from "./ui/ZoomPhases";
import { DropdownMenu } from "radix-ui";
import { motionOf, resolveZooms } from "./motion";
import AppShell from "./layout/AppShell";
import WindowControls, { dragWindow } from "./ui/WindowControls";
import ToolbarActions from "./ui/ToolbarActions";
import { setUiScale, useUiScale } from "./ui/uiScale";
import { monitorSnapshot } from "./monitorSnapshot";
import StatusBar, { type StatusItem } from "./layout/StatusBar";
import { DEFAULT_LAYOUT, OPTIONAL_REGIONS, REGION_LABELS, loadLayout, saveLayout, type EditorLayout, type OptionalRegion } from "./layout/layoutConfig";
import { t, translateMessage, languagePreference, setLanguagePreference, type LanguagePreference } from "./i18n";
import useLanguage from "./i18n/useLanguage";
import { Dialog, IconButton, SegmentedControl } from "./ui/primitives";
import SettingsDialog, { SupportSheet, type SettingsTab, type ThemePreference, type UpdateState } from "./settings/SettingsDialog";
import { automaticCheckDue, checkForUpdates, loadUpdatePreferences, saveUpdatePreferences } from "./settings/updates";
import FirstUseGuide, { onboardingCompleted } from "./onboarding/FirstUseGuide";
import { APP_EDITION, APP_VERSION } from "./appInfo";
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
import ProjectHub, { type ProjectSummary, type TrashProjectResult } from "./ProjectHub";
import type { StartupRequest } from "./startupRequest";
import StartupScreen from "./StartupScreen";
import { loadProjectCover } from "./projectCovers";
import { timelineCacheRanges } from "./previewCache";
import { LowFrameRateBadge, PlaybackStats } from "./PlaybackStats";
import { mediaPreviewArgs, screenTiles, screenZoom } from "./screenGroup";
import { loadMediaPreview } from "./mediaPreviewQueue";
import { moveImageLayer } from "./imageLayers";
import ViewportTools, { type ViewportTool } from "./ui/ViewportTools";
import CanvasRegionEditor from "./CanvasRegionEditor";
import CanvasMediaEditor from "./CanvasMediaEditor";
import FocusPicker from "./FocusPicker";
import { exportStatus } from "./exportStatus";
import {batchFileName,loadMode,saveMode,type ExportSettings} from "./exportModes";
import { OUTPUT_FOLDER, exportFolderLabel, fileNameOf, parentFolder, loadExportMemory, projectFolder, saveExportMemory, exportFileName, SUFFIX_PARTS, type ExportQuality } from "./exportTarget";
import { addExportRecord, formatSize } from "./exportHistory";
import { PlaybackHead, PlaybackTime } from "./PlaybackPosition";
import { handlePlaybackSpace } from "./playbackShortcut";
import { createPlaybackClock } from "./playbackClock";
import { useGpuPreview } from "./useGpuPreview";
import { trimPreviewTime } from "./linkedContent";
import SubtitleLayer from "./SubtitleLayer";
import RulerMarkers, { MARKER_COLORS } from "./RulerMarkers";
import SubtitleInspector from "./SubtitleInspector";
import { applySubtitleStyle, makeSubtitle, parseSrt, toSrt, type Subtitle } from "./subtitles";
import { hasSubtitles, renderSubtitleTrack } from "./subtitleTrack";
import ProjectResources, { ResourceMenu, type ResourceOverview } from "./ProjectResources";
import MaterialLibrary, { type LibraryItem, type MediaProperties } from "./MaterialLibrary";
import { resolveLibraryDeletionIds } from "./libraryIdentity";
import { unusedMaterialIds } from "./unusedMaterials";
import { libraryFolders, RECORDINGS_FOLDER, TIMELINES_FOLDER } from "./mediaLibrary";
import { timelineObjects, timelineFrames, timelineObjectName, timelineContent, sameTimelineContent, objectProject, normalizeTimelineProject, nestCurrentTimeline, commitActiveTimeline, openTimelineObject, assertTimelineInsertion, syncTimelineSources, timelineExportTasks, type ExportTask } from "./timelineObjects";
import { copyTimeline, pasteTimeline, timelineMaterialId, type TimelineClipboard } from "./timelineClipboard";
import { runExportQueue, type ExportRun } from "./exportQueue";
import { TimelineExportPicker } from "./ui/TimelineExportPicker";
import useClipReorder from "./useClipReorder";
import useTimelineZoom from "./useTimelineZoom";
import useTimelineMarquee from "./useTimelineMarquee";
import { MarkerListPanel, TimelineHoverGuide } from "./TimelineAssist";
import { recordingMarkerRows } from "./timelineAssistModel";
import { useTimelineHoverPreview } from "./useTimelineHoverPreview";
import useLibraryDrop from "./useLibraryDrop";
import { ObjectColor, setObjectColors } from "./ObjectColor";
import ClipContextMenu from "./ClipContextMenu";
import { selectTimelineClips, applyClipPlacementMode } from "./timelineSelection";
import { effectSelectionOrder, selectTimelineEffects, moveSelectedEffects, deleteSelectedEffects, type EffectSelection } from "./effectSelection";
import { copyEffects, pasteEffects, pasteEffectAttributes, clipboardInsertionTime, type EffectClipboard, type ClipboardPointer } from "./effectClipboard";
import { pixelsPerSecond, timelineExtent, rulerTicks, filmSamples, visibleFilm } from "./timelineGeometry";
import { useStableCallback } from "./useStableCallback";

// Large panels depend on the document and selection, independently of the
// native playback clock. Keep them stable through unrelated editor updates.
const MemoEffectInspector = memo(EffectInspector);
const MemoCanvasInspector = memo(CanvasInspector);
const MemoEffectTrackRows = memo(EffectTrackRows);
import { transformLatest } from "./projectTransactions";
import { cloneProject } from "./projectClone";
import { nonFiniteNumberPath, requireFiniteProjectNumbers } from "./projectNumbers";
import { clipEnd, clipRanges } from "./model";
import { closeGap, deleteClips, gaps, insertBlock, moveVideoSelection } from "./timelineGaps";
import { projectSources, resolveSource, appendSources, removeSource, trimTimelineSegment, setTimelinePlaybackRates, segmentLayout, reorderTimelineSegments } from "./projectSources";
import { createSceneEvaluator, cropOf, sceneAt } from "./scene";
import { applyProjectFormat, exportDimensions as formatExportDimensions, projectFormat, setProjectFormat, EXPORT_SCALES } from "./projectFormat";
import CanvasInspector from "./CanvasInspector";
import { resolveCanvasRatio } from "./canvasRatio";
import { backgroundPreview } from "./backgroundPreview";
import { placeCamera } from "./camera";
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
  ArrowRightLeft,
  AudioLines,
  Film,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  CircleHelp,
  Clapperboard,
  Radio,
  PictureInPicture2,
  Copy,
  Crop,
  Expand,
  FileVideo,
  Folder,
  FolderOpen,
  Image,
  Layers,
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
  ArrowLeft, Undo2,
  Upload,
  Video,
  Type,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  type LucideIcon,
  ListFilter,
  ChevronsDownUp,
  ChevronsUpDown,
} from "lucide-react";
import {
  isNative,
  locate,
  newProject,
  timecode,
  totalDuration,
  videoDuration,
  isContentTrack,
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
  | "subtitle"
  | "transition";
type Modal = "recorder" | "export" | "timeline-save" | "settings" | "memo" | null;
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
  { id: "transition", name: "转场", icon: ArrowRightLeft },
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
export default function App({ startup }: { startup?: StartupRequest } = {}) {
  return <EditorApp startup={startup} />;
}

function EditorApp({ startup }: { startup?: StartupRequest }) {
  useLanguage();
  const native = isNative(),
    standalone = new URLSearchParams(location.search).get("view");
  // The main window previews with the native GPU renderer, which also plays the
  // sound and keeps the clock; a plain browser has no picture at all.
  const gpuEnabled = native && !standalone;
  // DogSC previews, plays and exports on an NVIDIA graphics card only.
  const [gpuMissing, setGpuMissing] = useState<string | null>(null);
  useEffect(() => {
    if (!gpuEnabled) return;
    void invoke<{ nvidia: boolean; adapter: string }>("gpu_status").then(status => {
      if (!status.nvidia) setGpuMissing(status.adapter || t("未知"));
    }).catch(error => setGpuMissing(String(error)));
  }, []);
  const [project, setProject] = useState<Project | null>(null),
    [projectPath, setProjectPath] = useState(""),
    [dirty, setDirty] = useState(false);
  const [projectDirectory, setProjectDirectory] = useState("");
  const [resourcesOpen, setResourcesOpen] = useState<"overview" | "cleanup" | null>(null);
  const [viewportTool,setViewportTool]=useState<ViewportTool>(null);
  useEffect(()=>setViewportTool(null),[project?.id,project?.timelineLibrary?.activeId]);
  const [previewMode, setPreviewMode] = useState<"timeline" | "live">("timeline");
  const [pageVisible, setPageVisible] = useState(!document.hidden);
  const [projectChooser, setProjectChooser] = useState(false);
  // The project manager opens first; the editor shows once a project is chosen.
  const [hubOpen, setHubOpen] = useState(!standalone && !startup);
  const [startupPending, setStartupPending] = useState(!!startup);
  const startupHandled = useRef(false);
  const [hubProjects, setHubProjects] = useState<ProjectSummary[]>([]);
  const [hubLoading, setHubLoading] = useState(false);
  const [recorderExpanded, setRecorderExpanded] = useState(false);
  const [recorderError, setRecorderError] = useState("");
  const projectChoiceIntent = useRef<"open" | "record" | "save">("open");
  const [timelineHeight, setTimelineHeight] = useState(() => Number(localStorage.getItem("dogsc-timeline-height")) || 0);
  const timelineDrag = useRef<{ y: number; height: number } | null>(null);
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
      localStorage.getItem("dogsc-theme") || "dark",
    );
  const [time, setEditorTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [selected, setPrimarySelected] = useState(""),
    [selectedZoom, setSelectedZoom] = useState("");
  const [playbackClock] = useState(createPlaybackClock);
  function setTime(next: number) {
    timeRef.current = next;
    playbackClock.set(next);
    setEditorTime(next);
  }
  const [selectedClips, setSelectedClips] = useState<string[]>([]);
  const [selectedEffects, setSelectedEffects] = useState<EffectSelection[]>([]);
  const effectAnchor = useRef<EffectSelection | null>(null);
  const effectDragClick = useRef(false);
  const [effectGesture, setEffectGesture] = useState<{items: EffectSelection[]; edge: "move" | "start" | "end"} | null>(null);
  const [selectedTransition, setSelectedTransition] = useState("");
  const [selectionDomain, setSelectionDomain] = useState<"clips" | "effects" | "mixed">("clips");
  const selectionAnchor = useRef("");
  const [clipMenu, setClipMenu] = useState<{x: number; y: number; ids: string[]; effects?: EffectSelection[]; targetClip?: string; targetEffect?: EffectSelection; time?: number} | null>(null);
  const [libraryReveal, setLibraryReveal] = useState<{id: string; nonce: number} | null>(null);
  const closeClipMenu = useCallback(() => setClipMenu(null), []);
  const selectedClipIds = (project?.segments || []).filter(segment => selectedClips.includes(segment.id)).map(segment => segment.id);
  const [rippleInsert,setRippleInsert]=useState(false);
  const [gapId,setGapId] = useState("");
  const emptyRanges = useMemo(() => project ? gaps(project) : [], [project]);
  const selectedGap = !selectedClipIds.length && !selectedEffects.length && emptyRanges.find(g => g.id === gapId);
  function setSelected(id: string) { setGapId(""); setSelectedTransition(""); setSelectionDomain("clips"); setSelectedEffects([]); setPrimarySelected(id); setSelectedClips(id ? [id] : []); selectionAnchor.current = id; }
  function selectClip(id: string, toggle = false, range = false) {
    setGapId("");
    setSelectedTransition("");
    const result = selectTimelineClips(project?.segments.map(segment => segment.id) || [], selectedClipIds, selectionAnchor.current, id, toggle, range);
    if(toggle && selectedEffects.length) setSelectionDomain(result.ids.length?"mixed":"effects");
    else { setSelectionDomain("clips"); setSelectedEffects([]); }
    setSelectedClips(result.ids); selectionAnchor.current = result.anchor;
    setPrimarySelected(result.ids.includes(id) ? id : result.ids.at(-1) || "");
  }
  const [mediaPreviews, setMediaPreviews] = useState<Record<string, { thumbnails: string[]; waveform: number[] }>>({});
  // Browser builds only: imported videos as object URLs, for library thumbnails.
  const mediaUrls = useRef(new Map<string, string>());
  const [browserMedia, setBrowserMedia] = useState(0);
  const [showStats, setShowStats] = useState(false);
  const appendQueue = useRef<Promise<void>>(Promise.resolve());
  const editorGeneration = useRef(0);
  const dragCommit = useRef<Promise<void> | null>(null);
  const receivedRecordings = useRef(new Set<string>());
  const appendRef = useRef<(take: Project) => Promise<void>>(async () => {});
  const libraryOpen = true;
  const [libraryWidth, setLibraryWidth] = useState(320);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [takePreviews, setTakePreviews] = useState<Record<string, { project: Project; thumbnail?: string }>>({});
  const [materialConfirmation, setMaterialConfirmation] = useState<{ text: string; resolve: (confirmed: boolean) => void } | null>(null);
  const [autoZoomConfirmation, setAutoZoomConfirmation] = useState<{ project: Project; segmentIds: string[]; count: number } | null>(null);
  const [autoZoomBusy, setAutoZoomBusy] = useState(false);
  const autoZoomRunning = useRef(false);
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
  const [timelinePanel, setTimelinePanel] = useState<"markers" | null>(null);
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(() => localStorage.getItem("dogsc-hover-preview") === "true");
  useEffect(() => { localStorage.removeItem("dogsc-hidden-tracks"); }, []);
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
    timelineClipboard = useRef<TimelineClipboard | null>(null),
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
  // Independent monitor window (Ctrl+U).
  const [monitorOpen, setMonitorOpen] = useState(false);
  function toggleMonitor() {
    // An independent window, drawn by the GPU preview, that can live on any screen.
    if (!gpuEnabled) return;
    const width = 640, height = Math.round(640 / previewRatio.current);
    void invoke<boolean>("toggle_monitor_window", { width, height }).then(open => {
      setMonitorOpen(open);
      if (open) setToast(t("监视器已打开：可拖到任意屏幕，双击全屏，Ctrl+U 关闭"));
    }).catch(report);
  }
  const previewRatio = useRef(16 / 9);
  // The independent monitor window (drawn by the GPU preview) follows the project.
  const togglePlayRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!native || standalone) return;
    const subscriptions = [
      listen("monitor-ready", () => {
        setMonitorOpen(true);
        void emitTo("monitor", "monitor-project", monitorSnapshot(projectRef.current));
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
  const [batchExport,setBatchExport]=useState(false);
  const mode=batchExport?"batch":"current";
  const [profiles,setProfiles]=useState(()=>({current:loadMode("current"),batch:loadMode("batch")}));
  const {exportScale,audioOnly,videoFormat,gifStart,gifEnd,gifFps,gifWidth,gifLoop,quality:exportQuality,suffix:exportSuffix}=profiles[mode];
  const changeExportPreferences=(patch:Partial<ExportSettings>)=>{
    setProfiles(old=>({...old,[mode]:{...old[mode],...patch}}));
    setExportDone(false);
  };
  useEffect(()=>saveMode("current",profiles.current),[profiles.current]);
  useEffect(()=>saveMode("batch",profiles.batch),[profiles.batch]);
  const [foldersByMode,setFoldersByMode]=useState({current:"",batch:""});
  const exportFolder=foldersByMode[mode];
  const setExportFolder=(folder:string)=>setFoldersByMode(old=>({...old,[mode]:folder}));
  const
    [formatSourceId, setFormatSourceId] = useState<string | null>(null),
    [exportPath, setExportPath] = useState(""),
    /** File name (no extension) and custom folder of the next export; remembered per project. */
    [exportName, setExportName] = useState(""),
    /** Where the next export will be written, versioned by the native side. */
    [exportTarget, setExportTarget] = useState(""),
    [exportTargetKey, setExportTargetKey] = useState(0),
    [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0),
    [exportMessage, setExportMessage] = useState(""),
    [exportDone, setExportDone] = useState(false);
  const selectFormatSource = useCallback((ids: string[]) => setFormatSourceId(ids.length === 1 ? ids[0] : null), []);
  const exportRun = useRef<ExportRun | null>(null);
  const [timelineName, setTimelineName] = useState(""), [timelineError, setTimelineError] = useState("");
  const [updatingTimeline, setUpdatingTimeline] = useState(false);
  const [trackExportName,setTrackExportName] = useState("");
  const [batchIds, setBatchIds] = useState<string[]>([]), [exportedPaths, setExportedPaths] = useState<string[]>([]);
  const savedTimelines = timelineObjects(project);
  const activeColor = project?.objectColors?.[project.timelineLibrary?.activeId ?? ""];
  const assetColors = useMemo(() => new Map((project?.mediaAssets || []).map(asset =>
    [asset.sourcePath, project?.objectColors?.[asset.id]] as const)), [project?.mediaAssets,project?.objectColors]);
  const savedTimelineIds = savedTimelines.map(object => object.id).join("|");
  useEffect(() => {
    const available = new Set(savedTimelineIds.split("|").filter(Boolean));
    setBatchIds(ids => ids.every(id => available.has(id)) ? ids : ids.filter(id => available.has(id)));
  }, [savedTimelineIds]);
  /** The project's stored cover, shown in the export dialog. */
  const [exportCover, setExportCover] = useState("");
  const fileRef = useRef<HTMLInputElement>(null),
    projectFileRef = useRef<HTMLInputElement>(null),
    timelineRef = useRef<HTMLDivElement>(null),
    projectRef = useRef(project),
    timeRef = useRef(time),
    playingRef = useRef(false);
  const duration = totalDuration(project),
    currentSegment = project?.segments.find((s) => s.id === selected),
    zoom = selectionDomain === "effects" && selectedEffects.some(item => item.kind === "zooms" && item.id === selectedZoom) ? project?.zooms.find((z) => z.id === selectedZoom) : undefined;
  /** Displays of the screen group under the selected zoom, each with the zoom that shows it alone. */
  const zoomScreens = useMemo(() => {
    if (!project || !zoom) return [];
    try {
      const segmentId = sceneAt(project, zoom.start + zoom.duration / 2)?.segmentId;
      const segment = project.segments.find(item => item.id === segmentId);
      if (!segment) return [];
      const source = resolveSource(project, segment), layout = segmentLayout(project, segment);
      return screenTiles(source)
        .map((tile, index) => ({ tile, index, target: screenZoom(project, cropOf(project), source, layout, tile) }))
        .sort((a, b) => a.tile.x - b.tile.x || a.tile.y - b.tile.y);
    } catch { return []; }
  }, [project, zoom]);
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
    setGapId(""); setSelectedClips(clips); setPrimarySelected(clips[0] || ""); setSelectedEffects(effects);
    setSelectionDomain(clips.length && effects.length ? "mixed" : effects.length ? "effects" : "clips");
    setSelectedZoom(effects.find(effect=>effect.kind==="zooms")?.id || "");
    setSelectedEffectId(effects.find(effect=>effect.kind!=="zooms")?.id || "");
  }, () => { pause(); marqueeBaseline.current = {clips:selectedClipIds,effects:selectedEffects}; return beginDragTransaction(); });
  const extent = Math.max(timelineExtent(duration, timelineViewport, pps), (timelineScrollLeft + timelineViewport) / pps);
  const showLive = previewMode === "live";
  const hoverPreview = useTimelineHoverPreview({
    enabled: hoverPreviewEnabled, playing, blocked: showLive || !!modal || !!busy || !!dragCommit.current,
    generation: project, duration, pixelsPerSecond: pps, viewportRef: timelineRef,
    // No transport work: the GPU preview draws the hovered time (previewTime) itself.
  });
  const previewTime = hoverPreview.hoverTime ?? time;
  const scrub = useTimelineScrub(timelineRef, extent, pause, target => { if (duration > 0) seek(target); });
  const movingEffects = selectionDomain === "mixed" ? selectedEffects : [];
  const draggedEffects = (ids:string[]) => projectRef.current ? followers(projectRef.current,ids,selectedClipIds.includes(ids[0]) ? movingEffects : []) : [];
  const clipReorder = useClipReorder(project?.segments || [], pps, timelineRef, pause, reorderSegment, beginDragTransaction,
    {selectedIds: selectedClipIds,
      extraEdges: ids => projectRef.current ? effectEdges(projectRef.current,draggedEffects(ids)) : [],
      targets: (ids,copy) => snap && projectRef.current
        ? dragTargets(projectRef.current,playbackClock.getSnapshot(),pps,copy ? [] : draggedEffects(ids),copy ? [] : ids) : undefined,
      move: (ids,at) => {
        edit(p => moveVideoSelection(p,ids,at,movingEffects));
        setPreviewMode("timeline");
    }, commitGroup: reorderSegments, selectSingle: setSelected, duplicateGroup: duplicateSegments});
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
    native, standalone, project, projectPath, directory: projectDirectory, time, paused: !!resourcesOpen || (libraryBusy && modal === "timeline-save"),
    restorePrevious: !startup || startup.kind === "resume",
    currentTime: () => timeRef.current,
    restore: (session, mediaUrl) => {
      applyProject(session.project, session.projectPath || "", mediaUrl);
      setDirty(true);
      dirtyRef.current = true;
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
      if (mainPath) applyProject(await invoke<Project>("open_project", { path: mainPath }), mainPath);
      else {
        editorGeneration.current++;
        pause(); setProject(null); projectRef.current = null; setProjectPath("");
        setDirty(false); dirtyRef.current = false; setHistory([]); setFuture([]); setTime(0); timeRef.current = 0;
        setPreviewMode("timeline");
        await persistence.clear();
        // Older workspaces kept takes only. Preserve access and initialize their main edit.
        const takes = await invoke<{ projectPath: string }[]>("list_workspace_recordings", { directory: selectedWorkspace.directory });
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
  useEffect(() => {
    if (!startup || startupHandled.current || !persistence.ready) return;
    startupHandled.current = true;
    void (async () => {
      try {
        switch (startup.kind) {
          case "open": await openFromHub(startup.project); break;
          case "create": {
            const { name, directory, format } = startup.options;
            await activateWorkspace(() => invoke<WorkspaceProject>("create_workspace_project", { name, directory: directory || null, format }));
            break;
          }
          case "browse": await activateWorkspace(() => invoke<WorkspaceProject>("open_workspace_project", { directory: startup.directory })); break;
          case "temporary": await temporaryFromHub(); break;
          case "resume": break;
        }
      } catch (error) { report(error); setHubOpen(true); }
      finally { setStartupPending(false); }
    })();
  }, [persistence.ready, startup]);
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
      uiScale?: number;
      memoFont?: number;
      memoOpacity?: number;
    }>("load_preferences")
      .then((p) => {
        if (p.memo !== undefined) setMemo(p.memo);
        if (p.theme) setTheme(p.theme);
        if (p.uiScale !== undefined) setUiScale(p.uiScale, false);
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
      jobId?: string;
    }>("export-progress", (e) => {
      const run = exportRun.current;
      if (!run || e.payload.jobId !== run.jobId || e.payload.done || e.payload.error) return;
      const progress = Math.max(0, Math.min(1, e.payload.progress || 0));
      setExportProgress((run.index + progress) / run.total);
      setExportMessage(`${run.index + 1}/${run.total} · ${run.label} · ${e.payload.message ? exportStatus(e.payload.message) : t("正在处理视频…")}`);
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
    const next = cloneProject(old);
    fn(next);
    pruneLinks(next);
    const invalid = nonFiniteNumberPath(next, old);
    if (invalid) { report(t("参数 {field} 不是有效数字，已保留修改前的状态。", { field: invalid })); return; }
    if (now - lastEditAt.current > 300) setHistory((h) => [...h.slice(-49), cloneProject(old)]);
    lastEditAt.current = now;
    setFuture([]);
    projectRef.current = next;
    setProject(next);
    setDirty(true);
  }, []);
  /** Continuous edits (colour pickers): update without history, one undo step on commit. */
  const liveBaseline = useRef<Project | null>(null);
  const editLive = useCallback((fn: (p: Project) => void, commit: boolean) => {
    const current = projectRef.current;
    if (!current) return;
    const next = cloneProject(current);
    fn(next);
    const invalid = nonFiniteNumberPath(next, current);
    if (invalid) { report(t("参数 {field} 不是有效数字，已保留修改前的状态。", { field: invalid })); return; }
    if (!liveBaseline.current) liveBaseline.current = current;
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
  async function nativeEdit(action: Record<string, unknown>, trimEdge?: "start" | "end", expectedProject?: Project) {
    if (!projectRef.current) return;
    const generation = editorGeneration.current;
    let previousZoomIds = new Set<string>();
    try {
      await dragCommit.current;
      await transformLatest(() => projectRef.current, async p => {
        await dragCommit.current;
        if (generation !== editorGeneration.current || !p) throw Error(t("工程已切换，此次编辑已取消"));
        if (expectedProject && p !== expectedProject) throw Error(t("项目内容已变化，请重新生成自动运镜。"));
        if (action.type === "autoZoom") previousZoomIds = new Set(p.zooms.map(z => z.id));
        const result=await invoke<Project>("edit_project", { project:p,action });
        if(["trim","rates","reorder"].includes(String(action.type))) return retainTracks(p,result);
        if(action.type==="split"){
          const i=result.segments.findIndex(s=>!p.segments.some(old=>old.id===s.id));
          if(i>0) splitLinks(result,result.segments[i-1].id,result.segments[i].id,Number(action.time));
        }
        if(action.type==="autoZoom") linkGenerated(result,result.zooms.filter(z=>z.origin==="automatic"&&!previousZoomIds.has(z.id)).map(z=>({kind:"zooms",id:z.id})));
        return result;
      }, updated => {
        if (generation !== editorGeneration.current) throw Error(t("工程已切换，此次编辑已取消"));
        edit(next => Object.assign(next, updated));
        if (action.type === "autoZoom") {
          const generated = updated.zooms.filter(z => z.origin === "automatic" && !previousZoomIds.has(z.id));
          if (generated[0]) { setSelectedZoom(generated[0].id); setSelectedEffects([{kind:"zooms",id:generated[0].id}]); setSelectionDomain("effects"); setPanel("motion"); }
          setToast(t("已为所选视频生成 {count} 个自动缩放，其他片段保持不变", {count: generated.length}));
        }
        if (!updated.segments.some(s => s.id === selected)) setSelected(locate(updated, timeRef.current)?.segment.id || updated.segments[0]?.id || "");
        pause();
        seek(trimEdge ? trimPreviewTime(updated, String(action.segmentId), trimEdge) : Math.min(timeRef.current, totalDuration(updated)));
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
          const take = { ...e.payload.project, libraryKind: "recording" };
          if (take.sources) take.sources = take.sources.map(source => ({ ...source, libraryKind: "recording" }));
          void appendRef.current(take).catch(error => {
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
  function trim(start: number, end: number, edge: "start" | "end") {
    if (!currentSegment || !project) return;
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end > resolveSource(project, currentSegment).duration ||
      end - start + 1e-9 < Math.min(currentSegment.sourceDuration,currentSegment.playbackRate/project.fps)
    ) {
      report(t("裁短范围必须位于素材时长内，且至少保留一帧"));
      return;
    }
    if (native) {
      void nativeEdit({
        type: "trim",
        segmentId: selected,
        sourceStart: start,
        sourceEnd: end,
      }, edge);
      return;
    }
    edit((p) => Object.assign(p, retainTracks(p,trimTimelineSegment(p, selected, start, end))));
    pause();
    seek(trimPreviewTime(projectRef.current!, selected, edge));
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
    setPreviewMode(totalDuration(restored) > 0 ? "timeline" : "live");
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
    setPreviewMode(totalDuration(future[0]) > 0 ? "timeline" : "live");
  }
  useEffect(() => {
    if (project && !playingRef.current && !effectGesture) {
      const target = Math.min(timeRef.current, totalDuration(project));
      if (target !== timeRef.current) { timeRef.current = target; setTime(target); }
    }
  }, [project, effectGesture]);
  function pause() {
    playbackClock.stop();
    setTime(timeRef.current);
    if (gpuEnabled) void invoke("gpu_preview_pause").catch(() => {});
    setPlaying(false);
    playingRef.current = false;
  }
  function seek(t: number) {
    hoverPreview.cancel({restore:false});
    setPreviewMode("timeline");
    const p = projectRef.current;
    if (!p) return;
    const target = Math.max(0, Math.min(totalDuration(p), t));
    setTime(target);
    timeRef.current = target;
    if (gpuEnabled && playingRef.current) {
      const session=playbackClock.start(target,totalDuration(p));
      void invoke("gpu_preview_play",{from:target,session}).catch(error=>{
        if(playbackClock.active(session)){pause();report(error);}
      });
    }
  }
  togglePlayRef.current = () => void togglePlay();
  useEffect(() => {
    // Null tells the monitor there is nothing to show (it then goes black, not white).
    // Drags change the project every frame; the monitor only needs the settled result.
    if (!monitorOpen) return;
    const timer = setTimeout(() => void emitTo("monitor", "monitor-project", monitorSnapshot(project)), 100);
    return () => clearTimeout(timer);
  }, [monitorOpen, project]);
  async function togglePlay() {
    setPreviewMode("timeline");
    if (!projectRef.current || !gpuEnabled) return;
    if (playingRef.current) { pause(); return; }
    playingRef.current = true;
    setPlaying(true);
    seek(timeRef.current >= totalDuration(projectRef.current) - 0.03 ? 0 : timeRef.current);
  }
  // While the GPU preview plays, its clock moves the playhead.
  useEffect(() => {
    if (!gpuEnabled) return;
    const unsubscribe=playbackClock.subscribe(()=>{timeRef.current=playbackClock.getSnapshot();});
    const off = listen<{ session:number; time:number; playing:boolean }>("gpu-preview-time", event => {
      if (playingRef.current && playbackClock.update(event.payload)) {
        setTime(event.payload.time);
        playingRef.current=false;
        setPlaying(false);
      }
    });
    return () => { playbackClock.stop(); unsubscribe(); void off.then(f => f()); };
  }, [gpuEnabled,playbackClock]);
  function applyProject(p: Project, path = "", mediaUrl?: string) {
    editorGeneration.current++;
    setBatchExport(false); setBatchIds([]);
    setPreviewMode("timeline");
    pause();
    setProject(p);
    projectRef.current = p;
    setProjectPath(path || (typeof p.workspaceProjectPath === "string" ? p.workspaceProjectPath : ""));
    setDirty(false);
    dirtyRef.current = false;
    setHistory([]);
    setFuture([]);
    setTime(0);
    timeRef.current = 0;
    setSelected(p.segments[0]?.id || "");
    setSelectedZoom("");
    if (mediaUrl) mediaUrls.current.set(p.sourcePath, mediaUrl);
    if (!native) void Promise.all(projectSources(p).map(async source => {
      if (mediaUrls.current.has(source.sourcePath)) return;
      const blob = await loadPreviewMedia(source.id);
      if (blob) mediaUrls.current.set(source.sourcePath, URL.createObjectURL(blob));
    })).then(() => setBrowserMedia(value => value + 1)).catch(report);
  }
  function appendRecording(take: Project, beforeSegmentId?: string, at?: number): Promise<void> {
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
          if (baseline) {
            const additions=adoptTake(merged,baseline,take);
            const target=at ?? clipRanges(baseline.segments).find(r=>r.segment.id===beforeSegmentId)?.start;
            if(target!==undefined){
              const offset=videoDuration(baseline);
              const block=merged.segments.splice(baseline.segments.length);
              for(const s of block) if(s.start!=null)s.start=Math.max(0,s.start-offset);
              insertBlock(merged,block,target,rippleInsert,additions,offset);
            }
          }
          return merged;
        }, (merged, baseline) => {
          if (generation !== editorGeneration.current) throw Error(t("工程已切换，录制仍保存在原项目素材列表"));
          const previousIds = new Set(baseline?.segments.map(segment => segment.id) || []);
          const insertedIndex = merged.segments.findIndex(segment => !previousIds.has(segment.id));
          const start = clipRanges(merged.segments)[insertedIndex]?.start ?? 0;
          pause();
          if (baseline) setHistory(items => [...items.slice(-79), cloneProject(baseline)]);
          setFuture([]);
          projectRef.current = merged;
          setProject(merged);
          if (typeof merged.workspaceProjectPath === "string") setProjectPath(merged.workspaceProjectPath);
          setDirty(true); dirtyRef.current = true;
          setSelected(merged.segments[insertedIndex]?.id || "");
          setSelectedZoom("");
          if (!baseline || at===undefined) seek(start);
          setToast(beforeSegmentId ? t("已插入素材 · 共 {count} 个片段", { count: merged.segments.length }) : t("已追加素材 · 共 {count} 个片段", { count: merged.segments.length }));
        });
      } finally { setAppendBusy(false); }
    });
    appendQueue.current = work;
    return work;
  }
  appendRef.current = appendRecording;
  const sources = useMemo(() => project ? projectSources(project) : [], [project]);
  const autoZoomClipIds = selectionDomain === "effects" ? [] : selectedClipIds;
  const canAutoZoom = useMemo(() => !!project && selectionDomain !== "effects" && hasAutoZoomActivity(project, selectedClips), [project, selectedClips, selectionDomain]);
  async function generateAutoZoom(target: Project, ids: string[], existing: AutoZoomExisting) {
    if (autoZoomRunning.current) return;
    setAutoZoomConfirmation(null);
    if (projectRef.current !== target) { setToast(t("项目内容已变化，请重新生成自动运镜。")); return; }
    autoZoomRunning.current = true;
    setAutoZoomBusy(true);
    try { await nativeEdit({ type: "autoZoom", scale: 1.6, segmentIds: ids, existing }, undefined, target); }
    finally { autoZoomRunning.current = false; setAutoZoomBusy(false); }
  }
  function requestAutoZoom() {
    if (autoZoomRunning.current) return;
    const target = projectRef.current;
    const request = prepareAutoZoom(target, autoZoomClipIds);
    if (request.status === "selectVideo") { setToast(t("请先选择时间轴中的视频片段")); return; }
    if (!native) { setToast(t("自动运镜需要桌面应用")); return; }
    if (request.status === "noActivity") { setToast(t("所选视频没有可用的鼠标记录")); return; }
    if (request.zoomCount) setAutoZoomConfirmation({ project: target!, segmentIds: request.segmentIds, count: request.zoomCount });
    else void generateAutoZoom(target!, request.segmentIds, "preserve");
  }
  // Only media/layout changes restart thumbnail work, not every document edit.
  const previewSourcesKey = JSON.stringify(sources.map(mediaPreviewArgs));
  const [timelineCovers, setTimelineCovers] = useState<Record<string,string>>({});
  const frameAt = useMemo(() => project ? timelineFrames(project,mediaPreviews,timelineCovers) : undefined,
    [project,mediaPreviews,timelineCovers]);
  const coverKey = useMemo(() => savedTimelines.length
    ? JSON.stringify([project?.id, savedTimelines, previewSourcesKey]) : "", [project, previewSourcesKey]);
  useEffect(() => {
    setTimelineCovers({});
    if (!native || !coverKey || !project) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void invoke<Record<string,string>>("timeline_previews", { project }).then(paths => {
        if (active) setTimelineCovers(Object.fromEntries(Object.entries(paths).map(([id,path])=>[id,convertFileSrc(path)])));
      }).catch(() => { /* The source-frame poster remains available. */ });
    }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [native, coverKey]);
  useEffect(() => {
    let active = true;
    for (const source of sources) {
      if (!source.sourcePath) continue;
      const mediaUrl = mediaUrls.current.get(source.sourcePath);
      if (!native && !mediaUrl) continue;
      if (native) void loadMediaPreview(mediaPreviewArgs(source), () => active)
        .then(data => { if (active) setMediaPreviews(cache => ({ ...cache, [source.sourcePath]: {
          thumbnails: data.thumbnails.map(path => path.startsWith("data:") ? path : convertFileSrc(path)), waveform: data.waveform,
        }})); }).catch(() => {});
      else void generateThumbnails(mediaUrl!, thumbnails => { if (active) setMediaPreviews(cache => ({ ...cache, [source.sourcePath]: { thumbnails, waveform: [] } })); });
    }
    return () => { active = false; };
  }, [previewSourcesKey, native, browserMedia]);
  async function appendSourceAsset(id: string, beforeSegmentId?: string, at?:number) {
    const p = projectRef.current;
    if (!p) return;
    const asset = projectSources(p).find(source => source.id === id);
    if (!asset) return;
    assertTimelineInsertion(p, id);
    const take = newProject(asset.name, asset.sourcePath, asset.duration, asset.width, asset.height);
    Object.assign(take, { id: asset.id, sources: [asset], fps: asset.fps, camera: asset.camera, audio: asset.audio, pointerEvents: asset.pointerEvents, screens: asset.screens });
    take.segments[0].sourceId = asset.id;
    await appendRecording(take, beforeSegmentId, at);
  }
  async function insertLibraryItem(id: string, beforeSegmentId?: string, at?:number) {
    if (projectRef.current && projectSources(projectRef.current).some(source => source.id === id)) {
      await appendSourceAsset(id, beforeSegmentId, at); return;
    }
    const take = workspace.recordings.find(item => `take-${item.id}` === id);
    if (!native || !take) throw Error(t("素材已移除或工程已切换，请重新拖入"));
    const generation = editorGeneration.current;
    const incoming = await invoke<Project>("open_project", { path: take.projectPath });
    if (generation !== editorGeneration.current) throw Error(t("工程已切换，已取消插入素材"));
    await appendRecording(incoming, beforeSegmentId, at);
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
          const preview = await loadMediaPreview(mediaPreviewArgs(loaded));
          if (cancelled) break;
          const first = preview.thumbnails[0];
          setTakePreviews(cache => ({ ...cache, [take.projectPath]: { project: loaded, thumbnail: first ? (first.startsWith("data:") ? first : convertFileSrc(first)) : undefined } }));
        } catch { /* An unavailable take remains visible and reports its error when opened; it is not re-read on every edit. */ }
      }
    })();
    return () => { cancelled = true; };
  }, [native, standalone, libraryOpen, workspace.recordings, timelineSourceIds]);
  async function mediaProperties(path: string, base: MediaProperties): Promise<MediaProperties> {
    if (!path) return base;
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
      kind: "video" as const, folderId: folderOf(project, source.id, source.libraryKind === "timeline" ? TIMELINES_FOLDER
        : source.libraryKind === "recording" || workspace.recordings.some(take => take.id === source.id) ? RECORDINGS_FOLDER : null),
      onOpen: source.libraryKind === "timeline" ? () => editTimelineObject(source.id) : undefined,
      onExport: source.libraryKind === "timeline" ? (ids:string[]) => openExport(ids) : undefined,
      onReveal: native && !!source.sourcePath ? () => invoke<void>("reveal_path", { path: source.sourcePath }) : undefined,
      timeline: source.libraryKind === "timeline",
      thumbnail: source.libraryKind === "timeline" && project
        ? timelineCovers[source.id] ?? frameAt?.(source.id,0,true) ?? mediaPreviews[source.sourcePath]?.thumbnails[0]
        : mediaPreviews[source.sourcePath]?.thumbnails[0],
      onAppend: () => appendSourceAsset(source.id),
      usedCount: project?.segments.filter(segment => (segment.sourceId || project.id) === source.id).length,
      onRename: (name: string) => renameMaterial(source.id, name), onDelete: () => deleteMaterial(source.id),
      onProperties: () => mediaProperties(source.sourcePath, { name: source.name, duration: source.duration, width: source.width, height: source.height, fps: native ? source.fps : undefined }),
    })),
    ...workspace.recordings.filter(take => !sources.some(source => source.id === take.id)).map(take => ({
      id: `take-${take.id}`, name: take.name, usedCount: 0, kind: "video" as const, folderId: folderOf(project, take.id, RECORDINGS_FOLDER),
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
  ], [sources, workspace.recordings, project, mediaPreviews, timelineCovers, takePreviews, native]);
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
  function markObjects(ids: string[], color: string) {
    void editLibrary(p => { setObjectColors(p,ids,color); return p; }).catch(report);
  }
  /** Image assets become stickers, audio assets become music clips, at `at` seconds. */
  async function placeAsset(assetId: string, at: number) {
    const p = projectRef.current;
    const asset = p?.mediaAssets?.find(item => item.id === assetId);
    if (!p || !asset) return;
    const start = Math.max(0, at);
    if (asset.kind === "image") {
      const sticker = makeSticker(asset.sourcePath, start, Math.max(start + 5, totalDuration(p)), p.stickers?.length || 0);
      sticker.duration = 5;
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
          await appendSourceAsset(added.id, target?.beforeSegmentId,target?.time);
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
    if (projectRef.current && timelineObjects(projectRef.current).some(object => object.id === id)) {
      const clean = timelineObjectName(projectRef.current, name, id);
      edit(p => {
        const object = timelineObjects(p).find(item => item.id === id)!; object.name = clean;
        const source = p.sources?.find(item => item.id === id); if (source) source.name = clean;
      });
      return;
    }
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
  async function cleanUnusedMaterials() {
    const current = projectRef.current;
    if (!current) return;
    pause();
    const ids = unusedMaterialIds(current, workspace.recordings);
    if (!ids.length) { setToast(t("没有未使用的素材")); return; }
    await deleteMaterials(ids, true);
  }
  async function deleteMaterials(requestedIds: string[], unusedOnly = false) {
    const knownSources = projectRef.current ? projectSources(projectRef.current) : [];
    const ids = resolveLibraryDeletionIds(requestedIds, [...knownSources.map(source => source.id), ...(projectRef.current?.mediaAssets || []).map(asset => asset.id)], workspace.recordings.map(take => take.id));
    if (!ids.length) return;
    const library = projectRef.current?.timelineLibrary;
    if (library && (ids.includes(library.activeId || "") || [...library.objects.map(object => object.content), library.main]
      .some(content => content?.segments?.some(segment => ids.includes(segment.sourceId || ""))))) {
      throw Error(t("素材仍被已保存的时间轨道引用，请先移除引用"));
    }
    const takes = workspace.recordings.filter(item => ids.includes(item.id));
    const sources = projectRef.current ? projectSources(projectRef.current).filter(item => ids.includes(item.id)) : [];
    const count = projectRef.current?.segments.filter(segment => ids.includes(segment.sourceId || projectRef.current!.id)).length || 0;
    const label = ids.length === 1 ? t("“{name}”", { name: sources[0]?.name || takes[0]?.name || t("视频") }) : t("选中的 {count} 个素材", { count: ids.length });
    const text = (unusedOnly ? t("从素材库移除 {count} 个未使用素材？", { count: ids.length }) : t("移除{label}？", { label })) + (count ? t("同时移除时间轴中的 {count} 个引用片段。", { count }) : "") + (takes.length ? t("录制工程移入项目的 .trash 回收区，原始视频保留。") : t("不会删除外部原始文件。"));
    const generation = editorGeneration.current;
    const confirmed = await new Promise<boolean>(resolve => setMaterialConfirmation({ text, resolve }));
    if (!confirmed || generation !== editorGeneration.current) return;
    const work = appendQueue.current.catch(() => {}).then(async () => {
      setLibraryBusy(true);
      try {
        await dragCommit.current;
        await persistence.idle();
        const assertUnused = (current: Project | null) => {
          if (!unusedOnly) return;
          const allowed = new Set(current ? unusedMaterialIds(current, workspace.recordings) : []);
          if (ids.some(id => !allowed.has(id))) throw Error(t("素材引用已变化，请重新清理"));
        };
        assertUnused(projectRef.current);
        let canonical: Project | null = null;
        if (sources.length || projectRef.current?.mediaAssets?.some(asset => ids.includes(asset.id))) await transformLatest(() => projectRef.current, async baseline => {
          if (!baseline || generation !== editorGeneration.current) throw Error(t("工程已切换，删除已取消"));
          assertUnused(baseline);
          const persist = native && !!(projectPath || baseline.workspaceProjectPath || projectDirectory);
          canonical = persist ? await saveForEdit(baseline) : baseline;
          let removed = canonical;
          for (const id of ids) {
            if (removed.mediaAssets?.some(asset => asset.id === id)) { removed = removeMediaAsset(removed, id); continue; }
            if (!projectSources(removed).some(source => source.id === id)) continue;
            removed = native ? await invoke<Project>("edit_project", { project: removed, action: { type: "removeSource", sourceId: id } }) : removeSource(removed, id);
          }
          if (removed.timelineLibrary) removed.timelineLibrary.objects = removed.timelineLibrary.objects.filter(object => !ids.includes(object.id));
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
    const minimum = Math.min(s.sourceDuration,s.playbackRate/(p.fps || 30));
    const step = direction * s.playbackRate / (p.fps || 30), limit = resolveSource(p, s).duration;
    const sourceStart = edge === "start" ? Math.max(0, Math.min(s.sourceStart + s.sourceDuration - minimum, s.sourceStart + step)) : s.sourceStart;
    const sourceEnd = edge === "end" ? Math.max(sourceStart + minimum, Math.min(limit, s.sourceStart + s.sourceDuration + step)) : s.sourceStart + s.sourceDuration;
    edit(next => Object.assign(next, retainTracks(next,trimTimelineSegment(next, id, sourceStart, sourceEnd))));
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
  function openResourceDirectory() { void invoke("open_project_resources", { project: projectRef.current }).catch(report); }
  async function loadResources(): Promise<ResourceOverview> {
    await dragCommit.current;
    await persistence.idle();
    const baseline = projectRef.current;
    if (!baseline) throw Error(t("请先打开项目。"));
    return invoke<ResourceOverview>("project_resources_overview", { project: baseline });
  }
  async function cleanResources(overview: ResourceOverview, ids: string[]) {
    const result = await invoke<{ project: Project; projectPath: string; deleted: number; bytes: number; failures: string[] }>("cleanup_project_resources", { project: projectRef.current, token: overview.token, ids });
    pause(); projectRef.current = result.project; setProject(result.project); setProjectPath(result.projectPath);
    setHistory([]); setFuture([]); effectClipboard.current = null; timelineClipboard.current = null; liveBaseline.current = null;
    setGapId(""); setSelectedClips([]); setPrimarySelected(""); setSelectedEffects([]); setSelectedZoom(""); setSelectedEffectId("");
    setDirty(false); dirtyRef.current = false;
    return result;
  }
  async function saveForEdit(project: Project): Promise<Project> {
    requireFiniteProjectNumbers(project);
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
  // Development builds only: let test scripts open a project folder by path.
  if (location.hostname === "localhost") {
    (window as unknown as { __dogscDev?: object }).__dogscDev = {
      open: async (path: string) => applyProject(await invoke<Project>("open_project", { path }), path),
      play: () => togglePlayRef.current(),
      seek: (value: number) => { pause(); seek(value); },
      time: () => timeRef.current,
      playing: () => playingRef.current,
    };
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
    if (project.timelineLibrary?.activeId) { await saveTimelineObject(); return; }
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
    const loc = locate(project, timeRef.current);
    if (!loc) return;
    const delta = loc.source - loc.segment.sourceStart;
    if (Math.min(delta,loc.segment.sourceDuration-delta) / loc.segment.playbackRate + 1e-9 < 1 / project.fps) {
      setToast(t("分割后两侧都要至少保留一帧"));
      return;
    }
    if (native) { void nativeEdit({ type:"split",time:timeRef.current }); return; }
    const id = uid();
    edit((p) => {
      const s = p.segments[loc.index];
      p.segments.splice(
        loc.index,
        1,
        { ...s, sourceDuration: delta },
        {
          ...s,
          id, start: undefined,
          sourceStart: s.sourceStart + delta,
          sourceDuration: s.sourceDuration - delta,
        },
      );
      splitLinks(p,s.id,id,timeRef.current);
    });
    setSelected(id);
    pause();
  }
  function removeSegment(ripple = false) {
    if (!project) return;
    if (selectedGap) {
      edit(p => closeGap(p,selectedGap.id));
      setGapId(""); pause(); seek(selectedGap.start); return;
    }
    const ids = selectionDomain === "effects" ? [] : selectedClipIds;
    if (!ids.length && !selectedEffects.length) return;
    edit(p => {
      if (selectionDomain !== "clips") deleteSelectedEffects(p,selectedEffects);
      deleteClips(p,ids,ripple);
    });
    setSelected(""); setSelectedZoom(""); setSelectedEffectId(""); pause();
  }
  const [editingSubtitle, setEditingSubtitle] = useState<string | null>(null);
  const [allSubtitleStyles, setAllSubtitleStyles] = useState(false);
  useEffect(() => setAllSubtitleStyles(false), [selectedEffectId, project?.id, project?.timelineLibrary?.activeId]);
  const subtitleBaseline = useRef<Project | null>(null);
  /** New subtitle at the playhead, selected and open for typing on the canvas. */
  function addSubtitle() {
    const p = projectRef.current;
    if (!p) return;
    const at = Math.max(0, timeRef.current);
    const item = makeSubtitle(at, at + 3);
    edit(next => { next.subtitles = [...((next.subtitles as Subtitle[] | undefined) || []), item]; });
    pause(); seek(item.start + 0.01);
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
    if (patch.x !== undefined || patch.y !== undefined) {
      setAllSubtitleStyles(false);
      applySubtitleStyle(next, id, { ...(patch.x !== undefined ? { x:patch.x } : {}), ...(patch.y !== undefined ? { y:patch.y } : {}) });
    }
    projectRef.current = next; setProject(next); setDirty(true); dirtyRef.current = true;
  }
  async function importSrt() {
    try {
      const path = await open({ multiple: false, filters: [{ name: t("SRT 字幕"), extensions: ["srt"] }] });
      if (!path || !projectRef.current) return;
      const items = parseSrt(await invoke<string>("read_srt_file", { path }));
      if (!items.length) { report(t("没有在文件中找到字幕")); return; }
      edit(next => { next.subtitles = [...((next.subtitles as Subtitle[] | undefined) || []), ...items]; });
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
  /** Make the subtitle track at export size and attach it to the project for this export. */
  async function withSubtitleTrack(p: Project, width: number, height: number): Promise<Project> {
    const next = cloneProject(p);
    const list = await renderSubtitleTrack(next, width, height);
    if (list) next.exportSubtitleTrack = list;
    for (const object of timelineObjects(next)) {
      const child = withoutDisabledTracks(objectProject(next, object.id));
      const track = await renderSubtitleTrack(child, child.width, child.height);
      if (track) Object.assign(object.content, { exportSubtitleTrack: track });
    }
    return next;
  }
  /** Track "+" buttons: a default item at the playhead, selected for editing. */
  async function addTrackItem(kind: EffectKind) {
    const p = projectRef.current;
    if (!p) return;
    const length = isContentTrack(kind) ? Math.max(totalDuration(p), timeRef.current + 5) : videoDuration(p);
    if (!isContentTrack(kind) && length <= 0) return;
    const at = isContentTrack(kind) ? Math.max(0, timeRef.current) : Math.min(timeRef.current, Math.max(0, length - 0.2));
    if (kind === "zooms") { addZoom(); setPanel("motion"); return; }
    let item: { id: string } | null = null;
    try {
      if (kind === "screenMotions") item = makeScreenMotion(at, length);
      else if (kind === "redactions") item = makeRedaction(at, length);
      else if (kind === "cameraMotions") item = makeCameraMotion(at, length, { ...modelDefaults.camera, ...p.camera });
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
    edit(project => {
      // A new camera motion is in the macOS layout; an older camera joins it.
      if (kind === "cameraMotions") placeCamera(project, resolveCanvasRatio(project.canvas, project.width, project.height));
      (project as unknown as Record<string, { id: string }[]>)[kind] = [...((project[kind] as { id: string }[] | undefined) || []), created];
    });
    setCollapsedTracks(value => ({ ...value, [kind]: false }));
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    setSelectedEffects([{ kind, id: created.id }]);
    setSelectedEffectId(created.id);
    setPanel(({ screenMotions: "screen3d", cameraMotions: "camera", stickers: "sticker", redactions: "redaction", music: "sound", subtitles: "subtitle" } as const)[kind]);
  }
  function addZoom() {
    if (!project) return;
    const length = videoDuration(project);
    if (length <= 0) return;
    const motion = motionOf(project);
    const z: Zoom = {
      id: uid(),
      start: Math.min(timeRef.current, Math.max(0, length - 0.2)),
      duration: Math.min(3, Math.max(0.2, length - timeRef.current)),
      scale: 1.5,
      x: 0.5,
      y: 0.5,
      transition: motion.defaultZoomTransitionDuration,
      exitDuration: motion.defaultZoomTransitionDuration,
      easing: motion.defaultZoomEasing,
      origin: "manual",
    };
    edit((p) => p.zooms.push(z));
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    setSelectedEffects([{kind:"zooms",id:z.id}]); effectAnchor.current = {kind:"zooms",id:z.id};
    setSelectedZoom(z.id);
    setPanel("motion");
    pause();
    setTimeout(() => seek(z.start + Math.min(z.transition, z.duration)), 0);
  }
  function addMarker(at = timeRef.current) {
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
  function selectedZoomIds() { const ids = selectedEffects.filter(item => item.kind === "zooms").map(item => item.id); return ids.length ? ids : [selectedZoom]; }
  function editSelectedZooms(change: (zoom: Zoom) => void) { const ids = selectedZoomIds(); edit(p => p.zooms.filter(z => ids.includes(z.id)).forEach(change)); }
  function zoomEdit(key: string, value: number | string) {
    editSelectedZooms(z => {
      Object.assign(z, { [key]: value });
      // An explicit transition length replaces the one kept through edits.
      if (key === "transition") delete z.preferredEnterDuration;
      if (key === "exitDuration") delete z.preferredExitDuration;
    });
    previewZoomTarget();
  }
  function previewZoomTarget() {
    if (playingRef.current) return;
    const z = projectRef.current?.zooms.find((x) => x.id === selectedZoom);
    if (z) seek(z.start + Math.min(z.transition, z.duration));
  }
  function copyTimelineSelection(ids = selectedClipIds, effects = selectedEffects) {
    if (!projectRef.current) return;
    try {
      timelineClipboard.current = copyTimeline(projectRef.current, ids, effects);
      effectClipboard.current = effects.length ? copyEffects(projectRef.current, effects) : null;
      setToast(t("已复制 {count} 个片段", { count: timelineClipboard.current.segments.length + (timelineClipboard.current.effects?.items.length || 0) }));
    } catch (error) { report(error); }
  }
  async function pasteTimelineSelection(at = timeRef.current) {
    const baseline = projectRef.current, copied = timelineClipboard.current;
    if (!baseline || !copied || dragCommit.current) return;
    try {
      const result = pasteTimeline(baseline, copied, at,rippleInsert);
      if (native) {
        const paths = [...new Set(copied.effects?.items.filter(item => item.kind === "stickers" || item.kind === "music")
          .map(item => item.effect.sourcePath as string).filter(Boolean) || [])];
        await Promise.all(paths.map(path => invoke("import_asset", { path })));
      }
      if (projectRef.current !== baseline || dragCommit.current) throw Error(t("粘贴期间时间轴已改变，请重新粘贴。"));
      edit(next => Object.assign(next, result.project));
      setSelectedClips(result.clips); setPrimarySelected(result.clips[0] || "");
      setSelectedEffects(result.selection); effectAnchor.current = result.selection[0] || null;
      setSelectionDomain(result.clips.length ? result.selection.length ? "mixed" : "clips" : "effects");
      const first = result.selection[0];
      if (first?.kind === "zooms") setSelectedZoom(first.id);
      else if (first) setSelectedEffectId(first.id);
      if (!result.clips.length && first) setPanel(({zooms:"motion",screenMotions:"screen3d",cameraMotions:"camera",stickers:"sticker",redactions:"redaction",music:"sound",subtitles:"subtitle"} as const)[first.kind]);
      pause(); seek(result.time);
      setToast(t("已粘贴 {count} 个片段", { count: result.clips.length + result.selection.length }));
    } catch (error) { report(error); }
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
    function transport(e: KeyboardEvent) {
      if (!projectRef.current || standalone || resourcesOpen || modal || projectChooser || clipMenu || hubOpen ||
          materialConfirmation || autoZoomConfirmation || dragCommit.current) return;
      handlePlaybackSpace(e, togglePlayRef.current);
    }
    function key(e: KeyboardEvent) {
      // Component-library popups own their keyboard interaction, including Escape.
      if (e.defaultPrevented || (e.target as HTMLElement).closest?.('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="menubar"]')) return;
      if ((e.target as HTMLElement).closest?.(".material-sidebar")) return;
      // A drag owns a baseline until release; edits here would be overwritten by its next frame.
      if (dragCommit.current) { e.preventDefault(); return; }
      if (standalone === "region") return;
      if (materialConfirmation) {
        if (e.key === "Escape") { e.preventDefault(); materialConfirmation.resolve(false); setMaterialConfirmation(null); }
        return;
      }
      if (autoZoomConfirmation) {
        if (e.key === "Escape") { e.preventDefault(); setAutoZoomConfirmation(null); }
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
      if (resourcesOpen || modal || standalone || projectChooser || clipMenu || hubOpen) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "u") { e.preventDefault(); toggleMonitor(); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") { e.preventDefault(); setShowStats(value => !value); return; }
      const target = e.target as HTMLElement;
      if (target.closest("input,textarea,select,[contenteditable=true],[role=slider]")) return;
      const keyName = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && keyName === "a" && project) {
        if (selectionDomain === "mixed") { e.preventDefault(); setSelectedEffects(effectSelectionOrder(project)); setSelectedClips(project.segments.map(segment=>segment.id)); return; }
        if (selectionDomain === "effects") { e.preventDefault(); setSelectedEffects(effectSelectionOrder(project)); return; }
        e.preventDefault(); setSelectedClips(project.segments.map(segment => segment.id));
        setPrimarySelected(selected || project.segments[0]?.id || ""); return;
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
        if (selectedTransition) { edit(p=>setVideoTransition(p,selectedTransition,null)); setSelectedTransition(""); }
        else removeSegment(e.shiftKey);
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && keyName === "c" && (selectedEffects.length || selectedClipIds.length)) {
        e.preventDefault();
        copyTimelineSelection();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && keyName === "v" && (timelineClipboard.current || effectClipboard.current)) {
        e.preventDefault();
        if (e.repeat) return;
        if (e.shiftKey) void pasteTimelineEffects(true);
        else if (timelineClipboard.current) void pasteTimelineSelection();
        else void pasteTimelineEffects(false);
        return;
      }
      // Holding M creates one bookmark, not one per key repeat.
      if (keyName === "m" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) addMarker();
      if (keyName === "t" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) { e.preventDefault(); addSubtitle(); }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        pause();
        seek(timeRef.current - 1 / (project?.fps || 30));
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        pause();
        seek(timeRef.current + 1 / (project?.fps || 30));
      }
    }
    window.addEventListener("keydown", key);
    window.addEventListener("keydown", transport, true);
    return () => {
      window.removeEventListener("keydown", transport, true);
      window.removeEventListener("keydown", key);
    };
  }, [project, time, playing, history, future, selected, selectedClips, selectedEffects, selectionDomain, gapId, selectedTransition, rippleInsert, clipMenu, panel, zoom, modal, standalone, projectChooser, materialConfirmation, autoZoomConfirmation, pps, snap, hubOpen, resourcesOpen]);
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
  const ratio = project ? resolveCanvasRatio(project.canvas, project.width, project.height) : 16 / 9;
  previewRatio.current = ratio;
  const format = project ? projectFormat(project) : null;
  const exportFormat = project ? projectFormat(project) : null;
  const exportFps = videoFormat === "gif" && !audioOnly ? gifFps : exportFormat?.fps ?? 30;
  const exportDimensions = exportFormat ? formatExportDimensions(exportFormat, videoFormat === "gif" && !audioOnly ? Math.min(exportScale, gifWidth/Math.max(exportFormat.width,exportFormat.height)) : exportScale) : { width: 1920, height: 1080 };
  const exportTracks=useMemo(()=>modal==="export" && project ? timelineObjects(project).map(object=>{
    const doc=project.timelineLibrary?.activeId===object.id?project:objectProject(project,object.id);
    return {id:object.id,name:object.name,color:project.objectColors?.[object.id],duration:totalDuration(doc),format:projectFormat(doc)};
  }):[],[modal,project]);
  const exportDuration=batchExport ? exportTracks.reduce((sum,item)=>sum+(batchIds.includes(item.id)?item.duration:0),0) : totalDuration(project);
  const outputProject = useMemo(() => withoutDisabledTracks(project), [project]);
  const evaluate = useMemo(
    () => (outputProject ? createSceneEvaluator(outputProject) : null),
    [outputProject],
  );
  const sceneTime = Math.min(previewTime, Math.max(0, duration - 0.00001));
  const scene = evaluate?.(sceneTime) || null;
  // Draw directly on the editor canvas while adjusting subtitles. Playback
  // and the separate monitor need the text baked into the GPU frame.
  const subtitleInteractive = viewportTool === "transform" || (panel === "subtitle" && !viewportTool);
  const canvasSubtitles = !playing && !monitorOpen && (panel === "subtitle" || viewportTool === "transform");
  const subtitleWidth = Math.round(1080 * ratio / 2) * 2;
  const subtitleKey = useMemo(() => gpuEnabled && outputProject
    ? JSON.stringify([outputProject.id, outputProject.subtitles || [], outputProject.subtitleStyle ?? null, totalDuration(outputProject), subtitleWidth])
    : "", [gpuEnabled, outputProject, subtitleWidth]);
  const nestedSubtitleKey = useMemo(() => gpuEnabled && outputProject
    ? JSON.stringify(timelineObjects(outputProject).map(o => [o.id, o.content.subtitles || [], o.content.subtitleStyle, o.content.width, o.content.height, o.content.disabledTracks, totalDuration(objectProject(outputProject,o.id))]))
    : "", [gpuEnabled, outputProject]);
  const subtitleOwner = JSON.stringify([outputProject?.id, outputProject?.timelineLibrary?.activeId]);
  const [previewSubtitles, setPreviewSubtitles] = useState<{ owner:string; track:string|null } | null>(null);
  const [nestedSubtitles, setNestedSubtitles] = useState<Record<string,string>>({});
  const subtitleProject = useRef(outputProject);
  subtitleProject.current = outputProject;
  // Changing transport mode reuses the prepared subtitle track. Only edits
  // to subtitle inputs should schedule another rasterization.
  const subtitleDelay = useRef(0);
  subtitleDelay.current = canvasSubtitles ? 150 : 0;
  useEffect(() => {
    const p = subtitleProject.current;
    if (!subtitleKey || !p) return;
    let active = true;
    const timer = setTimeout(() => {
      void renderSubtitleTrack(p, subtitleWidth, 1080, () => active).then(track => {
        if (active) setPreviewSubtitles({owner:subtitleOwner,track});
      }).catch(error => { if (active) console.error("Subtitle track:", error); });
    }, subtitleDelay.current);
    return () => { active = false; clearTimeout(timer); };
  }, [subtitleKey, subtitleOwner, subtitleWidth]);
  useEffect(() => {
    const p = subtitleProject.current;
    if (!nestedSubtitleKey || !p) return;
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        const tracks: Record<string,string> = {};
        for (const object of timelineObjects(p)) {
          if (!active) return;
          const child = withoutDisabledTracks(objectProject(p, object.id));
          const track = await renderSubtitleTrack(child, child.width, child.height, () => active);
          if (track) tracks[object.id] = track;
        }
        if (active) setNestedSubtitles(tracks);
      })().catch(error => { if (active) console.error("Subtitle track:", error); });
    }, 0);
    return () => { active = false; clearTimeout(timer); };
  }, [nestedSubtitleKey]);
  const gpuProject = useMemo(() => {
    if (!outputProject) return null;
    const track = !canvasSubtitles && previewSubtitles?.owner === subtitleOwner && hasSubtitles(outputProject) ? previewSubtitles.track : null;
    if (!track && !Object.keys(nestedSubtitles).length && !outputProject.exportSubtitleTrack) return outputProject;
    const next = { ...outputProject };
    if (track) next.exportSubtitleTrack = track;
    else delete next.exportSubtitleTrack;
    if (next.timelineLibrary) {
      next.timelineLibrary = { ...next.timelineLibrary, objects: next.timelineLibrary.objects.map(object => {
        const path = nestedSubtitles[object.id];
        return path ? { ...object, content:{ ...object.content, exportSubtitleTrack:path } } : object;
      }) };
    }
    return next;
  }, [outputProject, previewSubtitles, subtitleOwner, nestedSubtitles, canvasSubtitles]);
  const [gpuCanvas, setGpuCanvas] = useState<HTMLDivElement | null>(null);
  // Preview quality, remembered on this computer: the export's size, ½ or ¼.
  const [previewQuality, setPreviewQuality] = useState(() => {
    const saved = Number(localStorage.getItem("dogsc.previewQuality"));
    return [1, 0.5, 0.25].includes(saved) ? saved : 1;
  });
  useEffect(() => { localStorage.setItem("dogsc.previewQuality", String(previewQuality)); }, [previewQuality]);
  const [showCanvasFrame, setShowCanvasFrame] = useState(() => localStorage.getItem("dogsc.showCanvasFrame") !== "false");
  useEffect(() => { localStorage.setItem("dogsc.showCanvasFrame", String(showCanvasFrame)); }, [showCanvasFrame]);
  const [showTimelineCache, setShowTimelineCache] = useState(() => localStorage.getItem("dogsc.showTimelineCache") === "true");
  useEffect(() => { localStorage.setItem("dogsc.showTimelineCache", String(showTimelineCache)); }, [showTimelineCache]);
  const gpuPreview = useGpuPreview({
    quality: previewQuality,
    cacheRanges: showTimelineCache,
    enabled: gpuEnabled,
    canvas: showLive ? null : gpuCanvas,
    project: gpuProject,
    time: previewTime,
    playing,
    currentTime: () => hoverPreview.hoverTime ?? timeRef.current,
    gain: muted ? 0 : volume,
  });
  const cachedTimelineRanges = useMemo(() => showTimelineCache ? timelineCacheRanges(project, gpuPreview.cachedSources) : [], [showTimelineCache, project, gpuPreview.cachedSources]);
  const canvasWidth = Math.min(previewSize.width, previewSize.height * ratio),
    canvasHeight = canvasWidth / ratio;
  const canvasBackground = project?.canvas.background.startsWith("image:")
    ? `url("${convertFileSrc(project.canvas.background.slice(6))}") center / cover`
    : backgroundPreview(project?.canvas.background);
  function newExportRun(total: number): ExportRun {
    const run = { cancelled: false, jobId: "", index: 0, total: Math.max(1, total), label: "" };
    exportRun.current = run;
    setExporting(true); setExportDone(false); setExportProgress(0); setExportedPaths([]); setExportMessage(t("正在准备编码器…"));
    return run;
  }
  async function encodeProject(doc: Project, path: string, run: ExportRun, scale: number, audio: boolean, quality: ExportQuality) {
    if (run.cancelled) throw Error(t("已取消导出"));
    const format = projectFormat(doc), gif = path.toLowerCase().endsWith(".gif");
    if(gif && (!Number.isFinite(gifWidth) || gifWidth<2 || gifWidth>1280 || !Number.isInteger(gifFps) || gifFps<1 || gifFps>20 || !Number.isFinite(gifStart) || !Number.isFinite(gifEnd) || gifStart<0 || gifEnd<=gifStart || Math.min(gifEnd,totalDuration(doc))-gifStart>15)) throw Error(t("GIF需满足：长边不超过1280px、1–20fps，导出范围不超过15秒。"));
    const size = formatExportDimensions(format, gif ? Math.min(scale, Math.min(1280, gifWidth) / Math.max(format.width, format.height)) : scale);
    const { width, height } = size, fps = gif ? Math.min(20, Math.max(1, gifFps)) : format.fps;
    const rendered = withoutDisabledTracks(doc);
    const prepared = audio ? rendered : await withSubtitleTrack(rendered, width, height);
    if (gif) { prepared.exportRangeStart = gifStart; prepared.exportRangeEnd = Math.min(gifEnd, totalDuration(doc)); prepared.gifLoop = gifLoop; }
    if (path.toLowerCase().endsWith(".mp4") && prepared.canvas.background === "transparent") prepared.canvas = { ...prepared.canvas, background: "#000000" };
    if (run.cancelled) throw Error(t("已取消导出"));
    run.jobId = uid();
    setExportMessage(`${run.index + 1}/${run.total} · ${run.label} · ${t("正在准备编码器…")}`);
    await invoke("export_project", { project: prepared, jobId: run.jobId,
      options: { outputPath: path, width, height, fps, audioOnly: audio, quality } });
    if (run.cancelled) throw Error(t("已取消导出"));
    return { width, height, fps };
  }
  async function saveTimelineObject(name?: string): Promise<boolean> {
    if (!native || !projectRef.current || exportRun.current || libraryBusy) return false;
    const original = projectRef.current, activeId = original.timelineLibrary?.activeId;
    if (name === undefined && !activeId) return true;
    if (name === undefined && sameTimelineContent(timelineObjects(original).find(item => item.id === activeId)?.content, timelineContent(original))) {
      try { await persistence.saveNow(); return true; } catch { return false; }
    }
    const generation = editorGeneration.current;
    try {
      if (name !== undefined) name = timelineObjectName(original, name);
      if (totalDuration(original) <= 0) throw Error(t("时间轨道没有可保存的内容"));
      setUpdatingTimeline(name === undefined); setTimelineError(""); pause(); setModal("timeline-save");
      setLibraryBusy(true);
      await appendQueue.current; await dragCommit.current; await persistence.idle();
      if (generation !== editorGeneration.current) throw Error(t("工程已切换，此次编辑已取消"));
      let next = normalizeTimelineProject(await saveForEdit(projectRef.current!));
      const baseline = cloneProject(next);
      next = commitActiveTimeline(next);
      if (name !== undefined) {
        next = nestCurrentTimeline(next, name);
      }
      next = syncTimelineSources(next);
      if (generation !== editorGeneration.current) throw Error(t("工程已切换，此次编辑已取消"));
      next = await saveForEdit(next);
      projectRef.current = next; setProject(next);
      if (name !== undefined) {
        setSelected(next.segments[0]?.id || ""); setSelectedEffects([]); setSelectedZoom(""); setSelectedEffectId("");
        setLibraryReveal({ id: next.segments[0].sourceId!, nonce: Date.now() });
      }
      if (typeof next.workspaceProjectPath === "string") setProjectPath(next.workspaceProjectPath);
      setHistory(items => [...items.slice(-49), baseline]); setFuture([]);
      setDirty(false); dirtyRef.current = false;
      setModal(null); setToast(t(name === undefined ? "时间轨道已保存，所有父级引用已更新" : "已保存到素材库“时间轨道”"));
      return true;
    } catch (error) {
      const message = translateMessage(String(error));
      setTimelineError(message); return false;
    } finally {
      setLibraryBusy(false);
    }
  }
  async function editTimelineObject(id: string | null) {
    if (exportRun.current || !projectRef.current || projectRef.current.timelineLibrary?.activeId === id) return;
    if (projectRef.current.timelineLibrary?.activeId && !await saveTimelineObject()) return;
    await appendQueue.current; await dragCommit.current; await persistence.idle();
    const current = projectRef.current;
    if (!current) return;
    const next = openTimelineObject(current, id);
    pause(); editorGeneration.current++;
    projectRef.current = next; setProject(next); setDirty(true); dirtyRef.current = true;
    setHistory([]); setFuture([]); setSelected(next.segments[0]?.id || "");
    setSelectedEffects([]); setSelectedZoom(""); seek(0); setPreviewMode("timeline");
  }
  async function beginExport() {
    if (!projectRef.current || exportRun.current) return;
    if (!native) { report(t("请在 Windows 桌面应用中导出视频")); return; }
    if (projectRef.current.timelineLibrary?.activeId && !await saveTimelineObject()) return;
    setModal("export");
    let run: ExportRun | null = null;
    try {
      const doc = commitActiveTimeline(projectRef.current);
      const stamp=new Date();
      const tasks: ExportTask[] = batchExport
        ? timelineExportTasks(doc,batchIds).map(task=>({...task,name:batchName(doc.name,task.name,projectFormat(task.project),stamp)}))
        : [{ id: "current", name: exportBaseName(stamp), project: cloneProject(doc) }];
      if (!tasks.length) throw Error(t("请至少勾选一个时间轨道"));
      run = newExportRun(tasks.length); rememberExport({});
      await runExportQueue(tasks, run, async task => {
        run!.label = task.name;
        const path = await invoke<string>("export_target", { directory: exportFolder, projectDirectory: exportProjectFolder,
          name: task.name, extension: audioOnly ? "m4a" : videoFormat });
        setExportPath(path);
        const facts = await encodeProject(task.project, path, run!, exportScale, audioOnly, exportQuality);
        addExportRecord({ path, at: Date.now(), project: doc.name, audioOnly, ...facts, quality: exportQuality, duration: totalDuration(task.project) });
        setExportedPaths(paths => [...paths, path]);
        setExportProgress((run!.index + 1) / run!.total);
        if (task.id === "current" && !audioOnly && exportPackage) {
          void invoke<string>("save_project_cover", { package: exportPackage, video: path, time: timeRef.current })
            .then(cover => setExportCover(`${convertFileSrc(cover)}?v=${Date.now()}`)).catch(() => {});
        }
      });
      if (run.cancelled) { setExportMessage(t("已取消导出")); return; }
      setExportProgress(1); setExportDone(true); setExportMessage(t("导出完成")); setExportTargetKey(key => key + 1);
    } catch (error) {
      const message = run?.cancelled ? t("已取消导出") : exportStatus(error instanceof Error ? error.message : String(error));
      if (!run?.cancelled) report(message);
      setExportMessage(message);
    } finally { if (run) { exportRun.current = null; setExporting(false); } }
  }
  async function cancelExport() {
    const run = exportRun.current;
    if (!run) return;
    run.cancelled = true;
    setExportMessage(t("正在取消…"));
    try { await invoke("cancel_export"); } catch (error) { report(error); }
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
    seek(current.segments.slice(0, toIndex).reduce(clipEnd, 0));
  }
  /** Alt+drag on the video track: copies of the clips are inserted at the drop point. */
  function duplicateSegments(ids: string[], insertionTime: number) {
    const baseline = projectRef.current;
    if (!baseline) return;
    let next:Project,copies:Project["segments"];
    try {
      const result=pasteTimeline(baseline,copyTimeline(baseline,ids,[]),insertionTime,rippleInsert);
      next=result.project; copies=next.segments.filter(s=>result.clips.includes(s.id));
    } catch(error){report(error);return;}
    edit(p => Object.assign(p, next));
    setSelectionDomain("clips"); setSelectedEffects([]); setSelectedClips(copies.map(copy => copy.id));
    setPrimarySelected(copies[0].id);
    pause(); setPreviewMode("timeline");
    setToast(t("已复制 {count} 个片段", { count: copies.length }));
  }
  function reorderSegments(ids: string[], toIndex: number) {
    const baseline = projectRef.current;
    if (!baseline) return;
    const next = reorderTimelineSegments(baseline, ids, toIndex);
    if (next.segments.every((segment,index) => segment.id === baseline.segments[index]?.id)) return;
    edit(p => Object.assign(p, retainTracks(p,reorderTimelineSegments(p, ids, toIndex))));
    setSelectionDomain("clips"); setSelectedEffects([]); setSelectedClips(ids);
    setPrimarySelected(ids.includes(selected) ? selected : ids[0]);
    pause(); setPreviewMode("timeline");
    seek(clipRanges(next.segments)[toIndex]?.start ?? 0);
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
    const startX = e.clientX;
    let changed = false;
    const head = playbackClock.getSnapshot();
    const mixedIds=edge==="move" && selectionDomain==="mixed" && selectedGroup===selectedEffects ? selectedClipIds : [];
    const mixedRanges=clipRanges(baseline.segments).filter(r=>mixedIds.includes(r.segment.id));
    const moving=followers(baseline,mixedIds,selectedGroup);
    const targets = snap ? dragTargets(baseline,head,pps,moving,mixedIds) : undefined;
    const copyTargets = snap ? dragTargets(baseline,head,pps) : undefined;
    const offsets = effectEdges(baseline,selectedGroup).map(t=>t-item.start);
    const mixedOffsets=[...effectEdges(baseline,moving),...mixedRanges.flatMap(r=>[r.start,r.end])].map(t=>t-item.start);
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
      const mixed=!copying && mixedRanges.length>0;
      if (!changed || modeChanged) {
        setSelectionDomain(mixed?"mixed":"effects"); setSelectedClips(mixed?mixedIds:[]);
        setPrimarySelected(mixed?mixedIds[0]:""); setSelectedEffects(group);
        setPreviewMode("timeline"); setEffectGesture({items:group,edge});
      }
      changed = true;
      if (edge === "move") {
        const snapped = snapEdges(item.start+delta,mixed?mixedOffsets:offsets,copying ? copyTargets : targets);
        let actual:number;
        if(mixed){
          const dx=Math.max(snapped.value,-Math.min(...mixedOffsets))-item.start;
          moveVideoSelection(next,mixedIds,mixedRanges[0].start+dx,group);
          actual=target.start-item.start;
        }else actual=moveSelectedEffects(next, group, snapped.value - item.start, videoDuration(baseline));
        setSnapGuide(Math.abs(actual - (snapped.value - item.start)) < 1e-6 ? snapped.guide : null);
      } else if (edge === "start") {
        const snapped = snapEdges(item.start + delta,[0],targets),
          end = item.start + item.duration;
        const earliest = kind === "music" && "sourceStart" in item ? Math.max(0, item.start - item.sourceStart) : 0;
        target.start = Math.max(earliest, Math.min(end - 0.05, snapped.value));
        target.duration = end - target.start;
        if (kind === "music" && "sourceStart" in target && "sourceStart" in item)
          target.sourceStart = item.sourceStart + target.start - item.start;
        setSnapGuide(Math.abs(target.start-snapped.value)<1e-8 ? snapped.guide : null);
      } else {
        const snapped = snapEdges(item.start + item.duration + delta,[0],targets);
        target.duration = Math.max(
          0.05,
          Math.min(isContentTrack(kind) ? (kind === "music" && "sourceDuration" in item && "sourceStart" in item ? item.sourceDuration - item.sourceStart : Infinity) : videoDuration(baseline) - item.start, snapped.value - item.start),
        );
        setSnapGuide(Math.abs(target.start+target.duration-snapped.value)<1e-8 ? snapped.guide : null);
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
      if (event.type === "pointerup" && (changed || pendingMove)) applyMove(event as PointerEvent);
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
    seek(trimPreviewTime(baseline, id, edge));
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
            segment.sourceStart + segment.sourceDuration - Math.min(segment.sourceDuration,segment.playbackRate/baseline.fps),
            segment.sourceStart + delta,
          ),
        );
      else
        sourceEnd = Math.max(
          segment.sourceStart + Math.min(segment.sourceDuration,segment.playbackRate/baseline.fps),
          Math.min(
            resolveSource(baseline, segment).duration,
            segment.sourceStart + segment.sourceDuration + delta,
          ),
        );
      setTrimFeedback({ id, edge, start: sourceStart, end: sourceEnd });
      const next = retainTracks(baseline,trimTimelineSegment(baseline, id, sourceStart, sourceEnd));
      projectRef.current = next;
      setProject(next);
      seek(trimPreviewTime(next, id, edge));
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
          retainTracks(baseline,updated);
          setProject(updated);
          projectRef.current = updated;
        }
        setHistory((h) => [...h.slice(-49), baseline]);
        setFuture([]);
        setSelected(id);
        setDirty(true);
        dirtyRef.current = true;
        seek(trimPreviewTime(projectRef.current!, id, edge));
      } catch (error) {
        setProject(baseline);
        projectRef.current = baseline;
        seek(startTime);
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
  const stableEffectContextMenu = useStableCallback((kind: EffectKind, item: TrackEffect, event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault(); event.stopPropagation();
    const target = { kind, id: item.id }, keep = selectedEffects.some(s => s.kind === kind && s.id === item.id);
    if (!keep) selectTimelineEffect(kind, item);
    setClipMenu({ x: event.clientX, y: event.clientY, ids: keep && selectionDomain === "mixed" ? selectedClipIds : [],
      effects: keep ? selectedEffects : [target], targetEffect: target });
  });
  const stableBeginEffectDrag = useStableCallback(beginEffectDrag);
  const stableRulerSeek = useStableCallback(rulerSeek);
  const currentTime = useCallback(() => timeRef.current, []);
  const effectTracks = useMemo(() => {
    const disabled = disabledTracks(project);
    return buildEffectTracks(project, collapsedTracks, trackOrder)
      .map(track => ({ ...track, disabled: disabled.includes(track.kind) }));
  }, [project, collapsedTracks, trackOrder]);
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
    setSelectedTransition("");
    if (effectDragClick.current) { effectDragClick.current = false; return; }
    const result = selectTimelineEffects(effectSelectionOrder(project!), selectedEffects, effectAnchor.current, {kind,id:item.id}, !!(event?.ctrlKey || event?.metaKey), !!event?.shiftKey);
    if ((event?.ctrlKey || event?.metaKey) && selectedClipIds.length) setSelectionDomain(result.effects.length?"mixed":"clips");
    else { setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected(""); }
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

  }
  /** The file name (no extension) with the chosen facts. */
  const activeExportTrack = savedTimelines.find(object => object.id === project?.timelineLibrary?.activeId);
  const exportInputName = activeExportTrack
    ? trackExportName || activeExportTrack.name
    : exportName || project?.name || "";
  const exportBaseName = (date: Date) => exportFileName(exportInputName, exportSuffix, {
    width: exportDimensions.width, height: exportDimensions.height, fps: exportFps,
    qualityLabel: exportQuality === "compact" ? t("小体积") : t("高画质"), audioOnly, date,
  });
  function batchName(projectName:string,trackName:string,format:ReturnType<typeof projectFormat>,date:Date){
    const gif=!audioOnly && videoFormat==="gif";
    const scale=gif?Math.min(exportScale,Math.min(1280,gifWidth)/Math.max(format.width,format.height)):exportScale;
    return batchFileName(projectName,trackName,profiles.batch,{
      ...formatExportDimensions(format,scale),fps:gif?gifFps:format.fps,
      qualityLabel:exportQuality==="compact"?t("体积优先"):t("画面均衡"),audioOnly,date
    });
  }
  const nameParts={resolution:t("分辨率"),fps:t("帧率"),quality:t("画质"),date:t("日期时间")};
  const previewStamp=new Date();
  const batchRows=batchExport && modal==="export" && project ? exportTracks.map(item=>({
    ...item,filename:batchName(project.name,item.name,item.format,previewStamp)+"."+(audioOnly?"m4a":videoFormat)
  })):[];
  const sampleName=(batchRows.find(item=>batchIds.includes(item.id))||batchRows[0])?.filename;

  const exportBaseNow = modal === "export" && project ? exportBaseName(new Date()) : "";
  const exportProjectFolder = projectFolder(projectDirectory, projectPath);
  useEffect(() => {
    setExportTarget("");
    if (modal !== "export" || !project || !native) return;
    let active = true;
    const timer = setTimeout(() => {
      invoke<string>("export_target", { directory: exportFolder, projectDirectory: exportProjectFolder, name: exportBaseNow, extension: audioOnly ? "m4a" : videoFormat })
        .then(path => { if (active) setExportTarget(path); })
        .catch(() => { if (active) setExportTarget(""); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [modal, native, exportBaseNow, exportFolder, exportProjectFolder, audioOnly, videoFormat, exportTargetKey, project?.name]);
  const rememberExport = (memory: { name?: string; folder?: string }) => {
    if (!project) return;
    const id=batchExport ? project.id+"/batch" : project.id;
    saveExportMemory(id,project.name,{name:batchExport?undefined:exportName,folder:exportFolder,...memory});
  };
  const exportPackage = projectPath || (typeof project?.workspaceProjectPath === "string" ? project.workspaceProjectPath : "");
  useEffect(() => {
    if (modal !== "export" || !native || !exportPackage) { setExportCover(""); return; }
    let active = true;
    invoke<string | null>("project_cover_image", { package: exportPackage })
      .then(path => { if (active) setExportCover(path ? `${convertFileSrc(path)}?v=${Date.now()}` : ""); })
      .catch(() => { if (active) setExportCover(""); });
    return () => { active = false; };
  }, [modal, native, exportPackage]);
  const activeSnapGuide = clipReorder.drag?.guide ?? snapGuide;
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
  const uiScale = useUiScale();
  const openSettings = (tab: SettingsTab = "general") => { setSettingsTab(tab); setModal("settings"); };
  const openExport = (ids: string[] = []) => {
    if (!project) return;
    setBatchExport(ids.length > 0);
    if(ids.length) setBatchIds(ids);
    const memory=loadExportMemory(project.id);
    setExportName(memory.name||project.name);
    setFoldersByMode({current:memory.folder||"",batch:loadExportMemory(project.id+"/batch").folder||""});
    setTrackExportName("");
    pause();
    setExportDone(false); setExportMessage(""); setExportedPaths([]);
    setModal("export");
  };
  const openUrl = (url: string) => {
    if (native) void invoke("plugin:opener|open_url", { url }).catch(report);
    else window.open(url, "_blank", "noopener,noreferrer");
  };
  const changeLanguage = (value: LanguagePreference) => { setLanguagePreference(value); setLanguagePref(value); };
  const toggleRegion = (region: OptionalRegion) => updateLayout({ ...editorLayout, visible: { ...editorLayout.visible, [region]: !editorLayout.visible[region] } });
  const startGuide = () => { setModal(null); setPresetOpen(false); setGuide("replay"); };
  const runUpdateCheck = useCallback(async (manual: boolean) => {
    setUpdateState(state => ({ ...state, checking: true, error: undefined }));
    try {
      const result = await checkForUpdates();
      saveUpdatePreferences({ ...loadUpdatePreferences(), lastCheck: result.checkedAt });
      setUpdateState(state => ({ ...state, checking: false, result }));
      if (!manual && result.status === "available") setToast(t("发现 DogSC 新版本 {version}，可在「设置 › 关于」中下载。", { version: result.release.version }));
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
  const selectedClipIndex = project?.segments.findIndex((s) => s.id === selected) ?? -1;
  const statusStart: StatusItem[] = [
    ...(recording ? [{ id: "recording", tone: "recording" as const, content: <><span className="status-dot" />{recordPaused ? t("录制已暂停") : t("正在录制")} {timecode(recordTime)}</> }] : []),
    ...(persistence.status ? [{ id: "save", content: translateMessage(persistence.status), title: projectPath }] : []),
    { id: "selection", content: currentSegment && selectedClipIndex >= 0
      ? t("片段 {n} · 源 {start} — {end}", { n: selectedClipIndex + 1, start: timecode(currentSegment.sourceStart), end: timecode(currentSegment.sourceStart + currentSegment.sourceDuration) })
      : t("准备就绪") },
    { id: "hint", tone: "muted", content: selectedGap ? t("已选空隙 · Delete 或双击闭合") : selectionDomain === "mixed"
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
  const exportControls = modal === "export" && project ? (<>
    {batchExport && <fieldset className="batch-naming" disabled={exporting}>
      <legend>{t("文件名拼接")}</legend>
      <div>
        <label><input type="checkbox" checked={profiles.batch.projectPrefix} onChange={e=>changeExportPreferences({projectPrefix:e.target.checked})}/>{t("项目名称")}</label>
        <span className="batch-track-name">{t("轨道名称")}</span>
        {SUFFIX_PARTS.map(part=>{
          const unavailable=(audioOnly && part!=="date") || (videoFormat!=="mp4" && part==="quality");
          return <label key={part}><input type="checkbox" disabled={unavailable} checked={!unavailable && !!exportSuffix[part]}
            onChange={e=>changeExportPreferences({suffix:{...exportSuffix,[part]:e.target.checked}})}/>{nameParts[part]}</label>;
        })}
      </div>
      {sampleName && <output title={sampleName}>{sampleName}</output>}
    </fieldset>}
    <button
      className="export-destination"
      title={t("选择保存文件夹")}
      onClick={async () => {
        if (!native) return;
        const folder = await open({ directory: true, defaultPath: exportTarget ? parentFolder(exportTarget) : undefined });
        if (typeof folder === "string" && folder) { setExportFolder(folder); rememberExport({ folder }); }
      }}
      disabled={exporting}
    >
      <Folder size={17} />
      <span>{exportTarget ? parentFolder(exportTarget) : exportFolderLabel(exportFolder, exportProjectFolder)}</span>
      <ChevronDown size={15} />
    </button>
    {exportFolder && (
      <button className="text-button export-folder-reset" disabled={exporting}
        onClick={() => { setExportFolder(""); rememberExport({ folder: "" }); }}>
        {t("改回项目的“{folder}”文件夹", { folder: OUTPUT_FOLDER })}
      </button>
    )}
    <h3>{t("输出比例")}</h3>
    <SegmentedControl className="export-choices resolution" label={t("输出比例")} value={String(exportScale)}
      onChange={value => changeExportPreferences({exportScale:Number(value)})} disabled={audioOnly || exporting}
      options={EXPORT_SCALES.map(scale => ({ value: String(scale), label: scale === 1 ? t("100% 原尺寸") : `${scale * 100}%` }))} />
    <h3>{t("画质")}</h3>
    <SegmentedControl className="export-choices quality" label={t("画质")} value={exportQuality}
      onChange={quality => changeExportPreferences({ quality })} disabled={audioOnly || exporting || videoFormat !== "mp4"}
      options={([
        ["balanced", t("画面均衡"), t("高码率，适合存档与再剪辑")],
        ["compact", t("体积优先"), t("约一半大小，适合分享")],
      ] as const).map(([value, label, hint]) => ({ value, label, title: hint }))} />
    {videoFormat === "gif" && !audioOnly && <div className="gif-options">
        <p>{t("GIF 上限：长边 1280 px、20 fps、15 秒，不含音频。")}</p>
        <label>{t("长边像素")}<input type="number" aria-label={t("GIF 长边像素")} min={2} max={1280} value={gifWidth} onChange={e => changeExportPreferences({gifWidth:Number(e.target.value)})} /></label>
        <label>FPS<input type="number" aria-label="GIF FPS" min={1} max={20} value={gifFps} onChange={e => changeExportPreferences({gifFps:Number(e.target.value)})} /></label>
        <label>{t("开始时间")}<input type="number" aria-label={t("GIF 开始时间")} step="any" min={0} value={gifStart} onChange={e => changeExportPreferences({gifStart:Number(e.target.value)})} /></label>
        <label>{t("结束时间")}<input type="number" aria-label={t("GIF 结束时间")} step="any" min={0} value={Math.min(gifEnd, exportDuration)} onChange={e => changeExportPreferences({gifEnd:Number(e.target.value)})} /></label>
        <label><input type="checkbox" checked={gifLoop} onChange={e => changeExportPreferences({gifLoop:e.target.checked})} />{t("循环播放")}</label>
        <p>{t("GIF 仅支持全透明；半透明边缘会转换为透明或不透明。")}</p>
      </div>}
      {videoFormat === "mp4" && !audioOnly && project.canvas.background === "transparent" && <p className="fine-print">{t("MP4 不保留透明，透明区域填充黑色；保留透明请选择 MOV。")}</p>}
      {!batchExport && <p className="fine-print">{t("分辨率与帧率跟随项目规格，可在右侧画面栏修改。")}</p>}
  </>) : null;
  return (
    <div
      className={`app ${standalone ? "standalone" : ""} ${standalone === "memo" ? "memo-window" : ""} ${standalone === "recorder" ? "recorder-window" : ""}`}
      style={{ "--memo-opacity": memoOpacity, "--timeline-height": timelineHeight ? `${timelineHeight}px` : undefined } as React.CSSProperties}
    >
      {startupPending && <StartupScreen message="正在加载编辑器…" />}
      {gpuMissing !== null && (
        <div className="gpu-required" role="alertdialog" aria-modal="true">
          <div className="gpu-required-card">
            <h2>{t("DogSC 需要 NVIDIA 显卡")}</h2>
            <p>{t("没有检测到 NVIDIA 显卡（当前显卡：{adapter}）。DogSC 的预览、播放与导出都在 NVIDIA 显卡上完成（硬件解码、合成与 NVENC 编码），没有 NVIDIA 显卡无法使用。", { adapter: gpuMissing })}</p>
            <p className="gpu-required-hint">{t("如果这台电脑装有 NVIDIA 显卡，请安装或更新 NVIDIA 驱动后重新打开 DogSC；笔记本请在 Windows 图形设置中让 DogSC 使用高性能显卡。")}</p>
            <button type="button" className="button primary" onClick={() => void getCurrentWindow().destroy()}>{t("退出 DogSC")}</button>
          </div>
        </div>
      )}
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
        menuBar={<div className="menubar-region">
          <header className="topbar" onMouseDown={dragWindow}>
            <div className="topbar-side">
              <button className="button graphite-project-button" onClick={() => setHubOpen(true)} disabled={recording}>
                <FolderOpen size={15} />{t("项目管理")}
              </button>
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
              {project && native && <span className="graphite-save-state"><Check size={13} />{dirty ? t("正在自动保存…") : t("已保存")}</span>}
              {pendingRecordings.length > 0 && <button className="button pending-recording" disabled={appendBusy} onClick={async () => {
                const pending = pendingRecordings[0];
                try { await appendRecording(pending); setPendingRecordings(items => items.filter(item => item !== pending)); } catch (error) { report(error); }
              }}><Video size={15} />{t("加入新录制 ({count})", { count: pendingRecordings.length })}</button>}
              <button
                className="button export-button"
                data-tour="export"
                disabled={!project}
                onClick={()=>openExport()}
              >
                <Share size={16} />
                {t("导出视频")}
              </button>
              <ToolbarActions items={[
                { label: t("保存项目"), disabled: !project, action: () => void saveProject() },
                { label: t("打开工程文件夹"), action: () => void openProject() },
                { label: t("复制所选片段"), disabled: !selectedEffects.length && !selectedClipIds.length, action: () => copyTimelineSelection() },
                { label: t("粘贴片段"), disabled: !timelineClipboard.current, action: () => void pasteTimelineSelection() },
                { label: t("粘贴效果属性"), disabled: !effectClipboard.current || !selectedEffects.length, action: () => void pasteTimelineEffects(true) },
                { label: t("录制备忘录"), action: () => { if (native) void invoke("open_memo_window").catch(report); else setModal("memo"); } },
                { label: t("添加录制标记"), disabled: !recording, action: () => void recordingMarker() },
              ]} />
              <IconButton
                icon={Settings}
                label={t("设置")}
                onClick={() => openSettings("editor")}
              />
              <IconButton
                icon={theme === "light" ? Sun : Moon}
                label={t("切换外观")}
                onClick={() => setTheme(theme === "light" ? "dark" : "light")}
              />
            </div>
            <WindowControls />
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
        </div>}
        library={
          <MaterialLibrary colors={project?.objectColors} onColor={markObjects} revealRequest={libraryReveal} onSelectionChange={selectFormatSource} menuActions={<ResourceMenu disabled={!native || !project || recording || exporting || libraryBusy} onOverview={() => { pause(); setResourcesOpen("overview"); }} onClean={() => { void cleanUnusedMaterials().catch(report); }} onOpen={openResourceDirectory}/>} actions={<>
            <button className="button" onClick={importVideo} title={t("导入视频…")}>
              <FolderOpen size={13} />
              {t("导入")}
            </button>
            <button className={`button record-button ${recording ? "is-recording" : ""}`} data-tour="record" onClick={openRecorder}>
              <span className="record-dot" aria-hidden />
              {recording ? t("录制控制") : t("录制")}
            </button>
          </>} busy={appendBusy || libraryBusy}
          folders={libraryFolders(project).map(folder => ({ ...folder, name: "system" in folder ? t(folder.name) : folder.name }))}
          onCreateFolder={async name => { await editLibrary(p => createFolder(p, name).project); }}
          onRenameFolder={async (id, name) => edit(p => { Object.assign(p, renameFolder(p, id, name)); })}
          onDeleteFolder={async id => edit(p => { Object.assign(p, deleteFolder(p, id)); })}
          onMoveItems={async (ids, folderId) => edit(p => { Object.assign(p, moveToFolder(p, ids, folderId)); })} onWidthChange={setLibraryWidth} onDeleteItems={deleteMaterials} onError={report} items={libraryItems} onPointerDragStart={libraryDrop.startPointerDrag} />
        }
        viewer={
          <section className={`preview-area ${showLive ? "showing-live" : ""}`}>
            <div className={`preview-stage ${showCanvasFrame ? "" : "hide-canvas-frame"} ${libraryDrop.previewActive ? "library-drop-active" : ""}`} ref={previewStageRef} {...libraryDrop.previewHandlers}>
              {project && !showLive && <ViewportTools value={viewportTool} onChange={setViewportTool} disabled={playing}/>}
              {showStats && <PlaybackStats stats={gpuPreview.stats} playing={playing} expectedFps={project?.fps || 30} onClose={() => setShowStats(false)} />}
              {playing && !showLive && <LowFrameRateBadge stats={gpuPreview.stats} expectedFps={project?.fps || 30} />}
              {libraryDrop.previewActive && <div className="preview-drop-hint">{t("松开加入时间轴 · 自动适应项目")}</div>}
              <LiveMonitor native={native} config={capture.config} visible={!standalone && showLive && pageVisible}
                sourceName={captureTargetLabel(capture.config, capture.sources)}
                sources={capture.sources} locked={recording}
                onSourceChange={id => { void capture.update({ ...capture.config, sourceId: id, sourceKind: "display", region: undefined }).catch(report); }}
                onSelect={() => { void openRecorder(); }} />
              {project ? (
                // The GPU frame shows through this box below the editing overlays.
                <div className="canvas-fit" style={{ aspectRatio: ratio, width: canvasWidth, height: canvasHeight }}>
                  <div className={`video-canvas ${gpuPreview.active ? "gpu-active" : ""}`} ref={setGpuCanvas}
                    style={{ background: gpuPreview.active ? undefined : canvasBackground }}>
                    {!gpuEnabled
                      ? <div className="preview-notice">{t("预览需要 DogSC 桌面版与 NVIDIA 显卡")}</div>
                      : gpuPreview.error && <div className="preview-notice is-error" role="alert">{t("GPU 预览出错：{error}", { error: translateMessage(gpuPreview.error) })}</div>}
                    {!playing && !showLive && viewportTool && <CanvasMediaEditor mode={viewportTool} onExit={()=>setViewportTool(null)} project={outputProject || project} time={time} width={canvasWidth} height={canvasHeight} selected={selectionDomain === "effects" ? selectedEffectId : selected}
                      edit={edit} editLive={editLive} onSelect={(kind,id)=>{setFormatSourceId(null);if(kind==='image'){setSelectionDomain("effects");setSelectedEffects([{kind:"stickers",id}]);setSelectedEffectId(id);setPanel("sticker");}else{setSelectionDomain("clips");setSelected(id);setPanel("canvas");}}} />}
                    {!playing && !showLive && viewportTool === "transform" && <CanvasRegionEditor project={outputProject || project} time={time} width={canvasWidth} height={canvasHeight} editLive={editLive} id={panel === "motion" ? selectedZoom : selectedEffectId} kind={panel === "redaction" ? "redactions" : panel === "camera" ? (project.cameraMotions?.some(m=>m.id===selectedEffectId) ? "cameraMotions" : "camera") : panel === "screen3d" ? "screenMotions" : panel === "motion" && zoom ? "zooms" : null} />}
                    {!playing && <SubtitleLayer project={outputProject || project} time={previewTime} width={canvasWidth} height={canvasHeight}
                      drawText={!gpuEnabled || canvasSubtitles} interactive={subtitleInteractive} selectedId={selectedEffectId} editingId={editingSubtitle}
                      showActive={panel==="subtitle"}
                      onSelect={id => { setSelectionDomain("effects"); setSelectedEffects([{ kind: "subtitles", id }]); setSelectedEffectId(id); setPanel("subtitle"); }}
                      onEdit={setEditingSubtitle} onChange={changeSubtitle} />}
                  </div>
                </div>
              ) : (
                <div className="empty-preview">
                  <div className="empty-landscape">
                    <img src="/soft-light.png" alt={t("柔和山景背景")} />
                    <div className="empty-icon">
                      <Monitor size={37} />
                    </div>
                  </div>
                  <h1>{t("每一次演示，都值得更精彩")}</h1>
                  <p>{t("录下灵感，用细腻的运镜讲好每个细节。")}</p>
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
              {panel === "motion" && <span>{zoom ? t("已选 {count} 个片段", { count: selectedEffects.filter(item => item.kind === "zooms").length || 1 }) : t("未选择片段")}</span>}
            </div>
            {panel === "transition" && <VideoTransitionInspector key={project?.id} project={project} leftId={selectedTransition || selected} selectedIds={selectionDomain !== "effects" ? selectedClipIds : []} edit={edit}
              batchEdit={change => { lastEditAt.current = 0; edit(change); lastEditAt.current = 0; }}
              onPreview={id => {
                const current=projectRef.current;
                const join=current && transitionJoins(current).find(item=>item.leftId===id);
                if(!playing && join?.transition) {
                  const duration=join.transition.duration;
                  if(timeRef.current<join.time-duration/2 || timeRef.current>=join.time+duration/2) seek(join.time-duration/4);
                }
              }} />}
            {panel === "canvas" && (
              <MemoCanvasInspector
                editLive={editLive}
                project={project}
                matchSourceId={formatSourceId} matchStickerId={selectionDomain === "effects" ? selectedEffectId : null}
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
                <AutoZoomButton busy={autoZoomBusy} onClick={requestAutoZoom} />
                {zoom ? (
                  <>
                    <h3>{t("构图")}</h3>
                    <div className="property-label">
                      {t("缩放焦点")}<span>{t("拖动以定位")}</span>
                    </div>
                    {selectedEffects.filter(item => item.kind === "zooms").length > 1 && <p className="fine-print">{t("显示当前片段参数；调整将应用于所选缩放片段。")}</p>}
                    <FocusPicker label={t("缩放焦点")} value={{ x: zoom.x, y: zoom.y }}
                      onChange={point => {
                        editSelectedZooms(z => Object.assign(z, point));
                        previewZoomTarget();
                      }}>
                      {zoomScreens.length > 1 && (
                        <div className="focus-screen-targets" role="group" aria-label={t("对准屏幕")}>
                          {zoomScreens.map(({ tile, index, target }, position) => {
                            const active = Math.abs(zoom.x - target.x) < 1e-3 && Math.abs(zoom.y - target.y) < 1e-3 && Math.abs(zoom.scale - target.scale) < 1e-3;
                            const name = zoomScreens.length === 2 ? t(position === 0 ? "左屏" : "右屏") : tile.name || t("屏幕 {n}", { n: index + 1 });
                            return (
                              <button key={index} type="button" className={`button ${active ? "selected" : ""}`} aria-pressed={active}
                                title={t("把焦点放到 {name} 中心，放大到刚好铺满", { name })}
                                onClick={() => {
                                  editSelectedZooms(z => Object.assign(z, target));
                                  previewZoomTarget();
                                }}>
                                {t("对准{name}", { name })}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </FocusPicker>
                    <Range
                      label={t("目标放大倍数")}
                      min={1}
                      max={3}
                      step={0.05}
                      unit="×"
                      value={zoom.scale}
                      onChange={(v) => zoomEdit("scale", v)}
                    />
                    <ZoomPhases zoom={zoom} values={zoomPhaseValues(project!, zoom.id, videoDuration(project))} onChange={(phase,value) => { edit(p => selectedZoomIds().forEach(id => changeZoomPhase(p, id, phase, value, videoDuration(p)))); previewZoomTarget(); }} />
                    {(() => { const actual = resolveZooms(project!.zooms, videoDuration(project)).find(item => item.index === project!.zooms.indexOf(zoom));
                      return actual && Math.abs(actual.exit - zoom.exitDuration) > .001 ? <p className="fine-print">{actual.exit === 0 ? t("衔接下一段，不缩回") : t("可用缩回时长：{seconds} 秒", { seconds: actual.exit.toFixed(2) })}</p> : null; })()}
                    <EasingControls
                      easing={zoom.easing}
                      curve={zoom.customCurve}
                      onChange={(easing, customCurve) =>
                        editSelectedZooms(z => Object.assign(z, { easing, customCurve }))
                      }
                    />
                    <FocusControls title="片段聚焦柔化" toggleLabel="跟随当前缩放片段启用"
                      value={zoom.focusEffect}
                      onChange={(value) =>
                        editSelectedZooms(z => { z.focusEffect = value ? structuredClone(value) : undefined; })
                      }
                    />
                    <button
                      className="text-button danger"
                      onClick={() => {
                        edit(
                          (p) =>
                            (p.zooms = p.zooms.filter(
                              (z) => !selectedZoomIds().includes(z.id),
                            )),
                        );
                        setSelectedZoom(""); setSelectedEffects(items => items.filter(item => item.kind !== "zooms"));
                      }}
                    >
                      <Trash2 size={14} />
                      {t("删除缩放片段")}
                    </button>
                  </>
                ) : (
                  <div className="motion-empty"><ZoomIn size={28} /><strong>{t("选择一个缩放片段")}</strong><p>{t("选择视频后点击上方按钮生成自动运镜，或在时间轴中选择缩放片段调整参数。")}</p></div>
                )}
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
                all={allSubtitleStyles} onScopeChange={setAllSubtitleStyles}
                selectedId={(project?.subtitles as Subtitle[] | undefined)?.some(item => item.id === selectedEffectId) ? selectedEffectId : undefined}
                onAdd={addSubtitle} onImportSrt={() => void importSrt()} onExportSrt={() => void exportSrt()}
                onEditText={id => { const item = (projectRef.current?.subtitles as Subtitle[] | undefined)?.find(value => value.id === id); if (item) { pause(); seek(item.start + Math.min(0.05, item.duration / 2)); } setEditingSubtitle(id); }} />
            )}
          </aside>
        </>}
        timeline={
        <section className="timeline" onPointerDownCapture={() => { setPreviewMode("timeline"); setFormatSourceId(null); }}>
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
                resizeTimeline(event.key === "Home" ? window.innerHeight * TIMELINE_LAYOUT.defaultViewportFraction : event.currentTarget.parentElement!.getBoundingClientRect().height + (event.key === "ArrowUp" ? 20 : -20));
              }
            }} />
          {project?.timelineLibrary?.activeId && <div className="timeline-object-bar" style={activeColor ? {"--timeline-color":activeColor} as React.CSSProperties : undefined}>
                <button className="timeline-back" disabled={exporting} onClick={() => void editTimelineObject(null).catch(report)}><ArrowLeft size={16}/>{t("返回主时间轴")}</button>
                <button className="timeline-update" disabled={exporting} onClick={() => void saveTimelineObject().catch(report)}><Save size={16}/>{t("保存并更新引用")}</button>
                <span className="timeline-object-name">{savedTimelines.find(object => object.id === project.timelineLibrary?.activeId)?.name}</span>
          </div>}
          <div className="timeline-toolbar">
            <div className="timeline-tools">
              <button className="button timeline-save-button" disabled={!native || !project || duration <= 0 || exporting || recording || libraryBusy}
                onClick={() => { pause(); setUpdatingTimeline(false); setTimelineName(""); setTimelineError(""); setModal("timeline-save"); }}><Save size={15}/>{t("保存为时间轨道对象")}</button>

              <span className="divider" />
              <IconButton
                icon={Scissors}
                label={t("分割片段 S")}
                disabled={duration <= 0}
                onClick={split}
              />
              <IconButton
                icon={Trash2}
                label={selectedGap ? t("闭合空隙 Delete") : t("删除并留空 Delete · 波纹删除 Shift+Delete")}
                disabled={!selectedGap && (selectionDomain === "effects" ? !selectedEffects.length : !selected)}
                onClick={() => removeSegment()}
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
                    title={selectedClipIds.length > 1 ? t("应用到所有选中视频") : t("片段播放速度")}
                    value={selectedClipIds.some(id => project?.segments.find(s => s.id === id)?.playbackRate !== currentSegment?.playbackRate) ? "mixed" : currentSegment?.playbackRate ?? 1}
                    onChange={(e) => {
                      if (!currentSegment) return;
                      const rate = +e.target.value;
                      const ids = selectedClipIds.length ? selectedClipIds : [currentSegment.id];
                      if (project?.segments.some(s => ids.includes(s.id) && s.sourceDuration/rate+1e-9 < Math.min(s.sourceDuration/s.playbackRate,1/project.fps))) {
                        report(t("变速后片段不能短于一帧")); return;
                      }
                      if (native) {
                        void nativeEdit({ type: "rates", segmentIds: ids, rate });
                        return;
                      }
                      edit((p) => {
                        Object.assign(p, retainTracks(p,setTimelinePlaybackRates(p, ids, rate)));
                      });
                      pause();
                      setTimeout(() => seek(0), 0);
                    }}
                  >
                    <option value="mixed" disabled>{t("多种速度")}</option>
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
                    defaultValue={currentSegment ? String(currentSegment.sourceStart) : ""}
                    onBlur={(e) => {
                      if (currentSegment && +e.target.value !== currentSegment.sourceStart)
                        trim(+e.target.value, currentSegment.sourceStart + currentSegment.sourceDuration, "start");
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
                    defaultValue={currentSegment ? String(currentSegment.sourceStart + currentSegment.sourceDuration) : ""}
                    onBlur={(e) => {
                      if (currentSegment && Math.abs(+e.target.value - currentSegment.sourceStart - currentSegment.sourceDuration) > 0.009)
                        trim(currentSegment.sourceStart, +e.target.value, "end");
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="transport">
              <IconButton icon={Radio} label={showLive ? t("关闭实时查看") : t("开启实时查看")}
                className="live-view-toggle" active={showLive}
                onClick={() => { pause(); setPreviewMode(showLive ? "timeline" : "live"); }} />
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
                disabled={duration <= 0 || !gpuEnabled}
                onClick={togglePlay}
              />
              <IconButton
                icon={SkipForward}
                label={t("下一片段")}
                disabled={duration <= 0}
                onClick={() => {
                  if (project) {
                    pause();
                    const loc = locate(project, timeRef.current);
                    if (!loc) seek(clipRanges(project.segments).find(r=>r.start>timeRef.current)?.start ?? duration);
                    else seek(
                        loc.offset +
                          loc.segment.sourceDuration / loc.segment.playbackRate,
                      );
                  }
                }}
              />
              <PlaybackTime clock={playbackClock} duration={duration} />
            </div>
            <div className="timeline-tools right">
              {/* Preview quality, canvas outline and separate monitor window. */}
              <div className="view-controls" role="group" aria-label={t("视图")}>
                <select className="preview-quality" aria-label={t("预览画质")} title={t("预览画质")} value={previewQuality}
                  onChange={(e) => setPreviewQuality(Number(e.target.value))}>
                  <option value={1}>{t("原画")}</option>
                  <option value={0.5}>1/2</option>
                  <option value={0.25}>1/4</option>
                </select>
                <button type="button" className={`small-button ${showCanvasFrame ? "selected" : ""}`} aria-pressed={showCanvasFrame}
                  title={t("显示或隐藏预览画幅虚线框")} onClick={() => setShowCanvasFrame(value => !value)}>{t("画幅")}</button>
                <IconButton icon={PictureInPicture2} label={monitorOpen ? t("收回监视器 Ctrl+U") : t("监视器模式 Ctrl+U")} active={monitorOpen}
                  disabled={!project} onClick={toggleMonitor} />
              </div>

              <IconButton icon={MousePointer2} label={hoverPreviewEnabled ? t("关闭悬停预览") : t("开启悬停预览")} active={hoverPreviewEnabled}
                onClick={() => setHoverPreviewEnabled(value => !value)} />
              <button className={`small-button ${rippleInsert?"selected":""}`} aria-pressed={rippleInsert}
                title={t("插入视频时，所有轨道从插入点起整体后移")} onClick={()=>setRippleInsert(v=>!v)}>
                <ListPlus size={14}/>{t("波纹插入")}
              </button>
              <button
                className={`small-button ${snap ? "selected" : ""}`}
                onClick={() => setSnap(!snap)}
                aria-pressed={snap}
                title={t("吸附到播放头、各轨道片段边缘、书签和时间刻度")}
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
            <MarkerListPanel project={project} onClose={() => setTimelinePanel(null)}
              onSeek={row => { pause(); seek(row.outputTime); }}
              onRemove={id => edit(p => { p.markers = p.markers.filter(marker => marker.id !== id); })}
              colors={MARKER_COLORS}
              onRename={(id, name) => edit(p => { const marker = p.markers.find(item => item.id === id); if (marker) marker.name = name || undefined; })}
              onColor={(id, color) => edit(p => { const marker = p.markers.find(item => item.id === id); if (marker) marker.color = color; })} />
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
              </div>
              <div className="video-track-label">
                <span className="track-fold-space" aria-hidden />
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
              <EffectTrackLabels onImageOrder={(id, target) => edit(p => moveImageLayer(p, id, target))}
                tracks={effectTracks}
                onToggle={(kind) =>
                  setCollapsedTracks((v) => ({ ...v, [kind]: !v[kind] }))
                }
                onAdd={(kind) => { if (project && duration > 0) void addTrackItem(kind); }}
                zoomMenu={<DropdownMenu.Root><DropdownMenu.Trigger className="track-add" disabled={!project || duration <= 0} aria-label={t("添加缩放")}><Plus size={12} /></DropdownMenu.Trigger>
                  <DropdownMenu.Portal><DropdownMenu.Content className="graphite-menu" side="right" sideOffset={8}>
                    <DropdownMenu.Item className="graphite-menu-item" onSelect={addZoom}><Plus size={14}/>{t("在播放头添加缩放")}</DropdownMenu.Item>
                    <DropdownMenu.Separator className="graphite-menu-separator" />
                    <DropdownMenu.Item className="graphite-menu-item" disabled={autoZoomBusy}
                      onSelect={requestAutoZoom}><MousePointer2 size={14}/>{t("生成自动运镜")}</DropdownMenu.Item>
                    <p className="fine-print">{!native ? t("自动运镜需要桌面应用") : !autoZoomClipIds.length ? t("请先选择时间轴中的视频片段") : !canAutoZoom ? t("所选视频没有可用的鼠标记录") : t("仅处理选中的 {count} 个视频片段", {count: autoZoomClipIds.length})}</p>
                  </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>}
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
                event.preventDefault();
                const left = event.currentTarget.querySelector(".timeline-content")?.getBoundingClientRect().left ?? event.clientX;
                setClipMenu({ x: event.clientX, y: event.clientY, ids: [], time: Math.max(0, (event.clientX - left) / pps) });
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
                  {showTimelineCache && <div className="timeline-cache-strip" aria-label={t("已解码视频缓存")}>
                    {cachedTimelineRanges.map(([start, end], index) => <i key={index}
                      title={t("视频已解码缓存；效果仍实时计算")}
                      style={{ left: start * pps, width: (end - start) * pps }} />)}
                  </div>}
                </div>
                {marquee.box && <div className="timeline-marquee" aria-hidden="true" style={marquee.box} />}
                <div className="video-track">
                  {!clipReorder.drag && emptyRanges.map(g => (
                    <button key={"gap-"+g.id} className="timeline-gap" aria-pressed={!!selectedGap && selectedGap.id === g.id}
                      style={{left:g.start*pps,width:(g.end-g.start)*pps}}
                      title={t("空隙 · 双击或按 Delete 闭合") + " " + timecode(g.end-g.start)}
                      aria-label={t("空隙") + " " + timecode(g.end-g.start)}
                      onPointerDown={e=>e.stopPropagation()}
                      onClick={()=>{setSelected("");setGapId(g.id);pause();seek(g.start);}}
                      onDoubleClick={()=>{edit(p=>closeGap(p,g.id));setGapId("");pause();seek(g.start);}}>
                      {(g.end-g.start)*pps > 58 && timecode(g.end-g.start)}
                    </button>
                  ))}
                  {clipRanges(project?.segments || []).map(({segment:s,start:offset}, i) => {
                    if (!project) return null;
                    const source = resolveSource(project, s);
                    const { thumbnails = [], waveform = [] } = mediaPreviews[source.sourcePath] || {};
                    const shift = clipReorder.drag?.shifts[s.id] ?? 0;
                    return (
                      <button
                        {...clipReorder.handlers(s.id)}
                        onPointerDown={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey) clipReorder.handlers(s.id).onPointerDown(event); }}
                        draggable={false}
                        onClick={(event) => {
                          if (clipReorder.consumeClick()) return;
                          setPreviewMode("timeline");
                          selectClip(s.id, event.ctrlKey || event.metaKey, event.shiftKey);
                          pause();
                        }}
                        key={s.id}
                        data-timeline-clip={s.id}
                        onDoubleClick={source.libraryKind === "timeline" ? event => {
                          if ((event.target as Element).closest(".trim-handle")) return;
                          event.stopPropagation();
                          void editTimelineObject(source.id).catch(report);
                        } : undefined}
                        onContextMenu={event => {
                          event.preventDefault(); event.stopPropagation();
                          const ids = selectedClipIds.includes(s.id) ? selectedClipIds : [s.id];
                          if (!selectedClipIds.includes(s.id)) setSelected(s.id); else setPrimarySelected(s.id);
                          setClipMenu({x:event.clientX,y:event.clientY,ids,targetClip:s.id,effects:selectionDomain === "mixed" && selectedClipIds.includes(s.id) ? selectedEffects : []});
                        }}
                        aria-pressed={selectedClipIds.includes(s.id)}
                        className={`segment ${segmentDensity(s.sourceDuration / s.playbackRate * pps)} ${selectedClipIds.includes(s.id) ? "selected" : ""} ${clipReorder.drag?.ids.includes(s.id) ? "sliding" : ""} ${trimFeedback?.id === s.id ? "trimming" : ""}`}
                        style={{
                          width: s.sourceDuration / s.playbackRate * pps,
                          left: offset * pps,
                          transform: shift ? `translateX(${shift}px)` : undefined,
                        }}
                        title={clipReorder.drag ? undefined : `${source.name} · ${timecode(s.sourceDuration / s.playbackRate)}`}
                        aria-label={`${source.name} · ${timecode(s.sourceDuration / s.playbackRate)}`}
                      >
                        {project.clipLinks?.some(l=>l.clip===s.id) && <Link2 className="clip-link-badge" aria-label={t("已关联")}/>}
                        {project.objectColors?.[source.id] && <span className="object-stripe" aria-hidden style={{background:project.objectColors[source.id]}}/>}
                        <span
                          className="trim-handle start"
                          role="slider" tabIndex={0} aria-label={t("裁切 {name} 入点", { name: source.name })} title={t("拖动裁切入点")}
                          aria-valuemin={0} aria-valuemax={s.sourceStart + s.sourceDuration - Math.min(s.sourceDuration,s.playbackRate/project.fps)} aria-valuenow={s.sourceStart}
                          onKeyDown={event => { if (["ArrowLeft", "ArrowRight"].includes(event.key)) { event.preventDefault(); event.stopPropagation(); setSelected(s.id); trimSegmentById(s.id, "start", event.key === "ArrowLeft" ? -1 : 1); } }}
                          onPointerDown={(e) => beginTrim(e, s.id, "start")}
                          onClick={(e) => e.stopPropagation()}
                          draggable={false}
                        />
                        <span
                          className="trim-handle end"
                          role="slider" tabIndex={0} aria-label={t("裁切 {name} 出点", { name: source.name })} title={t("拖动裁切出点")}
                          aria-valuemin={s.sourceStart + Math.min(s.sourceDuration,s.playbackRate/project.fps)} aria-valuemax={source.duration} aria-valuenow={s.sourceStart + s.sourceDuration}
                          onKeyDown={event => { if (["ArrowLeft", "ArrowRight"].includes(event.key)) { event.preventDefault(); event.stopPropagation(); setSelected(s.id); trimSegmentById(s.id, "end", event.key === "ArrowLeft" ? -1 : 1); } }}
                          onPointerDown={(e) => beginTrim(e, s.id, "end")}
                          onClick={(e) => e.stopPropagation()}
                          draggable={false}
                        />
                        <div className="segment-film">
                          {(trackMode === "frames" && thumbnails.length) || source.libraryKind === "timeline" ? (
                            visibleFilm(filmSamples(s, source.duration, s.sourceDuration / s.playbackRate * pps), offset * pps + shift, timelineScrollLeft, timelineViewport).map(cell => {
                              if (cell.kind === "gap") return <span key={cell.key} className="film-gap" style={{width:cell.width,flex:`0 0 ${cell.width}px`}} aria-hidden />;
                              const {width,sourceTime} = cell.sample;
                              const src = source.libraryKind === "timeline" ? frameAt?.(source.id,sourceTime)
                                : thumbnails[Math.min(thumbnails.length-1,Math.floor(sourceTime/source.duration*thumbnails.length))];
                              const style = {width,flex:`0 0 ${width}px`};
                              return src ? <img key={cell.key} draggable={false} style={style} src={src} alt={t("视频实际帧")} />
                                : <span key={cell.key} className="film-gap" style={style} aria-hidden />;
                            })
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
                            <span className="segment-placeholder" aria-hidden="true">
                              <FileVideo size={18} />
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                  {project && <TimelineVideoTransitions project={project} pps={pps} selected={selectedTransition} editLive={editLive}
                    onSelect={(id,at)=>{setSelected(id);setSelectedTransition(id);setPanel("transition");pause();seek(at);}} />}
                  {trimFeedback && <div className="trim-feedback" role="status" style={{ left: Math.max(4, (clipRanges(project?.segments || []).find(r=>r.segment.id===trimFeedback.id)?.start || 0) * pps) }}>
                    {trimFeedback.edge === "start" ? t("入点") : t("出点")} {timecode(trimFeedback.edge === "start" ? trimFeedback.start : trimFeedback.end)} · {t("时长 {duration}", { duration: timecode(trimFeedback.end - trimFeedback.start) })}
                  </div>}
                  {libraryDrop.indicator && <div className="clip-insertion library-insertion" style={{ left: libraryDrop.indicator.time * pps }}><span>{t("加入此处")}</span></div>}
                  {fileDropHint && <div className="clip-insertion file-drop-insertion" style={{ left: fileDropHint.time * pps, height: TIMELINE_LAYOUT.videoTrackHeight + effectTracks.reduce((h, track) => h + track.height, 0) - 4, bottom: "auto" }}><span>{fileDropHint.label}</span></div>}
                  {!project?.segments.length && !emptyRanges.length && (
                    <span className="empty-track">
                      {duration > 0 ? t("空视频轨道 · 此时间段显示项目背景") : t("空轨道 · 正在实时监看，录制完成或从素材库加入视频后开始剪辑")}
                    </span>
                  )}
                </div>
                <MemoEffectTrackRows
                  tracks={effectTracks}
                  pps={pps}
                  assetColors={assetColors}
                  links={project?.clipLinks}
                  linkedSelection={selectedClipIds}
                  clipMove={clipReorder.drag && !clipReorder.drag.copying ? {items:movingEffects,dx:clipReorder.drag.shifts[clipReorder.drag.ids[0]],shifts:clipReorder.drag.shifts}:undefined}
                  selectedZoom={selectedZoom}
                  selectedEffect={selectedEffectId}
                  selectedEffects={selectedEffects}
                  gesture={effectGesture}
                  onSelect={stableSelectTimelineEffect}
                  onContextMenu={stableEffectContextMenu}
                  onDrag={stableBeginEffectDrag}
                  onSeek={stableRulerSeek}
                />
                {activeSnapGuide !== null && (
                  <div
                    className="snap-guide"
                    style={{
                      left: activeSnapGuide * pps,
                    }}
                  />
                )}
                {project && duration > 0 && (
                  <PlaybackHead clock={playbackClock} duration={duration} pps={pps}
                    className={`playhead ${scrub.dragging ? "dragging" : ""}`}
                    {...scrub.handlers}
                    onKeyDown={event => {
                      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                      event.preventDefault(); event.stopPropagation(); pause();
                      seek(event.key === "Home" ? 0 : event.key === "End" ? duration : timeRef.current + (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 1 : 1 / (project.fps || 30)));
                    }}
                  />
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
        colors={project && (() => {
          const ids = clipMenu.ids.length
            ? clipMenu.ids.map(id => timelineMaterialId(project,id))
            : [timelineMaterialId(project,undefined,clipMenu.targetEffect)];
          const keys = ids.filter((id): id is string => !!id);
          return keys.length ? <ObjectColor value={project.objectColors?.[keys[0]]}
            onChange={color=>{closeClipMenu();markObjects(keys,color);}}/> : null;
        })()}
        showPlacement={clipMenu.ids.length > 0}
        mode={(() => { if (!project) return undefined; const modes = project.segments.filter(s => clipMenu.ids.includes(s.id)).map(s => s.placement?.mode || "fit"); return modes.every(mode => mode === modes[0]) ? modes[0] : undefined; })()}
        actions={(() => {
          const actions: {label: string; onClick: () => void; disabled?: boolean}[] = [];
          const materialId = project ? timelineMaterialId(project, clipMenu.targetClip, clipMenu.targetEffect) : undefined;
          if(project){
            const items=clipMenu.effects||[],ids=clipMenu.ids;
            const anchors=new Set(items.map(e=>containingClip(project,e)));
            const anchor=ids.length===1?ids[0]:!ids.length&&anchors.size===1?[...anchors][0]:undefined;
            const detach=items.length?items.filter(e=>owner(project,e)):followers(project,ids);
            const apply=(targets:EffectSelection[],clip?:string)=>{
              lastEditAt.current=-Infinity;
              edit(p=>linkItems(p,targets,clip));
              lastEditAt.current=-Infinity;
              setToast(clip?t("已关联"):t("已解除关联"));
            };
            if(!ids.length && anchors.size>1 && !anchors.has(undefined)){
              actions.push({label:t("按起点分别关联视频"),onClick:()=>{
                lastEditAt.current=-Infinity;
                edit(p=>{linkItems(p,items);linkGenerated(p,items);});
                lastEditAt.current=-Infinity;
                setToast(t("已关联"));
              }});
            } else if(items.length) actions.push({label:ids.length===1?t("关联到所选视频"):anchor?t("关联到起点所在视频"):t("按 Ctrl 同时选择一个视频后关联"),disabled:!anchor,onClick:()=>apply(items,anchor)});
            if(detach.length) actions.push({label:items.length?t("解除关联"):t("解除此视频的全部关联"),onClick:()=>apply(detach)});
          }
          const join = project && transitionJoins(project).find(j=>j.leftId===clipMenu.targetClip);
          if (join) actions.push({label:t("片尾转场"),onClick:()=>{setSelected(join.leftId);setSelectedTransition(join.leftId);setPanel("transition");pause();seek(join.time);}});
          if (materialId && timelineObjects(project).some(item => item.id === materialId))
            actions.push({ label: t("进入子轨道编辑"), onClick: () => { void editTimelineObject(materialId); } });
          if (clipMenu.ids.length) {
            actions.push({label:t("删除并留空  Delete"),onClick:()=>removeSegment()});
            actions.push({label:t("波纹删除  Shift+Delete"),onClick:()=>removeSegment(true)});
          }
          if (clipMenu.ids.length || clipMenu.effects?.length)
            actions.push({ label: t("复制"), onClick: () => copyTimelineSelection(clipMenu.ids, clipMenu.effects || []) });
          actions.push({ label: t("粘贴"), disabled: !timelineClipboard.current, onClick: () => { void pasteTimelineSelection(clipMenu.time ?? timeRef.current); } });
          if (materialId && libraryItems.some(item => item.id === materialId))
            actions.push({ label: t("在素材库选中"), onClick: () => {
              if (!editorLayout.visible.library) updateLayout({ ...editorLayout, visible: { ...editorLayout.visible, library: true } });
              setLibraryReveal({ id: materialId, nonce: Date.now() });
            } });
          return actions;
        })()}
        onClose={closeClipMenu} onSelect={mode => {
          if (!project) return;
          edit(p => applyClipPlacementMode(p, clipMenu.ids, mode)); pause(); setPanel("canvas");
        }} />}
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
        onMakePermanent={async item => {
          await invoke("make_workspace_project_permanent", { directory: item.directory });
          await workspace.refresh();
          await refreshHub();
          setToast(t("已转为正式项目"));
        }}
        onForget={async item => { await invoke("forget_workspace_project", { directory: item.directory }); await workspace.refresh(); await refreshHub(); }}
        onTrash={async item => { await invoke("trash_workspace_project", { directory: item.directory }); await workspace.refresh(); await refreshHub(); }}
        onTrashTemporary={async projects => {
          const results = await invoke<TrashProjectResult[]>("trash_temporary_workspace_projects", { directories: projects.map(item => item.directory) });
          setHubProjects(items => items.filter(item => !results.some(result => result.directory === item.directory && !result.error)));
          await Promise.all([workspace.refresh(), refreshHub()]).catch(console.error);
          return results;
        }}
        onReveal={item => invoke("reveal_path", { path: item.directory })}
        loadCover={native ? loadProjectCover : undefined} />}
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
      {autoZoomConfirmation && <AutoZoomConfirmation count={autoZoomConfirmation.count}
        onClose={() => setAutoZoomConfirmation(null)}
        onChoose={existing => void generateAutoZoom(autoZoomConfirmation.project, autoZoomConfirmation.segmentIds, existing)} />}
      {materialConfirmation && <Dialog title={t("删除素材")} subtitle={t("移除素材及其时间轴引用")} icon={Trash2}
        onClose={() => { materialConfirmation.resolve(false); setMaterialConfirmation(null); }}>
        <p style={{ padding: "24px 28px", lineHeight: 1.8 }}>{materialConfirmation.text}</p>
        <footer>
          <button className="button" autoFocus onClick={() => { materialConfirmation.resolve(false); setMaterialConfirmation(null); }}>{t("取消")}</button>
          <button className="button primary" onClick={() => { materialConfirmation.resolve(true); setMaterialConfirmation(null); }}>{t("移除素材")}</button>
        </footer>
      </Dialog>}
      {modal === "timeline-save" && project && <Dialog title={t(updatingTimeline ? "保存并更新引用" : "保存为时间轨道")} icon={Save}
        onClose={() => { if (!libraryBusy) setModal(null); }}>
        <div className="timeline-save-body">
          {!updatingTimeline && <label>{t("轨道名称")}<input autoFocus maxLength={100} aria-label={t("轨道名称")} value={timelineName} disabled={libraryBusy}
            onChange={event => { setTimelineName(event.target.value); setTimelineError(""); }}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && !libraryBusy) { event.preventDefault(); void saveTimelineObject(timelineName); } }} /></label>}
          <p className="fine-print">{t("创建后将当前内容收进可编辑的子轨道，并用子轨道对象替换。修改后自动更新所有父级引用。")}</p>
          {libraryBusy && <p role="status">{t("正在保存…")}</p>}
          {timelineError && <p className="resource-warning" role="alert">{timelineError}</p>}
        </div>
        <footer><button className="button" disabled={libraryBusy} onClick={() => setModal(null)}>{t("取消")}</button>
          <button className="button primary" disabled={libraryBusy || (!updatingTimeline && !timelineName.trim())}
            onClick={() => void saveTimelineObject(updatingTimeline ? undefined : timelineName)}>{t("保存")}</button></footer>
      </Dialog>}
      {modal === "export" && project && (
        <Dialog
          title={t("导出作品")}
          className={batchExport ? "graphite-export-dialog batch-mode" : "graphite-export-dialog"}
          subtitle={batchExport ? project.name : activeExportTrack?.name || project.name}
          icon={Share}
          headerActions={<IconButton icon={FolderOpen} label={t("打开输出目录")} disabled={!native}
            onClick={() => void invoke("open_export_directory", { directory: exportFolder, projectDirectory: exportProjectFolder }).catch(report)} />}
          wide
          onClose={() => {
            if (!exporting) setModal(null);
          }}
        >
          <div className="export-body">
            <div className="export-options">
              <TimelineExportPicker items={batchExport ? batchRows : exportTracks}
                batch={batchExport}
                onBatch={value => { setBatchExport(value); setExportDone(false); setExportMessage(""); setExportedPaths([]); setExportProgress(0); }} ids={batchIds} onIds={ids=>{setBatchIds(ids);setExportDone(false);}} disabled={exporting} />
              {!batchExport && <>
              <label className="export-label">{t("文件名")}</label>
              <ExportFileName base={exportInputName} full={exportTarget ? fileNameOf(exportTarget) : `${exportBaseNow}.${audioOnly ? "m4a" : videoFormat}`} disabled={exporting}
                onCommit={name => {
                  setExportDone(false);
                  if (activeExportTrack) setTrackExportName(name);
                  else { setExportName(name); rememberExport({ name }); }
                }} />
              <div className="export-suffix" role="group" aria-label={t("文件名后缀")}>
                <span>{t("文件名后缀")}</span>
                {SUFFIX_PARTS.map(part => (
                  <button key={part} type="button" aria-pressed={!!exportSuffix[part]} className={exportSuffix[part] ? "selected" : ""}
                    disabled={exporting || (audioOnly && part !== "date")}
                    onClick={() => changeExportPreferences({ suffix: { ...exportSuffix, [part]: !exportSuffix[part] } })}>
                    {nameParts[part]}
                  </button>
                ))}
              </div>
              {exportTarget && fileNameOf(exportTarget) !== `${exportBaseNow.trim()}.${audioOnly ? "m4a" : videoFormat}` ? (
                <p className="export-version-note">{t("同名文件已存在，将保存为 {name}", { name: fileNameOf(exportTarget) })}</p>
              ) : exportTarget && fileNameOf(exportTarget) !== `${exportInputName.trim()}.${audioOnly ? "m4a" : videoFormat}` && (
                <p className="export-version-note">{t("将保存为 {name}", { name: fileNameOf(exportTarget) })}</p>
              )}
              </>}
              {!batchExport && exportControls}
            </div>
            <div className="export-preview">
              {batchExport ? <div className="export-options">{exportControls}</div> : <>
              <label className="export-label">
                {native ? t("项目封面") : t("素材画面 · 浏览器预览")}
              </label>
              <div
                className="export-still"
                style={{ aspectRatio: ratio, background: "var(--soft)" }}
              >
                {exportCover ? (
                  <img src={exportCover} alt={t("项目封面")} style={{ borderRadius: 0, boxShadow: "none" }} />
                ) : (
                  <div className="composite-status">
                    <span>{t("导出后，成片中播放头所在的画面会存为项目封面。")}</span>
                  </div>
                )}
              </div>
              </>}
              <dl>
                <div>
                  <dt>{t("格式")}</dt>
                  <dd><select className="export-format" aria-label={t("格式")} value={audioOnly ? "audio" : videoFormat}
                    disabled={exporting} onChange={event => { changeExportPreferences(event.target.value==="audio"?{audioOnly:true}:{audioOnly:false,videoFormat:event.target.value}); }}>
                    <option value="mp4">MP4 / H.264</option><option value="mov">MOV / ProRes 4444 · Alpha</option><option value="gif">GIF</option>
                    <option value="audio">M4A / AAC · {t("仅音频")}</option>
                  </select></dd>
                </div>
                <div>
                  <dt>{t("分辨率")}</dt>
                  <dd>
                    {batchExport ? t("按各轨道原始尺寸") : `${exportDimensions.width} × ${exportDimensions.height}`}
                  </dd>
                </div>
                <div>
                  <dt>{t("帧率")}</dt>
                  <dd>{batchExport ? t("按各轨道原始帧率") : `${exportFps} fps`}</dd>
                </div>
                <div>
                  <dt>{t("时长")}</dt>
                  <dd>{timecode(videoFormat === "gif" && !audioOnly && !batchExport ? Math.max(0,Math.min(gifEnd,exportDuration)-gifStart) : exportDuration)}</dd>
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
              {!exporting && !exportDone && exportMessage && <p role="status" className="fine-print">{exportMessage}{exportedPaths.length > 0 && ` · ${t("已完成 {count} 个文件", { count: exportedPaths.length })}`}</p>}
              {exportDone && (
                <div className="export-success">
                  <Check size={19} />
                  {t("导出完成")}<div className="exported-paths">{exportedPaths.map(path => <p key={path}>{path}</p>)}</div>
                  <button className="text-button" onClick={() => void invoke("open_export_file", { path: exportPath }).catch(report)}><Play size={13} /> {t("播放")}</button>
                  <button className="text-button" onClick={() => void invoke("reveal_path", { path: exportPath }).catch(report)}><FolderOpen size={13} /> {t("在文件夹中显示")}</button>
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
                disabled={exporting || !native || (batchExport ? !batchIds.some(id => savedTimelines.some(object => object.id === id)) : exportDuration <= 0)}
                onClick={beginExport}
              >
                {exporting ? (
                  <LoaderCircle size={17} className="spin" />
                ) : (
                  <Share size={17} />
                )}{" "}
                {batchExport ? t("批量导出 {count} 条轨道", { count: batchIds.filter(id => savedTimelines.some(object => object.id === id)).length }) : exportDone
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
      {resourcesOpen && <ProjectResources initialCleanup={resourcesOpen === "cleanup"} load={loadResources} clean={cleanResources} onClose={() => setResourcesOpen(null)} onOpen={openResourceDirectory}/>}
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
          uiScale={uiScale} onUiScaleChange={setUiScale}
          layoutOptions={OPTIONAL_REGIONS.map(region => ({ id: region, label: t(REGION_LABELS[region]), checked: editorLayout.visible[region], onChange: () => toggleRegion(region) }))}
          showTimelineCache={showTimelineCache} onTimelineCacheChange={setShowTimelineCache}
          onOpenDiagnostics={() => void invoke("open_recording_diagnostics").catch(report)}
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
