import {sameEdit} from "./editor/sameEdit";
import {keystrokeHudOf} from "./keystrokeHud";
import {useBehindGraphics} from "./useBehindGraphics";
import {useStylePackRevision} from "./packaging/useStylePackRevision";
import {withSubtitleTrack} from "./exportOverlays";
import {followReference} from "./followGeometry";
import { adoptTake, followers, linkGenerated, linkItems, linkWarnings, pruneLinks, retainTracks, splitLinks } from "./clipLinks";
import { transitionJoins, setVideoTransition } from "./videoTransitions";
import { hasAutoZoomActivity, prepareAutoZoom } from "./autoZoom";
import { AutoZoomConfirmation, type AutoZoomExisting } from "./ui/AutoZoomControls";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { open, save, ask } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { dragTargets, effectEdges, snapEdges } from "./timelineSnap";
import { motionOf } from "./motion";
import AppShell from "./layout/AppShell";
import { setUiScale, useUiScale } from "./ui/uiScale";
import { monitorSnapshot } from "./monitorSnapshot";
import StatusBar, { type StatusItem } from "./layout/StatusBar";
import { DEFAULT_LAYOUT, OPTIONAL_REGIONS, REGION_LABELS, loadLayout, saveLayout, type EditorLayout, type OptionalRegion } from "./layout/layoutConfig";
import { t, translateMessage, languagePreference, setLanguagePreference, type LanguagePreference } from "./i18n";
import useLanguage from "./i18n/useLanguage";
import { IconButton } from "./ui/primitives";
import SettingsDialog, { SupportSheet, type SettingsTab, type ThemePreference } from "./settings/SettingsDialog";
import FirstUseGuide, { onboardingCompleted } from "./onboarding/FirstUseGuide";
import { APP_EDITION, APP_VERSION } from "./appInfo";
import useEditorPersistence from "./useEditorPersistence";
import { storePreviewMedia, loadPreviewMedia } from "./editorSession";
import useTimelineScrub from "./useTimelineScrub";
import useCaptureConfiguration from "./useCaptureConfiguration";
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
import { mediaPreviewArgs, screenTiles, screenZoom } from "./screenGroup";
import { loadMediaPreview } from "./mediaPreviewQueue";
import { moveImageLayer } from "./imageLayers";
import { ViewportContext, type ViewportTool } from "./ui/ViewportTools";
import { formatSize } from "./exportHistory";
import { PlaybackHead } from "./PlaybackPosition";
import { handlePlaybackSpace } from "./playbackShortcut";
import { createPlaybackClock, type PlaybackSample } from "./playbackClock";
import { previewTrackKey, useGpuPreview } from "./useGpuPreview";
import { trimPreviewTime } from "./linkedContent";
import RulerMarkers, { MARKER_COLORS } from "./RulerMarkers";
import { applySubtitleStyle, insertSubtitleAt, parseSrt, toSrt, type Subtitle } from "./subtitles";
import { useMonitorOverlays } from "./monitorOverlays";
import { useNestedOverlayTracks } from "./useNestedOverlayTracks";
import ProjectResources, { ResourceMenu, type ResourceOverview } from "./ProjectResources";
import MaterialLibrary, { useLibraryWidth, type LibraryItem, type MediaProperties } from "./MaterialLibrary";
import { resolveLibraryDeletionIds } from "./libraryIdentity";
import { unusedMaterialIds } from "./unusedMaterials";
import { libraryFolders, RECORDINGS_FOLDER, TIMELINES_FOLDER } from "./mediaLibrary";
import { timelineUpdateImpact, timelineObjects, timelineFrames, timelineObjectName, timelineContent, sameTimelineContent, normalizeTimelineProject, nestCurrentTimeline, commitActiveTimeline, openTimelineObject, timelineParent, timelineView, rememberTimelineView, type TimelineView, assertTimelineInsertion, syncTimelineSources } from "./timelineObjects";
import { copyTimeline, pasteTimeline, type TimelineClipboard } from "./timelineClipboard";
import useClipReorder from "./useClipReorder";
import useTimelineZoom from "./useTimelineZoom";
import useTimelineMarquee from "./useTimelineMarquee";
import { TimelineHoverGuide } from "./TimelineAssist";
import { recordingMarkerRows, timelineMarker, migrateMarkers } from "./timelineAssistModel";
import { placeMarker } from "./model";
import { useTimelineHoverPreview } from "./useTimelineHoverPreview";
import useLibraryDrop from "./useLibraryDrop";
import { setObjectColors } from "./ObjectColor";
import { selectTimelineClips } from "./timelineSelection";
import { effectSelectionOrder, selectTimelineEffects, moveSelectedEffects, deleteSelectedEffects, type EffectSelection } from "./effectSelection";
import { copyEffects, pasteEffects, pasteEffectAttributes, clipboardInsertionTime, type EffectClipboard, type ClipboardPointer } from "./effectClipboard";
import { pixelsPerSecond, timelineExtent, rulerTicks } from "./timelineGeometry";
import { useStableCallback } from "./useStableCallback";
import { ClipContextMenuHost, type ClipMenuState } from "./editor/ClipContextMenuHost";
import { EDITOR_TOOLS, PRESET_DEFINITIONS, STAGE_THEME_PRESETS, generateBrowserThumbnails, type Modal, type Panel } from "./editor/constants";
import { MaterialConfirmDialog, TimelineSaveDialog } from "./editor/EditorDialogs";
import { EditorInspectorPane } from "./editor/EditorInspectorPane";
import { ExportDialog } from "./editor/ExportDialog";
import { GpuRequiredDialog } from "./editor/GpuRequiredDialog";
import { MemoDialog } from "./editor/MemoDialog";

import { emptyTextIds, selectRows, type TextTab, type TextMenu, type Modifiers } from "./editor/textObjects";
import { convertText } from "./editor/convertText";
import EffectsLibrary from "./EffectsLibrary";
import {createGraphic,type GraphicPreset} from "./effectPresets";
import { makeCallout, makeTitleCard } from "./visualOverlays";
import { PreviewStage } from "./editor/PreviewStage";
import { TimelineToolbar } from "./editor/TimelineToolbar";
import { TimelineVideoTrack } from "./editor/TimelineVideoTrack";
import { TopBar } from "./editor/TopBar";
import { useExportController } from "./editor/useExportController";
import { useTimelineGestures } from "./editor/useTimelineGestures";
import { useUpdateChecker } from "./editor/useUpdateChecker";

// Large panels depend on the document and selection, independently of the
// native playback clock. Keep them stable through unrelated editor updates.
const MemoEffectTrackRows = memo(EffectTrackRows);
import { transformLatest } from "./projectTransactions";
import { mediaImpact, sourceHasSound, insertImage, transferMedia, independentMedia, replaceMedia, type MediaTarget } from "./mediaPlacement";
import { cloneProject } from "./projectClone";
import { nonFiniteNumberPath, requireFiniteProjectNumbers } from "./projectNumbers";
import { clipEnd, clipRanges } from "./model";
import { closeGap, deleteClips, gaps, insertBlock, moveVideoSelection } from "./timelineGaps";
import { promote, projectSources, resolveSource, appendSources, removeSource, trimTimelineSegment, insertFreezeFrame, setTimelinePlaybackRates, segmentLayout, reorderTimelineSegments } from "./projectSources";
import { createSceneEvaluator, cropOf, sceneAt } from "./scene";
import { applyProjectFormat, projectFormat, setProjectFormat } from "./projectFormat";
import { resolveCanvasRatio } from "./canvasRatio";
import { backgroundPreview } from "./backgroundPreview";
import { placeCamera } from "./camera";
import { animateTrackOrder, trackPositions } from "./TimelineEffectTracks";
import { DEFAULT_TRACK_ORDER, disabledTracks, loadTrackOrder, moveTrack, saveTrackOrder, withoutDisabledTracks } from "./trackLayout";
import { libraryInsertion } from "./useLibraryDrop";
import { fileDropKind } from "./mediaLibrary";
import {
  buildTimelineTracks,
  isTrackLocked,
  lockedTracks,
  stabilizeTrackLanes,
  visibleEffectOrder,
  LENS_TRACK_KINDS,
  TIMELINE_LAYOUT,
  EffectTrackLabels,
  EffectTrackRows,
  type EffectKind,
  type TrackEffect,
} from "./TimelineEffectTracks";
import {
  ArrowLeft,
  AudioLines,
  FileVideo,
  Film,
  FolderOpen,
  LoaderCircle,
  Lock,
  LockOpen,
  Save,
  Video,
  Volume2,
  VolumeX,
  X,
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
  const [clipMenu, setClipMenu] = useState<ClipMenuState | null>(null);
  const [libraryReveal, setLibraryReveal] = useState<{id: string; nonce: number} | null>(null);
  const closeClipMenu = useCallback(() => setClipMenu(null), []);
  const selectedClipIds = isTrackLocked(project, "video") ? [] :
    (project?.segments || []).filter(segment => selectedClips.includes(segment.id)).map(segment => segment.id);
  const [rippleInsert,setRippleInsert]=useState(false);
  const [gapId,setGapId] = useState("");
  const emptyRanges = useMemo(() => project ? gaps(project) : [], [project]);
  const selectedGap = !selectedClipIds.length && !selectedEffects.length && emptyRanges.find(g => g.id === gapId);
  function setSelected(id: string) { setMarkerSelection([]); setMarkerActive(false); setSelectedZoom(""); setSelectedEffectId(""); setGapId(""); setSelectedTransition(""); setSelectionDomain("clips"); setSelectedEffects([]); setPrimarySelected(id); setSelectedClips(id ? [id] : []); selectionAnchor.current = id; }
  function selectClip(id: string, toggle = false, range = false) {
    if (isTrackLocked(project, "video")) {
      setToast(t("主画面轨道已锁定，点击左侧锁图标解锁后可编辑"));
      return;
    }
    setPanel("transform"); setMarkerSelection([]); setMarkerActive(false);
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
  const librarySize = useLibraryWidth();
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [takePreviews, setTakePreviews] = useState<Record<string, { project: Project; thumbnail?: string }>>({});
  const [materialConfirmation, setMaterialConfirmation] = useState<{ text: string; media?:boolean; resolve: (confirmed: boolean) => void } | null>(null);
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
      const count = (kind === "zooms" ? LENS_TRACK_KINDS : [kind])
        .reduce((sum, source) => sum + (project?.[source]?.length ?? 0), 0);
      const before = trackCounts.current[kind];
      if (before !== undefined && count > before) opened.push(kind);
      trackCounts.current[kind] = count;
    }
    if (opened.length) setCollapsedTracks(value => ({ ...value, ...Object.fromEntries(opened.map(kind => [kind, false])) }));
  }, [project]);
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const [textTab, setTextTab] = useState<TextTab>("subtitles");
  const [textQueries, setTextQueries] = useState({ subtitles: "", bookmarks: "" });
  const [textMenu, setTextMenu] = useState<TextMenu | null>(null);
  const [selectedMarkerIds, setMarkerSelection] = useState<string[]>([]);
  const markerSelection = useMemo(() => {
    const visible = new Set(recordingMarkerRows(project).map(row => row.markerId));
    return selectedMarkerIds.filter(id => visible.has(id));
  }, [project, selectedMarkerIds]);
  // Keep the surviving targets on undo, deletion and drag copies. Never substitute an unrelated object.
  useEffect(()=>{
    if(!project)return;
    const clipIds=new Set(project.segments.map(x=>x.id));
    const clips=isTrackLocked(project, "video") ? [] : selectedClips.filter(id=>clipIds.has(id));
    const byKind=new Map<EffectKind,Set<string>>();
    const effects=selectedEffects.filter(e=>{
      if (isTrackLocked(project, e.kind)) return false;
      let ids=byKind.get(e.kind);
      if(!ids){ids=new Set(project[e.kind]?.map(x=>x.id));byKind.set(e.kind,ids)}
      return ids.has(e.id);
    });
    if(clips.length!==selectedClips.length)setSelectedClips(clips);
    if(effects.length!==selectedEffects.length)setSelectedEffects(effects);
    if(!clips.includes(selected) && selected!==(clips[0]??""))setPrimarySelected(clips[0]??"");
    const nextZoom=effects.filter(e=>e.kind==="zooms");
    const other=effects.filter(e=>e.kind!=="zooms");
    if(!nextZoom.some(e=>e.id===selectedZoom) && selectedZoom!==(nextZoom[0]?.id??""))setSelectedZoom(nextZoom[0]?.id??"");
    if(!other.some(e=>e.id===selectedEffectId) && selectedEffectId!==(other[0]?.id??""))setSelectedEffectId(other[0]?.id??"");
    const domain=effects.length ? clips.length?"mixed":"effects":"clips";
    if(domain!==selectionDomain)setSelectionDomain(domain);
    if(selectedTransition && !clips.includes(selectedTransition))setSelectedTransition("");
  },[project,selectedClips,selectedEffects,selected,selectedZoom,selectedEffectId,selectionDomain,selectedTransition]);
  const [markerActive, setMarkerActive] = useState(false);
  const [lastMarkerColor, setLastMarkerColor] = useState(() => localStorage.getItem("dogsc-marker-color") || MARKER_COLORS[0]);
  const textAnchor = useRef<Partial<Record<TextTab, string>>>({});
  const subtitleSelection = selectedEffects.filter(e => e.kind === "subtitles").map(e => e.id);
  const [undoNotice, setUndoNotice] = useState<{ message: string; project: Project | null } | null>(null);
  useEffect(() => { if (panel !== "text") { setTextMenu(null); setMarkerActive(false); } }, [panel]);
  useEffect(() => {
    setMarkerSelection([]); setMarkerActive(false); setTextMenu(null); textAnchor.current = {};
    setTextQueries({ subtitles: "", bookmarks: "" });
  }, [project?.id, project?.timelineLibrary?.activeId]);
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
  const [monitorGeneration, refreshMonitor] = useState(0);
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
        refreshMonitor(n => n + 1);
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
  const [formatSourceId, setFormatSourceId] = useState<string | null>(null);
  const selectFormatSource = useCallback((ids: string[]) => setFormatSourceId(ids.length === 1 ? ids[0] : null), []);
  const [timelineName, setTimelineName] = useState(""), [timelineError, setTimelineError] = useState("");
  const [updatingTimeline, setUpdatingTimeline] = useState(false);
  const parentTimeline = timelineParent(project);
  const activeColor = project?.objectColors?.[project.timelineLibrary?.activeId ?? ""];
  const assetColors = useMemo(() => new Map((project?.mediaAssets || []).map(asset =>
    [asset.sourcePath, project?.objectColors?.[asset.id]] as const)), [project?.mediaAssets,project?.objectColors]);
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
  const [workRange, setWorkRange] = useState<{ start: number; end: number } | null>(null);
  const workRangeRef = useRef<{ start: number; end: number } | null>(null);
  workRangeRef.current = workRange;
  const clampedWorkRange = useMemo(() => {
    if (!workRange || duration <= 0.05) return null;
    const start = Math.max(0, Math.min(workRange.start, duration));
    const end = Math.max(start, Math.min(workRange.end, duration));
    return end - start > 0.02 ? { start, end } : null;
  }, [workRange, duration]);
  workRangeRef.current = clampedWorkRange;

  const setWorkIn = useCallback(() => {
    if (duration <= 0.05) return;
    const at = Math.max(0, Math.min(timeRef.current, Math.max(0, duration - 0.05)));
    setWorkRange((prev) => {
      const end = prev && prev.end > at + 0.05 ? Math.min(prev.end, duration) : duration;
      return { start: at, end };
    });
  }, [duration]);

  const setWorkOut = useCallback(() => {
    if (duration <= 0.05) return;
    const at = Math.max(0.05, Math.min(timeRef.current, duration));
    setWorkRange((prev) => {
      const start = prev && prev.start < at - 0.05 ? Math.max(0, prev.start) : 0;
      return { start, end: at };
    });
  }, [duration]);

  const clearWorkRange = useCallback(() => {
    setWorkRange(null);
  }, []);

  const beginWorkRangeDrag = useCallback(
    (edge: "start" | "end", e: React.PointerEvent) => {
      const current = workRangeRef.current;
      if (!current || duration <= 0.05) return;
      e.preventDefault();
      e.stopPropagation();
      const targetEl = e.currentTarget as HTMLElement;
      targetEl.setPointerCapture(e.pointerId);
      const originX = e.clientX;
      const originVal = edge === "start" ? current.start : current.end;
      const onMove = (ev: PointerEvent) => {
        const nextVal = originVal + (ev.clientX - originX) / ppsRef.current;
        setWorkRange((prev) => {
          if (!prev) return prev;
          if (edge === "start") {
            return { start: Math.max(0, Math.min(nextVal, prev.end - 0.05)), end: prev.end };
          }
          return { start: prev.start, end: Math.min(duration, Math.max(nextVal, prev.start + 0.05)) };
        });
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [duration],
  );

  const report = (e: unknown) => {
    const message = translateMessage(typeof e === "string" ? e : e instanceof Error ? e.message : String(e));
    if (standalone === "recorder") setRecorderError(message);
    else setToast(message);
  };
  const {
    exporting,
    exportRun,
    savedTimelines,
    openExport,
    resetExportSelection,
    dialogProps: exportDialogProps,
  } = useExportController({
    native,
    modal,
    setModal,
    project,
    projectRef,
    projectPath,
    projectDirectory,
    timeRef,
    workRange: clampedWorkRange,
    pause: () => pause(),
    report,
    saveTimelineObject: (name) => saveTimelineObject(name),
    withSubtitleTrack,
  });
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
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const zoomTimeline = useTimelineZoom(timelineRef, timelineScale, setTimelineScale, timeRef, () => !!dragCommit.current);
  const fitTimeline = useCallback(() => {
    if (duration <= 0) return;
    const width = timelineRef.current?.clientWidth || timelineViewport;
    const targetScale = Math.max(0.125, Math.min(8, Math.max(120, width - 48) / (duration * pixelsPerSecond(1))));
    zoomTimeline(targetScale);
    requestAnimationFrame(() => {
      if (timelineRef.current) {
        timelineRef.current.scrollLeft = 0;
        sampleTimelineScroll();
      }
    });
  }, [duration, timelineViewport, zoomTimeline]);
  const marqueeBaseline = useRef({clips: [] as string[], effects: [] as EffectSelection[]});
  const marquee = useTimelineMarquee(timelineRef, (selection, add) => {
    const locked = lockedTracks(projectRef.current);
    const clips = locked.includes("video")
      ? []
      : [...new Set([...(add ? marqueeBaseline.current.clips : []), ...selection.clips])];
    const effects = [...(add ? marqueeBaseline.current.effects : []), ...selection.effects]
      .filter((e) => !isTrackLocked(projectRef.current, e.kind))
      .filter((value,index,all)=>all.findIndex(other=>other.kind===value.kind&&other.id===value.id)===index);
    setPanel("selection"); setSelectedTransition(""); setMarkerSelection([]); setMarkerActive(false); setGapId(""); setSelectedClips(clips); setPrimarySelected(clips[0] || ""); setSelectedEffects(effects);
    setSelectionDomain(clips.length && effects.length ? "mixed" : effects.length ? "effects" : "clips");
    setSelectedZoom(effects.find(effect=>effect.kind==="zooms")?.id || "");
    setSelectedEffectId(effects.find(effect=>effect.kind!=="zooms")?.id || "");
  }, () => { pause(); marqueeBaseline.current = {clips:selectedClipIds,effects:selectedEffects}; return beginDragTransaction(); });
  const extent = Math.max(timelineExtent(duration, timelineViewport, pps), (timelineScrollLeft + timelineViewport) / pps);
  const showLive = previewMode === "live";
  const hoverPreview = useTimelineHoverPreview({
    enabled: hoverPreviewEnabled, playing, blocked: showLive || !!modal || !!busy || !!dragCommit.current,
    generation: project, duration, playheadTime: time, pixelsPerSecond: pps, viewportRef: timelineRef,
    // No transport work: the GPU preview draws the hovered time (previewTime) itself.
  });
  const previewTime = hoverPreview.hoverTime ?? time;
  const scrub = useTimelineScrub(timelineRef, extent, pause, target => { if (duration > 0) seek(target); });
  const movingEffects = selectionDomain === "mixed" ? selectedEffects : [];
  const draggedEffects = (ids:string[]) => projectRef.current ? followers(projectRef.current,ids,selectedClipIds.includes(ids[0]) ? movingEffects : []) : [];
  const clipReorder = useClipReorder(project?.segments || [], pps, timelineRef, pause, reorderSegment, beginDragTransaction,
    {selectedIds: selectedClipIds,toOverlay:(id,copy,at)=>void mediaAction({kind:"main",id},copy?"copy":"move",at),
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
    native, standalone, project, projectPath, directory: projectDirectory, time, playing, paused: !!resourcesOpen || (libraryBusy && modal === "timeline-save"),
    restorePrevious: !startup || startup.kind === "resume",
    currentTime: () => timeRef.current,
    restore: (session, mediaUrl) => {
      applyProject(session.project, session.projectPath || "", mediaUrl);
      setDirty(true);
      dirtyRef.current = true;
      const restoredTime = Math.min(totalDuration(session.project), Math.max(0,session.time));
      setTime(restoredTime);
      timeRef.current = restoredTime;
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
    if (!toast) { setUndoNotice(null); return; }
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
    const previousTheme = next.presentationTheme;
    fn(next);
    pruneLinks(next);
    const invalid = nonFiniteNumberPath(next, old);
    if (invalid) { report(t("参数 {field} 不是有效数字，已保留修改前的状态。", { field: invalid })); return; }
    // Applying a theme replaces its baseline. Keep this command separate from
    // rapid slider edits on either side, even when reapplying the same theme.
    const appliedTheme = next.presentationTheme !== previousTheme;
    if (appliedTheme || now - lastEditAt.current > 300) setHistory((h) => [...h.slice(-49), cloneProject(old)]);
    lastEditAt.current = appliedTheme ? -Infinity : now;
    setFuture([]);
    projectRef.current = next;
    setProject(next);
    setDirty(true);
  }, []);
  /** Continuous edits (colour pickers): update without history, one undo step on commit. */
  const liveBaseline = useRef<Project | null>(null);
  const dirtyBeforeLive=useRef(false);
  const cancelLive=useCallback(()=>{
    const original=liveBaseline.current;
    liveBaseline.current=null;
    if(!original || original.id!==projectRef.current?.id || original.timelineLibrary?.activeId!==projectRef.current.timelineLibrary?.activeId)return;
    projectRef.current=original;setProject(original);
    dirtyRef.current=dirtyBeforeLive.current;setDirty(dirtyBeforeLive.current);
  },[]);
  const editLive = useCallback((fn: (p: Project) => void, commit: boolean) => {
    const current = projectRef.current;
    if (!current) return;
    const next = cloneProject(current);
    fn(next);
    const invalid = nonFiniteNumberPath(next, current);
    if (invalid) { report(t("参数 {field} 不是有效数字，已保留修改前的状态。", { field: invalid })); return; }
    if (!liveBaseline.current) {
      if(commit && sameEdit(current,next))return;
      dirtyBeforeLive.current=dirtyRef.current;
      liveBaseline.current=current;
    }
    projectRef.current = next;
    setProject(next);
    setDirty(true);
    if (commit) {
      const baseline = liveBaseline.current;
      if(sameEdit(baseline,next)){cancelLive();return}
      liveBaseline.current = null;lastEditAt.current=-Infinity;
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
          if (generated[0]) chooseEffect("zooms", generated[0].id);
          setToast(t("已为所选视频生成 {count} 个自动缩放，其他片段保持不变", {count: generated.length}));
        }
        if (action.type !== "autoZoom" && !updated.segments.some(s => s.id === selected)) setSelected(locate(updated, timeRef.current)?.segment.id || updated.segments[0]?.id || "");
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
  const trimLiveBaseline = useRef<Project | null>(null);
  function trimLive(start: number, end: number, edge: "start" | "end") {
    const p = projectRef.current;
    if (!p || !selected) return;
    const base = trimLiveBaseline.current ?? p;
    const seg = base.segments.find((s) => s.id === selected);
    if (!seg) return;
    const maxDur = resolveSource(base, seg).duration;
    const minSpan = Math.min(seg.sourceDuration, seg.playbackRate / base.fps);
    const clampedStart = Math.max(0, Math.min(start, maxDur - minSpan));
    const clampedEnd = Math.max(clampedStart + minSpan, Math.min(end, maxDur));
    if (!trimLiveBaseline.current) trimLiveBaseline.current = cloneProject(base);
    pause();
    const next = retainTracks(
      base,
      trimTimelineSegment(base, selected, clampedStart, clampedEnd, edge === "start"),
    );
    projectRef.current = next;
    setProject(next);
    setDirty(true);
    seek(trimPreviewTime(next, selected, edge));
  }
  function trim(start: number, end: number, edge: "start" | "end") {
    const base = trimLiveBaseline.current ?? projectRef.current;
    trimLiveBaseline.current = null;
    const seg = base?.segments.find((s) => s.id === selected);
    if (!seg || !base) return;
    const maxDur = seg.freeze ? seg.sourceStart + 3600 : resolveSource(base, seg).duration;
    const minSpan = Math.min(seg.sourceDuration, seg.playbackRate / base.fps);
    const clampedStart = Math.max(0, Math.min(start, maxDur - minSpan));
    const clampedEnd = Math.max(clampedStart + minSpan, Math.min(end, maxDur));
    if (
      !Number.isFinite(clampedStart) ||
      !Number.isFinite(clampedEnd) ||
      clampedEnd - clampedStart + 1e-9 < minSpan
    ) {
      report(t("裁短范围必须位于素材时长内，且至少保留一帧"));
      return;
    }
    const anchorEnd = edge === "start";
    if (native) {
      projectRef.current = base;
      void nativeEdit({
        type: "trim",
        segmentId: selected,
        sourceStart: clampedStart,
        sourceEnd: clampedEnd,
        anchorEnd,
      }, edge, base);
      return;
    }
    const next = retainTracks(base, trimTimelineSegment(base, selected, clampedStart, clampedEnd, anchorEnd));
    projectRef.current = next;
    setProject(next);
    setHistory((h) => [...h.slice(-49), base]);
    setFuture([]);
    setDirty(true);
    pause();
    seek(trimPreviewTime(next, selected, edge));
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
    } else {
      const found = STAGE_THEME_PRESETS.find((item) => item.id === name);
      edit((p) => {
        if (found) {
          p.canvas = { ...p.canvas, ...found.canvas };
        } else {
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
        }
      });
    }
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
    setPreviewMode(totalDuration(future[0]) > 0 ? "timeline" : "live");
  }
  useEffect(() => {
    if (project && !playingRef.current && !effectGesture) {
      const target = Math.min(timeRef.current, totalDuration(project));
      if (target !== timeRef.current) { timeRef.current = target; setTime(target); }
    }
  }, [project, effectGesture]);
  function pause() {
    setWaitForLayers(false);
    playbackClock.stop();
    setTime(timeRef.current);
    if (gpuEnabled) void invoke("gpu_preview_pause").catch(() => {});
    setPlaying(false);
    playingRef.current = false;
  }
  const [seekVersion, setSeekVersion] = useState(0);
  function seek(t: number) {
    setSeekVersion(v => v + 1);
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
  async function togglePlay() {
    setPreviewMode("timeline");
    if (!projectRef.current || !gpuEnabled) return;
    if (playingRef.current) { pause(); return; }
    if(waitForLayers){setWaitForLayers(false);return}
    if(!layersReady && (behind.required || nestedRequired || gpuPreview.acceptedTrack)){
      if(behind.failed)behind.retry();
      if(nestedFailed) retryNested();
      setWaitForLayers(true);setToast(t("正在准备图文层，完成后播放"));
      return;
    }
    startPlayback();
  }
  function startPlayback(){
    if(!projectRef.current || playingRef.current)return;
    playingRef.current = true;
    setPlaying(true);
    const wr = workRangeRef.current;
    if (wr) {
      const startAt =
        timeRef.current < wr.start - 0.02 || timeRef.current >= wr.end - 0.03
          ? wr.start
          : timeRef.current;
      seek(startAt);
    } else {
      seek(timeRef.current >= totalDuration(projectRef.current) - 0.03 ? 0 : timeRef.current);
    }
  }
  // While the GPU preview plays, its clock moves the playhead.
  useEffect(() => {
    if (!gpuEnabled) return;
    const unsubscribe=playbackClock.subscribe(()=>{
      const now = playbackClock.getSnapshot();
      timeRef.current = now;
      const wr = workRangeRef.current;
      if (playingRef.current && wr && now >= wr.end - 0.008) {
        pause();
        seek(wr.end);
        return;
      }
      if (!playingRef.current || dragCommit.current) return;
      const scroller = timelineRef.current;
      if (!scroller || scroller.clientWidth <= 0) return;
      const x = now * ppsRef.current;
      const viewLeft = scroller.scrollLeft;
      const viewRight = viewLeft + scroller.clientWidth;
      if (x > viewRight - 24 || x < viewLeft) {
        scroller.scrollLeft = Math.max(0, x - scroller.clientWidth * 0.15);
        sampleTimelineScroll();
      }
    });
    const off = listen<PlaybackSample>("gpu-preview-time", event => {
      if (playingRef.current && playbackClock.update(event.payload)) {
        setTime(event.payload.time);
        playingRef.current=false;
        setPlaying(false);
      }
    });
    return () => { playbackClock.stop(); unsubscribe(); void off.then(f => f()); };
  }, [gpuEnabled,playbackClock]);
  function applyProject(p: Project, path = "", mediaUrl?: string) {
    migrateMarkers(p);
    editorGeneration.current++;
    resetExportSelection();
    setPreviewMode("timeline");
    pause();
    setProject(p);
    projectRef.current = p;
    setProjectPath(path || (typeof p.workspaceProjectPath === "string" ? p.workspaceProjectPath : ""));
    setDirty(false);
    dirtyRef.current = false;
    setHistory([]);
    setFuture([]);
    restoreTimelineView(p, p.timelineLibrary?.activeId ? timelineView(p) : undefined);
    if (mediaUrl) mediaUrls.current.set(p.sourcePath, mediaUrl);
    if (!native) void Promise.all(projectSources(p).map(async source => {
      if (mediaUrls.current.has(source.sourcePath)) return;
      const blob = await loadPreviewMedia(source.id);
      if (blob) mediaUrls.current.set(source.sourcePath, URL.createObjectURL(blob));
    })).then(() => setBrowserMedia(value => value + 1)).catch(report);
  }
  function appendRecording(take: Project, beforeSegmentId?: string, at?: number): Promise<void> {
    // Resolve the recording on its own clock before merging a reused source.
    take = cloneProject(take);
    migrateMarkers(take);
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
              insertBlock(merged,block,target,rippleInsert,additions,offset,baseline.markers.length);
            }
          }
          migrateMarkers(merged);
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
      else void generateBrowserThumbnails(mediaUrl!, thumbnails => { if (active) setMediaPreviews(cache => ({ ...cache, [source.sourcePath]: { thumbnails, waveform: [] } })); });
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
  const replacementTarget:MediaTarget|undefined = selectedClipIds.length===1 && !selectedEffects.length ? {kind:"main",id:selectedClipIds[0]} :
    !selectedClipIds.length && selectedEffects.length===1 && selectedEffects[0].kind==="stickers" ? {kind:"overlay",id:selectedEffects[0].id} : undefined;
  async function mediaAction(target:MediaTarget,action:"move"|"copy"|"independent"|"replace",at?:number,replacement?:string){
    const p=projectRef.current;
    if(!p)return;
    pause();
    try{
      const next=cloneProject(p);
      let selected=target;
      if(action==="independent")independentMedia(next,target);
      else if(action==="replace")replaceMedia(next,target,replacement!);
      else selected=transferMedia(next,target,action==="copy",rippleInsert,at);
      const range=clipRanges(next.segments).find(r=>r.segment.id===selected.id);
      const overlay=next.stickers?.find(s=>s.id===selected.id);
      const start=range?.start??overlay?.start??0, length=range?range.end-range.start:overlay?.duration||0;
      const impact=mediaImpact(p,next);
      if(action!=="independent"){
        const text=[selected.kind==="main"?t("主轨"):t("叠加"),start.toFixed(2)+" s · "+length.toFixed(2)+" s",t("移动 {moved} 个片段，影响 {transitions} 个转场、{links} 个关联对象，其中 {masks} 个遮罩。",impact),
          action==="replace"?t("从新素材起点取样，长度不足时缩短片段。"):
          action==="copy"?t("副本默认静音。"):
          selected.kind==="main"?t("主轨使用舞台布局，叠加专属背景处理不生效。"):t("原位留空，关联效果保留在时间轴，请检查遮罩。")].join(" · ");
        if(!await new Promise<boolean>(resolve=>setMaterialConfirmation({text,media:true,resolve})))return;
      }
      if(projectRef.current!==p)throw Error(t("时间轴已改变，请重试"));
      lastEditAt.current=-Infinity;
      edit(doc=>Object.assign(doc,next));
      lastEditAt.current=-Infinity;
      setSelected(selected.kind==="main"?selected.id:"");
      if(selected.kind==="overlay"){
        setSelectionDomain("effects");chooseEffect("stickers",selected.id);
      }else setPanel("selection");
      seek(start);
    }catch(error){report(error);}
  }
  async function insertLibraryItem(id: string, beforeSegmentId?: string, at?:number) {
    const asset=projectRef.current?.mediaAssets?.find(a=>a.id===id);
    if(asset){
      const start=at??timeRef.current;
      if(asset.kind==="audio")return placeAsset(id,start);
      let clip="";
      edit(p=>{clip=insertImage(p,asset.sourcePath,start,rippleInsert);});
      if(clip){pause();setSelected(clip);setPanel("selection");seek(start);}
      return;
    }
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
    (id, folderId) => { if (projectRef.current) edit(p => { Object.assign(p, moveToFolder(p, [id], folderId)); }); }, placeOverlay);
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
    ...sources.filter(source=>!source.imageAssetId).map(source => ({ id: source.id, name: source.name, duration: source.duration,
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
      onOverlay: () => placeOverlay(source.id),
      onReplace: replacementTarget ? ()=>mediaAction(replacementTarget,"replace",undefined,source.id) : undefined,
      usedCount: (project?.segments.filter(segment => (segment.sourceId || project.id) === source.id).length || 0) + (project?.stickers?.filter(s => s.mediaSourceId === source.id).length || 0),
      onRename: (name: string) => renameMaterial(source.id, name), onDelete: () => deleteMaterial(source.id),
      onProperties: () => mediaProperties(source.sourcePath, { name: source.name, duration: source.duration, width: source.width, height: source.height, fps: native ? source.fps : undefined }),
    })),
    ...workspace.recordings.filter(take => !sources.some(source => source.id === take.id)).map(take => ({
      id: `take-${take.id}`, name: take.name, usedCount: 0, kind: "video" as const, folderId: folderOf(project, take.id, RECORDINGS_FOLDER),
      onReveal: native ? () => invoke<void>("reveal_path", { path: take.projectPath }) : undefined,
      duration: takePreviews[take.projectPath]?.project.duration, thumbnail: takePreviews[take.projectPath]?.thumbnail,
      onRename: (name: string) => renameMaterial(take.id, name), onDelete: () => deleteMaterial(take.id),
      onAppend: () => insertLibraryItem(`take-${take.id}`),
      onOverlay: () => placeOverlay(`take-${take.id}`),
      onProperties: async () => {
        const loaded = await invoke<Project>("open_project", { path: take.projectPath });
        return mediaProperties(loaded.sourcePath, { name: take.name });
      },
    })),
    ...(project?.mediaAssets || []).map(asset => ({
      id: asset.id, name: asset.name, kind: asset.kind, folderId: folderOf(project, asset.id),
      duration: asset.kind === "audio" ? asset.duration : undefined,
      thumbnail: asset.kind === "image" && native ? convertFileSrc(asset.sourcePath) : undefined,
      usedCount: asset.kind === "image" ? (project?.stickers || []).filter(sticker => sticker.sourcePath === asset.sourcePath).length + (project?.segments||[]).filter(s=>project?.sources?.some(a=>a.id===s.sourceId&&a.imageAssetId===asset.id)).length
        : ((project?.music as { assetId?: string }[] | undefined) || []).filter(clip => clip.assetId === asset.id).length,
      onAppend: () => asset.kind==="image"?insertLibraryItem(asset.id):placeAsset(asset.id,timeRef.current),
      onOverlay: asset.kind==="image"?()=>placeOverlay(asset.id):undefined,
      onReplace: asset.kind==="image" && replacementTarget ? ()=>mediaAction(replacementTarget,"replace",undefined,asset.id) : undefined,
      onRename: async (name: string) => edit(p => { Object.assign(p, renameMediaAsset(p, asset.id, name)); }),
      onDelete: async () => edit(p => { Object.assign(p, removeMediaAsset(p, asset.id)); }),
      onReveal: native ? () => invoke<void>("reveal_path", { path: asset.sourcePath }) : undefined,
      onProperties: () => mediaProperties(asset.sourcePath, { name: asset.name, duration: asset.duration, width: asset.width, height: asset.height }),
    })),
  // Handlers read the latest project through refs, so the list only tracks its visible inputs.
  ], [sources, workspace.recordings, project, mediaPreviews, timelineCovers, takePreviews, native, replacementTarget?.kind,replacementTarget?.id,rippleInsert]);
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
  async function placeOverlay(id:string, at=timeRef.current, point?:{x:number;y:number}) {
    if (projectRef.current?.mediaAssets?.some(a=>a.id===id)) return placeAsset(id,at,point);
    const take = workspace.recordings.find(r=>`take-${r.id}`===id);
    if (take) {
      const generation = editorGeneration.current;
      const recording = await invoke<Project>("open_project",{path:take.projectPath});
      if (generation !== editorGeneration.current) throw Error(t("工程已切换，已取消插入素材"));
      await ensureProject();
      await editLibrary(p=>addLibraryVideo(p,recording));
      id = projectRef.current?.sources?.find(s=>s.sourcePath===recording.sourcePath)?.id || recording.id;
    }
    const p = projectRef.current;
    if (!p) return;
    const source = projectSources(p).find(s=>s.id===id);
    if (!source || !(source.duration>0)) throw Error(t("素材已移除或工程已切换，请重新拖入"));
    assertTimelineInsertion(p,id);
    const start = Math.max(0,at);
    const sticker = {...makeSticker("",start,start+source.duration,p.stickers?.length||0),
      ...point, duration:source.duration, mediaSourceId:id, mediaMuted:true, animation:"none",
      backdropBlur:0, borderWidth:1, borderColor:"#8493A8"};
    pause();
    edit(next=>{
      if (!next.sources?.length) Object.assign(next,promote(next));
      next.stickers=[...(next.stickers||[]),sticker];
    });
    seek(start);
    if(sourceHasSound(p,id))setToast(t("已添加叠加画面，实例原声默认静音"));
    setCollapsedTracks(v=>({...v,stickers:false}));
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    chooseEffect("stickers",sticker.id);
  }
  async function placeAsset(assetId: string, at: number, point?:{x:number;y:number}) {
    const p = projectRef.current;
    const asset = p?.mediaAssets?.find(item => item.id === assetId);
    if (!p || !asset) return;
    const start = Math.max(0, at);
    if (asset.kind === "image") {
      const sticker = makeSticker(asset.sourcePath, start, Math.max(start + 5, totalDuration(p)), p.stickers?.length || 0);
      sticker.duration = 5;
      if (point) Object.assign(sticker,point);
      edit(next => { next.stickers = [...(next.stickers || []), sticker]; });
      setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
      chooseEffect("stickers",sticker.id);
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
    chooseEffect("music",clip.id);
  }
  type ImportedMedia = { kind: "video" | "audio" | "image"; name: string; sourcePath: string; duration: number; width: number; height: number; project?: Project | null };
  /** Copy dropped files into the project and place them by drop zone. */
  async function importFiles(paths: string[], zone: Exclude<DropZone, null>, folderId: string | null, clientX: number, clientY?:number) {
    if (!paths.length) return;
    const overlay=zone==="preview" || (clientY!==undefined && !!document.elementFromPoint(clientX,clientY)?.closest('[data-track-kind="stickers"]'));
    const rect=zone==="preview" && previewStageRef.current?.querySelector(".video-canvas")?.getBoundingClientRect();
    const point=rect && rect.width && rect.height && clientY!==undefined ? {
      x:Math.max(0,Math.min(1,(clientX-rect.left)/rect.width)),y:Math.max(0,Math.min(1,(clientY-rect.top)/rect.height)),
    }:undefined;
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
          if (overlay) await placeOverlay(added.id,dropTime,point);
          else await appendSourceAsset(added.id, target?.beforeSegmentId,target?.time);
        }
        for (const id of assetIds) if(!overlay)await insertLibraryItem(id,undefined,dropTime);else await placeAsset(id, dropTime,point);
      }
      const reused = result.imported.filter(item => (item as { reused?: boolean }).reused).length;
      setToast(t("已导入 {count} 个素材", { count: result.imported.length })
        + (reused ? t("（{count} 个已存在，未重复复制）", { count: reused }) : "")
        + (result.skipped.length ? t("；已跳过不支持的文件：{names}", { names: result.skipped.map(path => path.split(/[\\/]/).pop()).join("、") }) : ""));
    } catch (error) { report(error); }
    finally { setBusy(""); }
  }
  const [fileDropHint, setFileDropHint] = useState<{ time: number; label: string } | null>(null);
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
        const overlay=!!document.elementFromPoint(x,payload.position.y/(window.devicePixelRatio||1))?.closest('[data-track-kind="stickers"]');
        const at = kind === "video" && !overlay ? libraryInsertion(projectRef.current.segments, time).time : time;
        setFileDropHint({ time: at, label: overlay && kind!=="audio" ? t("叠加到画面") : kind === "video" ? t("插入视频") : kind === "image" ? t("插入贴图") : kind === "audio" ? t("插入音乐") : t("插入素材") });
      } else setFileDropHint(null);
      if (payload.type === "drop") {
        delete document.documentElement.dataset.fileDrop;
        setFileDropHint(null);
        if (target.zone) void importFilesRef.current(payload.paths, target.zone, target.folderId,x,payload.position.y/(window.devicePixelRatio||1));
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
    if ([projectRef.current,library?.main,...(library?.objects.map(o=>o.content)||[])].some(doc=>doc?.stickers?.some(s=>ids.includes(s.mediaSourceId||""))))
      throw Error(t("素材仍被叠加画面引用，请先移除引用"));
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
    const step = direction * s.playbackRate / (p.fps || 30), limit = s.freeze ? s.sourceStart + 3600 : resolveSource(p, s).duration;
    if (s.freeze) {
      const end = s.sourceStart + s.sourceDuration;
      const left = edge === "start" ? Math.max(end - 3600, Math.min(end - minimum, s.sourceStart + step)) : s.sourceStart;
      const right = edge === "end" ? Math.max(left + minimum, Math.min(limit, end + step)) : end;
      edit(next => Object.assign(next, retainTracks(next, trimTimelineSegment(next, id, left, right, edge === "start"))));
      return;
    }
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
    setSelected("");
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
  function insertFreezeFrameAtPlayhead(freezeDuration = 2.0) {
    const p = projectRef.current;
    if (!p || duration <= 0) return;
    if (isTrackLocked(p, "video")) {
      setToast(t("主画面轨道已锁定，点击左侧锁图标解锁后可编辑"));
      return;
    }
    pause();
    const at = Math.max(0, Math.min(totalDuration(p), timeRef.current));
    if (native) {
      void nativeEdit({ type: "freezeFrame", time: at, duration: freezeDuration });
      setToast(t("已插入 {seconds} 秒定格帧", { seconds: freezeDuration }));
      return;
    }
    try {
      const next = insertFreezeFrame(p, at, freezeDuration);
      projectRef.current = next;
      setProject(next);
      setHistory((h) => [...h.slice(-49), p]);
      setFuture([]);
      setDirty(true);
      setToast(t("已插入 {seconds} 秒定格帧", { seconds: freezeDuration }));
    } catch (error) {
      report(error);
    }
  }
  function split() {
    if (!project) return;
    if (isTrackLocked(project, "video")) {
      setToast(t("主画面轨道已锁定，点击左侧锁图标解锁后可编辑"));
      return;
    }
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
          sourceStart: s.freeze ? s.sourceStart : s.sourceStart + delta,
          sourceDuration: s.sourceDuration - delta,
        },
      );
      splitLinks(p,s.id,id,timeRef.current);
    });
    setSelected(id);
    pause();
  }
  function atomicEdit(fn: (p: Project) => void) {
    lastEditAt.current = -Infinity;
    edit(fn);
    lastEditAt.current = -Infinity;
  }
  function openKeys(){pause();setPanel("keys");setTextMenu(null);setEditingSubtitle(null)}
  function openText(tab: TextTab) {
    // An inactive list must never receive a destructive command.

    setPanel("text"); setTextTab(tab); setTextMenu(null);
    setMarkerActive(tab === "bookmarks");
    setEditingSubtitle(null);
  }
  function selectText(tab: TextTab, ids: string[], anchor?: string) {
    if (tab === "subtitles" && ids.length && isTrackLocked(projectRef.current, "subtitles")) return;
    textAnchor.current[tab] = anchor ?? ids.at(-1);
    setMarkerActive(tab === "bookmarks");
    setGapId(""); setSelectedTransition("");
    if (tab === "bookmarks") { setSelected(""); setMarkerActive(true); setMarkerSelection(ids); return; }
    setMarkerSelection([]); setSelectedZoom("");
    setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
    setSelectedEffects(ids.map(id => ({ kind: "subtitles", id })));
    setSelectedEffectId(ids.at(-1) ?? "");
    effectAnchor.current = ids.length ? { kind: "subtitles", id: textAnchor.current.subtitles! } : null;
  }
  function convertSelectedText(from: TextTab, ids: string[], keep: boolean) {
    const before = projectRef.current;
    if (!before || !ids.length) return;
    pause();
    let targets: string[] = [];
    atomicEdit(p => { targets = convertText(p, from, ids, keep, lastMarkerColor); });
    if (!targets.length || projectRef.current === before) return;
    const tab = from === "bookmarks" ? "subtitles" : "bookmarks";
    openText(tab);
    selectText(tab, targets);
    setTextQueries(q => ({ ...q, [tab]: "" }));
    setTextFocus({ tab, id: targets[0], revealOnly: true });
  }
  async function confirmTextDelete(tab: TextTab, count: number) {
    if (count <= 1) return true;
    const message = tab === "bookmarks" ? t("删除选中的 {count} 个书签？", { count }) : t("删除选中的 {count} 条字幕？", { count });
    return native ? ask(message, { title: t("确认删除"), kind: "warning", okLabel: t("删除"), cancelLabel: t("取消") }) : window.confirm(message);
  }
  async function deleteText(tab: TextTab, requested: string[], empty = false) {
    const p = projectRef.current;
    if (!p) return;
    if (tab === "subtitles" && isTrackLocked(p, "subtitles")) return;
    const available = new Set((tab === "bookmarks" ? p.markers : p.subtitles ?? []).map(item => item.id));
    const ids = new Set((empty ? emptyTextIds(p, tab) : requested).filter(id => available.has(id)));
    if (!ids.size || (!empty && !(await confirmTextDelete(tab, ids.size))) || projectRef.current !== p) return;
    atomicEdit(next => {
      if (tab === "bookmarks") next.markers = next.markers.filter(m => !ids.has(m.id));
      else next.subtitles = (next.subtitles ?? []).filter(item => !ids.has(item.id));
    });
    selectText(tab, (tab === "bookmarks" ? markerSelection : subtitleSelection).filter(id => !ids.has(id)));
    const message = tab === "bookmarks" ? t("已删除 {count} 个书签", { count: ids.size }) : t("已删除 {count} 条字幕", { count: ids.size });
    setUndoNotice({ message, project: projectRef.current }); setToast(message);
  }
  async function removeSegment(ripple = false) {
    if (!project) return;
    if(panel==="keys")return;
    if (panel === "text" && textTab==="subtitles"){await deleteText("subtitles",subtitleSelection);return}
    if (panel === "text" && textTab === "bookmarks") {
      await deleteText("bookmarks", markerSelection);
      return;
    }
    if ((selectedTransition || selectedGap) && isTrackLocked(project, "video")) return;
    if (selectedTransition) { atomicEdit(p => setVideoTransition(p, selectedTransition, null)); setSelected(""); return; }
    if (selectedGap) {
      atomicEdit(p => closeGap(p,selectedGap.id));
      setGapId(""); pause(); seek(selectedGap.start); return;
    }
    const ids = selectionDomain === "effects" ? [] : selectedClipIds;
    if (!ids.length && !selectedEffects.length) return;
    if (!ids.length && subtitleSelection.length && subtitleSelection.length === selectedEffects.length) {
      await deleteText("subtitles", subtitleSelection);
      return;
    }
    const detached=(project.clipLinks??[]).filter(link=>ids.includes(link.clip) && !selectedEffects.some(x=>x.kind===link.kind&&x.id===link.id)).length;
    if(detached || (subtitleSelection.length && ids.length+selectedEffects.length>1)){
      const message=t("删除选中的 {count} 个对象？",{count:ids.length+selectedEffects.length})+(detached?"\n"+t("{count} 个关联对象将保留并解除关联，请检查遮罩位置。",{count:detached}):"");
      const confirmed=native?await ask(message,{title:t("确认删除"),kind:"warning",okLabel:t("删除"),cancelLabel:t("取消")}):window.confirm(message);
      if(!confirmed || projectRef.current!==project)return;
    }
    atomicEdit(p => {
      if (selectionDomain !== "clips") deleteSelectedEffects(p,selectedEffects);
      deleteClips(p,ids,ripple);
    });
    setSelected(""); setSelectedZoom(""); setSelectedEffectId(""); pause();
  }
  const [editingSubtitle, setEditingSubtitle] = useState<string | null>(null);
  const [allSubtitleStyles, setAllSubtitleStyles] = useState(false);
  useEffect(() => setAllSubtitleStyles(false), [selectedEffectId, project?.id, project?.timelineLibrary?.activeId]);
  const subtitleBaseline = useRef<Project | null>(null);
  const [textFocus, setTextFocus] = useState<{ id: string; tab: "subtitles" | "bookmarks"; revealOnly?: boolean } | null>(null);
  function addSubtitle() { insertAt(timeRef.current); }
  function insertAt(at: number) {
    if (!projectRef.current) return;
    let id = projectRef.current.subtitles?.find(item => Math.abs(item.start - at) < 1e-6)?.id ?? "";
    if (!id) atomicEdit(next => { id = insertSubtitleAt(next, at).id; });
    if (!id) return;
    pause();
    seek(at);
    setCollapsedTracks(value => ({ ...value, subtitles: false }));
    openText("subtitles");
    selectText("subtitles", [id]);
    setTextFocus({ id, tab: "subtitles" });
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
      const original=projectRef.current,generation=editorGeneration.current;
      if(!original)return;
      const path = await open({ multiple: false, filters: [{ name: t("SRT 字幕"), extensions: ["srt"] }] });
      if (!path || !projectRef.current) return;
      const items = parseSrt(await invoke<string>("read_srt_file", { path }));
      if(generation!==editorGeneration.current || original.id!==projectRef.current?.id ||
         original.timelineLibrary?.activeId!==projectRef.current?.timelineLibrary?.activeId)throw Error(t("时间轴已改变，请重试"));
      if (!items.length) { report(t("没有在文件中找到字幕")); return; }
      atomicEdit(next => { next.subtitles = [...((next.subtitles as Subtitle[] | undefined) || []), ...items]; });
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

  function addRedactionStyle(style: string) {
    const p = projectRef.current;
    if (!p) return;
    const length = videoDuration(p);
    if (length <= 0) return;
    const at = Math.min(timeRef.current, Math.max(0, length - 0.2));
    const base = makeRedaction(at, length);
    const created =
      style === "magnifier"
        ? { ...base, style, shape: "circle" as const, target: "fixed" as const, x: 0.39, y: 0.32, width: 0.22, height: 0.36, intensity: 0.45 }
        : { ...base, style };
    edit((next) => {
      next.redactions = [...(next.redactions || []), {...created,...followReference(next,at)}];
    });
    setCollapsedTracks((value) => ({ ...value, redactions: false }));
    setSelectionDomain("effects");
    setSelectedClips([]);
    setPrimarySelected("");
    chooseEffect("redactions",created.id);
    setSelectedEffectId(created.id);
    setPanel("redaction");
  }
  function trimSelectedClipAtPlayhead(edge: "start" | "end") {
    const p = projectRef.current;
    if (!p || !currentSegment) return;
    const range = clipRanges(p.segments).find((r) => r.segment.id === currentSegment.id);
    if (!range) return;
    const localOffset = timeRef.current - range.start;
    const clipDuration = currentSegment.sourceDuration / currentSegment.playbackRate;
    if (localOffset <= 0.02 || localOffset >= clipDuration - 0.02) return;
    const sourceAt = currentSegment.sourceStart + localOffset * currentSegment.playbackRate;
    if (edge === "start") {
      trim(sourceAt, currentSegment.sourceStart + currentSegment.sourceDuration, "start");
    } else {
      trim(currentSegment.sourceStart, sourceAt, "end");
    }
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
      else if (kind === "redactions") item = Object.assign(makeRedaction(at,length),followReference(p,at));
      else if (kind === "cameraMotions") item = makeCameraMotion(at, length, { ...modelDefaults.camera, ...p.camera });
      else if (kind === "subtitles") { addSubtitle(); return; }
      else if (kind === "overlays") { item = Object.assign(makeCallout(at,length,"arrow"),followReference(p,at)); }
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
    chooseEffect(kind,created.id);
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
    chooseEffect("zooms",z.id);
    pause();
    setTimeout(() => seek(z.start + Math.min(z.transition, z.duration)), 0);
  }
  function addMarker(at = timeRef.current, popup?: { x: number; y: number }, focusName = true) {
    const p = projectRef.current;
    if (!p) return;
    // The ruler extends beyond existing content. A bookmark there establishes
    // a new endpoint, including on an otherwise empty timeline.
    at = Math.max(0, popup ? at : Math.min(at, totalDuration(p)));
    const id = uid();
    atomicEdit(next => {
      next.markers.push(timelineMarker(next, at, { id, color: lastMarkerColor }));
    });
    openText("bookmarks");
    selectText("bookmarks", [id]);
    setTextQueries(q => ({ ...q, bookmarks: "" }));
    if (popup) {
      pause(); seek(at);
      setTextMenu({ ...popup, id, time: at, ruler: true });
    } else setTextFocus({ id, tab: "bookmarks", revealOnly: !focusName });
  }
  function selectRulerMarker(id: string, at: number, keys: Modifiers, focus = false, popup?: TextMenu) {
    const multi = keys.ctrlKey || keys.metaKey || keys.shiftKey;
    const ids = popup && markerSelection.includes(id) ? markerSelection :
      selectRows(markerRows.map(row => row.markerId), markerSelection, textAnchor.current.bookmarks, id, keys);
    openText("bookmarks");
    selectText("bookmarks", ids, keys.shiftKey ? textAnchor.current.bookmarks : id);
    setTextQueries(q => ({ ...q, bookmarks: "" }));
    if (popup) { pause(); setTextMenu(popup); }
    else if (!multi) {
      pause(); seek(at);
      setTextFocus({ id, tab: "bookmarks", revealOnly: !focus });
    }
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
    if (marker) placeMarker(marker, outputTime);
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
    if (selectedTransition || selectedGap || panel === "keys") return;
    if (panel === "text") {
      if (textTab !== "subtitles") return;
      ids = [];
      effects = effects.filter(item => item.kind === "subtitles");
      if (!effects.length) return;
    }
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
      setSelected("");setPanel("selection");
      setSelectedClips(result.clips); setPrimarySelected(result.clips[0] || "");
      setSelectedEffects(result.selection); effectAnchor.current = result.selection[0] || null;
      setSelectionDomain(result.clips.length ? result.selection.length ? "mixed" : "clips" : "effects");
      const first = result.selection[0];
      if (first?.kind === "zooms") setSelectedZoom(first.id);
      else if (first) setSelectedEffectId(first.id);
      if (!result.clips.length && first) setPanel(({zooms:"motion",screenMotions:"screen3d",cameraMotions:"cameraMotion",stickers:"sticker",redactions:"redaction",music:"music",subtitles:"subtitle",overlays:"overlay"} as const)[first.kind]);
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
        const paths = [...new Set(copied.items.filter(item => item.kind === "stickers").map(item => item.effect.sourcePath as string).filter(Boolean))];
        await Promise.all(paths.map(path => invoke("import_asset", {path})));
      }
      if (projectRef.current !== baseline || dragCommit.current) throw Error(t("粘贴期间时间轴已改变，请重新粘贴。"));
      atomicEdit(next => Object.assign(next, result.project));
      setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected("");
      setSelectedEffects(result.selection); effectAnchor.current = result.selection[0] || null;
      const first = result.selection[0];
      if (first?.kind === "zooms") setSelectedZoom(first.id);
      else if (first) setSelectedEffectId(first.id);
      if (first) setPanel(({zooms:"motion",screenMotions:"screen3d",cameraMotions:"cameraMotion",stickers:"sticker",redactions:"redaction",music:"music",subtitles:"subtitle",overlays:"overlay"} as const)[first.kind]);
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
      if (e.isComposing) return;
      // Component-library popups own their keyboard interaction, including Escape.
      if (e.defaultPrevented || (e.target as HTMLElement).closest?.('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="menubar"]')) return;
      const mark = e.key.toLowerCase() === "m" && !e.ctrlKey && !e.metaKey && !e.altKey;
      if (!mark && (e.target as HTMLElement).closest?.(".material-sidebar")) return;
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
        } else if (modal) {
          setModal(null);
        } else if (viewportTool) {
          setViewportTool(null);
        }
        return;
      }
      if (resourcesOpen || modal || standalone || projectChooser || clipMenu || hubOpen) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "u") { e.preventDefault(); toggleMonitor(); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") { e.preventDefault(); setShowStats(value => !value); return; }
      const target = e.target as HTMLElement;
      if (target.closest("input,textarea,select,[contenteditable=true]") || target.isContentEditable) return;
      const keyName = e.key.toLowerCase();
      // Scrubbing can leave keyboard focus on the playhead (a slider).
      // Keep that focus so consecutive taps mark the moving timeline.
      if (mark) {
        e.preventDefault();
        if (!e.repeat) addMarker(timeRef.current, undefined, false);
        return;
      }
      if (target.closest("[role=slider]:not(.playhead)")) return;
      if ((e.ctrlKey || e.metaKey) && keyName === "a" && project) {
        if (panel === "keys") return;
        if (panel === "text" && textTab === "subtitles") {
          e.preventDefault();
          selectText("subtitles", (project.subtitles ?? []).map(item => item.id));
          return;
        }
        if (panel === "text" && textTab === "bookmarks") {
          e.preventDefault();
          selectText("bookmarks", [...new Set(recordingMarkerRows(project).map(row => row.markerId))]);
          return;
        }
        e.preventDefault();
        if (selectionDomain !== "clips") setSelectedEffects(effectSelectionOrder(project));
        if (selectionDomain !== "effects" && !isTrackLocked(project, "video")) {
          setSelectedClips(project.segments.map(segment => segment.id));
          setPrimarySelected(selected || project.segments[0]?.id || "");
        }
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
      if ((e.ctrlKey || e.metaKey) && !e.altKey && keyName === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && keyName === "y") {
        e.preventDefault();
        redo();
      }
      if (keyName === "s" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) split();
      if (keyName === "f" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        insertFreezeFrameAtPlayhead(2.0);
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        void removeSegment(e.shiftKey);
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
      if (keyName === "t" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) { e.preventDefault(); addSubtitle(); }
      if (keyName === "i" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && duration > 0) {
        e.preventDefault();
        setWorkIn();
      }
      if (keyName === "o" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && duration > 0) {
        e.preventDefault();
        setWorkOut();
      }
      if (keyName === "x" && e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat) {
        e.preventDefault();
        clearWorkRange();
      }
      if (e.key === "[" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        trimSelectedClipAtPlayhead("start");
      }
      if (e.key === "]" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        trimSelectedClipAtPlayhead("end");
      }
      if (e.key === "Home" && !e.ctrlKey && !e.metaKey && !e.altKey && duration > 0) {
        e.preventDefault();
        pause();
        seek(0);
      }
      if (e.key === "End" && !e.ctrlKey && !e.metaKey && !e.altKey && duration > 0) {
        e.preventDefault();
        pause();
        seek(duration);
      }
      if (e.key === "ArrowLeft" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        pause();
        seek(timeRef.current - (e.shiftKey ? 1 : 1 / (project?.fps || 30)));
      }
      if (e.key === "ArrowRight" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        pause();
        seek(timeRef.current + (e.shiftKey ? 1 : 1 / (project?.fps || 30)));
      }
    }
    window.addEventListener("keydown", key);
    window.addEventListener("keydown", transport, true);
    return () => {
      window.removeEventListener("keydown", transport, true);
      window.removeEventListener("keydown", key);
    };
  }, [project, duration, time, playing, history, future, selected, selectedClips, selectedEffects, selectionDomain, gapId, selectedTransition, rippleInsert, clipMenu, panel, zoom, modal, standalone, projectChooser, materialConfirmation, autoZoomConfirmation, pps, snap, hubOpen, resourcesOpen, textTab, markerSelection, markerActive, lastMarkerColor, viewportTool]);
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
  const [libraryTab,setLibraryTab]=useState<"media"|"effects">("media");
  const [trial,setTrial]=useState<Project|null>(null);
  useEffect(()=>{if(libraryReveal)setLibraryTab("media")},[libraryReveal]);
  useEffect(()=>setTrial(null),[project,libraryTab]);
  const trialOutput=useMemo(()=>trial ? withoutDisabledTracks(trial) : null,[trial]);
  function showGraphic(id:string,at:number){
    pause();setTrial(null);setCollapsedTracks(v=>({...v,overlays:false}));
    chooseEffect("overlays",id);seek(at);
  }
  function addGraphic(preset?:GraphicPreset,at=timeRef.current,point?:{x:number;y:number}){
    const p=projectRef.current;if(!p)return;
    const item=createGraphic(p,at,preset,point);
    atomicEdit(next=>{(next.overlays??=[]).push(item)});
    showGraphic(item.id,item.start);
  }
  function dropGraphic(preset:GraphicPreset,x:number,y:number){
    const target=document.elementFromPoint(x,y);
    const rect=target?.closest(".video-canvas")?.getBoundingClientRect();
    if(rect && rect.width && rect.height)return addGraphic(preset,timeRef.current,{x:(x-rect.left)/rect.width,y:(y-rect.top)/rect.height});
    const el=timelineRef.current;
    if(el && target && el.contains(target))addGraphic(preset,Math.max(0,x-el.getBoundingClientRect().left+el.scrollLeft)/pps);
  }
  const outputProject = useMemo(() => withoutDisabledTracks(project), [project]);
  const evaluate = useMemo(
    () => (outputProject ? createSceneEvaluator(outputProject) : null),
    [outputProject],
  );
  const sceneTime = Math.min(previewTime, Math.max(0, duration - 0.00001));
  const scene = evaluate?.(sceneTime) || null;

  // Both windows keep one live root overlay across transport changes.
  // Nested timelines still composite inside their parent video transform.
  const behind=useBehindGraphics(outputProject,gpuEnabled,ratio,previewTime,playing,report);
  const behindTrack=behind.path;
  const monitorProject=useMemo(()=>{
    const visible=trialOutput ?? outputProject;
    return visible ? {...visible,exportSubtitleTrack:behindTrack??undefined} : null;
  },[trialOutput,outputProject,behindTrack]);
  useMonitorOverlays(monitorOpen,monitorGeneration,monitorProject,previewTime,playing);
  useEffect(() => {
    if (monitorOpen) void emitTo("monitor", "monitor-project", projectRef.current ? { ratio, duration } : null);
  }, [monitorOpen, monitorGeneration, ratio, duration]);
  const packRevision = useStylePackRevision();
  const { tracks:nestedSubtitles, required:nestedRequired, ready:nestedReady,
    failed:nestedFailed, retry:retryNested } = useNestedOverlayTracks(
      gpuEnabled ? outputProject : null, projectPath, packRevision, report);
  const gpuProject = useMemo(() => {
    if (!outputProject) return null;
    if (!behindTrack && !outputProject.timelineLibrary && !outputProject.exportSubtitleTrack) return outputProject;
    const next = { ...outputProject };
    if(behindTrack)next.exportSubtitleTrack=behindTrack;
    else delete next.exportSubtitleTrack;
    if (next.timelineLibrary) {
      // The editor's return stack and view positions are not render inputs.
      // Keeping them out of the native child document avoids invalidating
      // every nested compositor when only the saved scroll position changes.
      next.timelineLibrary = { objects: next.timelineLibrary.objects.map(object => {
        const path = nestedSubtitles?.[object.id];
        return { ...object, content: { ...object.content, exportSubtitleTrack: path } };
      }) };
    }
    return next;
  }, [outputProject, nestedSubtitles, behindTrack]);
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
    isPlaying:()=>playingRef.current,
    time: previewTime,
    playing,
    currentTime: () => hoverPreview.hoverTime ?? timeRef.current,
    gain: muted ? 0 : volume,
  });
  const [waitForLayers,setWaitForLayers]=useState(false);
  const layersReady=behind.ready && nestedReady && gpuPreview.acceptedTrack===previewTrackKey(gpuProject);
  useEffect(()=>{
    if(!waitForLayers)return;
    if(behind.failed || nestedFailed || gpuPreview.error || !project){setWaitForLayers(false);return}
    if(layersReady){setWaitForLayers(false);setToast("");startPlayback()}
  },[waitForLayers,layersReady,behind.failed,nestedFailed,gpuPreview.error,project]);
  const cachedTimelineRanges = useMemo(() => showTimelineCache ? timelineCacheRanges(project, gpuPreview.cachedSources) : [], [showTimelineCache, project, gpuPreview.cachedSources]);
  const canvasWidth = Math.min(previewSize.width, previewSize.height * ratio),
    canvasHeight = canvasWidth / ratio;
  const canvasBackground = project?.canvas.background.startsWith("image:")
    ? `url("${convertFileSrc(project.canvas.background.slice(6))}") center / cover`
    : backgroundPreview(project?.canvas.background);
  function currentTimelineView(): TimelineView {
    return {
      time: timeRef.current, scale: timelineScale, clip: selected, range: clampedWorkRange,
      overlay: selectedEffects.find(e => e.kind === "stickers")?.id,
      left: timelineRef.current?.scrollLeft ?? 0, top: timelineRef.current?.scrollTop ?? 0,
    };
  }
  function restoreTimelineView(next: Project, view?: TimelineView) {
    const length = totalDuration(next);
    const range = view?.range;
    restoreScroll.current = view ?? {left:0,top:0};
    setTimelineScale(Math.min(8, Math.max(.125, view?.scale ?? timelineScale)));
    setWorkRange(range && range.start < length ? {...range,end:Math.min(range.end,length)} : null);
    setSelected(view ? next.segments.find(s => s.id === view.clip)?.id ?? "" : next.segments[0]?.id ?? "");
    effectAnchor.current = null;
    if (view?.overlay && next.stickers?.some(s => s.id === view.overlay) && !isTrackLocked(next,"stickers")) {
      const target = {kind:"stickers" as const,id:view.overlay};
      setSelected(""); setSelectionDomain("effects"); setSelectedEffects([target]);
      setSelectedEffectId(target.id); effectAnchor.current = target;
    }
    seek(view?.time ?? 0);
  }
  async function saveTimelineObject(name?: string): Promise<boolean> {
    if ((!native && name !== undefined) || !projectRef.current || exportRun.current || libraryBusy) return false;
    const original = projectRef.current, activeId = original.timelineLibrary?.activeId;
    if (name === undefined && !activeId) return true;
    if (name === undefined && sameTimelineContent(timelineObjects(original).find(item => item.id === activeId)?.content, timelineContent(original))) {
      // Navigating records the outgoing view in openTimelineObject. An explicit
      // save must also remember the view when no authored content changed.
      if (switchingTimeline.current) {
        try { if(native)await persistence.saveNow(); return true; } catch { return false; }
      }
      pause();
      const view = currentTimelineView(), generation = editorGeneration.current;
      try {
        await persistence.idle();
        const current = projectRef.current;
        if (!current || generation !== editorGeneration.current || current.timelineLibrary?.activeId !== activeId) return false;
        const snapshot = rememberTimelineView(current,view);
        const saved = native ? await saveForEdit(snapshot) : snapshot;
        if (generation !== editorGeneration.current || current !== projectRef.current) return false;
        projectRef.current = saved; setProject(saved);
        if (typeof saved.workspaceProjectPath === "string") setProjectPath(saved.workspaceProjectPath);
        setDirty(!native); dirtyRef.current = !native;
        return true;
      } catch (error) { report(error); return false; }
    }
    const generation = editorGeneration.current;
    try {
      if (name !== undefined) name = timelineObjectName(original, name);
      if (totalDuration(original) <= 0) throw Error(t("时间轨道没有可保存的内容"));
      if(activeId && !sameTimelineContent(timelineObjects(original).find(o=>o.id===activeId)?.content,timelineContent(original))){
        const impact=timelineUpdateImpact(original,activeId);
        if(impact.timelines){
          pause();
          const shortened=totalDuration(original)<(original.sources?.find(s=>s.id===activeId)?.duration??0);
          const text=t("更新将影响 {timelines} 条时间轴中的 {direct} 处直接引用和 {indirect} 处间接引用。若只想修改其中一处，可先在该实例的右键菜单选择“转为独立副本”。",impact)
            +(shortened ? " "+t("片段缩短后，越界采样会移回有效范围。若整段按原速不足一帧，将降低该引用的速度以保留一帧。") : "");
          if(!await new Promise<boolean>(resolve=>setMaterialConfirmation({text,media:true,resolve})))return false;
          if(generation!==editorGeneration.current || !projectRef.current || !sameTimelineContent(timelineContent(projectRef.current),timelineContent(original)))
            throw Error(t("时间轴已改变，请重试"));
        }
      }
      setUpdatingTimeline(name === undefined); setTimelineError(""); pause(); setModal("timeline-save");
      setLibraryBusy(true);
      await appendQueue.current; await dragCommit.current; await persistence.idle();
      if (generation !== editorGeneration.current) throw Error(t("工程已切换，此次编辑已取消"));
      let next = normalizeTimelineProject(native ? await saveForEdit(projectRef.current!) : projectRef.current!);
      const baseline = cloneProject(next);
      next = commitActiveTimeline(next);
      if (name !== undefined) {
        next = nestCurrentTimeline(next, name);
      }
      next = syncTimelineSources(next);
      if (activeId) next = rememberTimelineView(next, {
        ...currentTimelineView(),
        ...(name !== undefined ? {clip:next.segments[0]?.id ?? "",overlay:undefined} : {}),
      });
      if (generation !== editorGeneration.current) throw Error(t("工程已切换，此次编辑已取消"));
      if (native) next = await saveForEdit(next);
      if (generation !== editorGeneration.current) return false;
      projectRef.current = next; setProject(next);
      if (name !== undefined) {
        setSelected(next.segments[0]?.id || ""); setSelectedEffects([]); setSelectedZoom(""); setSelectedEffectId("");
        setLibraryReveal({ id: next.segments[0].sourceId!, nonce: Date.now() });
      }
      if (typeof next.workspaceProjectPath === "string") setProjectPath(next.workspaceProjectPath);
      setHistory(items => [...items.slice(-49), baseline]); setFuture([]);
      setDirty(!native); dirtyRef.current = !native;
      setModal(null); if(native)setToast(t(name === undefined ? "时间轨道已保存，所有父级引用已更新" : "已保存到素材库“时间轨道”"));
      return true;
    } catch (error) {
      const message = translateMessage(String(error));
      setTimelineError(message); return false;
    } finally {
      setLibraryBusy(false);
    }
  }
  const switchingTimeline = useRef(false);
  const restoreScroll = useRef<{left:number;top:number}|null>(null);
  useLayoutEffect(() => {
    const position = restoreScroll.current, scroller = timelineRef.current;
    if (!position || !scroller) return;
    restoreScroll.current = null;
    scroller.scrollLeft = position.left;
    scroller.scrollTop = position.top;
    synchronizeTrackScroll(scroller);
    setTimelineScrollLeft(scroller.scrollLeft);
  }, [project]);

  async function editTimelineObject(id: string | null, returning = false) {
    const active = projectRef.current?.timelineLibrary?.activeId ?? null;
    if (switchingTimeline.current || exportRun.current || libraryBusy || !projectRef.current || active === id) return;
    switchingTimeline.current = true;
    try {
      pause();
      const generation = editorGeneration.current;
      const leaving = currentTimelineView();
      if (active && !await saveTimelineObject()) return;
      await appendQueue.current; await dragCommit.current; await persistence.idle();
      const current = projectRef.current;
      if (!current || generation !== editorGeneration.current || (current.timelineLibrary?.activeId ?? null) !== active) return;
      const next = openTimelineObject(current, id, leaving, returning);
      editorGeneration.current++;
      projectRef.current = next; setProject(next); setDirty(true); dirtyRef.current = true;
      setHistory([]); setFuture([]);
      setPanel("selection");
      restoreTimelineView(next, timelineView(next));
    } finally {
      switchingTimeline.current = false;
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
  function beginDragTransaction() {
    hoverPreview.cancel();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    dragCommit.current = pending;
    return () => { if (dragCommit.current === pending) dragCommit.current = null; release(); };
  }
  const { beginEffectDrag, beginTrim } = useTimelineGestures({
    native,
    pps,
    snap,
    projectRef,
    timeRef,
    dirtyRef,
    timelineRef,
    effectDragClick,
    toMain:(id,copy,at)=>void mediaAction({kind:"overlay",id},copy?"copy":"move",at),
    playbackClock,
    selectionDomain,
    selectedClipIds,
    selectedEffects,
    beginDragTransaction,
    pause,
    seek,
    report,
    setProject,
    setHistory,
    setFuture,
    setDirty,
    setSelected,
    setPrimarySelected,
    setSelectedClips,
    setSelectedEffects: next=>{setGapId("");setSelectedTransition("");setMarkerSelection([]);setMarkerActive(false);setPanel("selection");setSelectedEffects(next)},
    setSelectionDomain,
    setPreviewMode,
    setSnapGuide,
    setEffectGesture,
    setTrimFeedback,
    setToast,
  });
  const effectPanels: Record<EffectKind, Panel> = { zooms:"motion", screenMotions:"screen3d", cameraMotions:"cameraMotion", stickers:"sticker", redactions:"redaction", music:"music", subtitles:"subtitle", overlays:"overlay" };
  const firstKind = selectedEffects[0]?.kind;
  const focusPanel: Panel = selectedTransition ? "transition" : selectedGap ? "gap"
    : selectionDomain === "mixed" || selectedClipIds.length>1 ? "batch"
    : selectionDomain === "effects" && firstKind
      ? selectedEffects.length > 1 && (firstKind !== "subtitles" || selectedEffects.some(e=>e.kind!==firstKind)) ? "batch" : effectPanels[firstKind]
      : selectedClipIds.length ? "transform" : "selection";
  const activePanel = (["canvas","intro","cursor","camera","sound","text","keys"] as Panel[]).includes(panel) ? panel : focusPanel;
  function chooseEffect(kind: EffectKind,id: string) {
    if (isTrackLocked(project, kind)) {
      setToast(t("该轨道已锁定，点击左侧锁图标解锁后可编辑"));
      return;
    }
    setSelected(""); if (!id) return;
    const item = {kind,id};
    setSelectionDomain("effects"); setSelectedEffects([item]); effectAnchor.current=item;
    if(kind==="zooms") setSelectedZoom(id); else setSelectedEffectId(id);
    setPanel("selection");
  }
  function toggleTrackLock(kind: "video" | EffectKind) {
    if (!project) return;
    const willLock = !isTrackLocked(project, kind);
    edit((p) => {
      const current = lockedTracks(p);
      const targets: string[] = kind === "zooms" ? [...LENS_TRACK_KINDS] : [kind];
      p.lockedTracks = willLock
        ? [...new Set([...current, ...targets])]
        : current.filter((item) => !targets.includes(item));
    });
    // Immediately drop any active selection belonging to the newly locked track so Delete/transform cannot touch it.
    if (willLock) {
      if (kind === "video") {
        setGapId("");
        setSelectedClips([]);
        setPrimarySelected("");
        setSelectedTransition("");
        if (selectionDomain === "clips") setPanel("selection");
        else if (selectionDomain === "mixed") setSelectionDomain("effects");
      } else {
        const targets: string[] = kind === "zooms" ? [...LENS_TRACK_KINDS] : [kind];
        const remaining = selectedEffects.filter((e) => !targets.includes(e.kind));
        setSelectedEffects(remaining);
        if (targets.includes("zooms")) setSelectedZoom("");
        if (!remaining.some((e) => e.id === selectedEffectId)) {
          setSelectedEffectId(remaining.find((e) => e.kind !== "zooms")?.id || "");
        }
        if (!remaining.length) setSelectionDomain("clips");
      }
    }
  }
  function selectAllOnTrack(kind: "video" | EffectKind) {
    if (!project) return;
    if (isTrackLocked(project, kind)) {
      setToast(t("该轨道已锁定，点击左侧锁图标解锁后可编辑"));
      return;
    }
    pause();
    if (kind === "video") {
      const ids = project.segments.map((s) => s.id);
      if (!ids.length) return;
      setMarkerSelection([]); setMarkerActive(false); setGapId(""); setSelectedTransition("");
      setSelectionDomain("clips"); setSelectedEffects([]); setSelectedClips(ids);
      setPrimarySelected(ids[0]); selectionAnchor.current = ids[0];
      setPanel("transform");
      return;
    }
    const track = effectTracks.find((row) => row.kind === kind);
    if (!track || !track.items.length) return;
    const items = track.items.map((entry) => ({ kind: entry.itemKind ?? track.kind, id: entry.item.id }));
    setSelected(""); setMarkerSelection([]); setMarkerActive(false); setGapId(""); setSelectedTransition("");
    setSelectionDomain("effects"); setSelectedEffects(items); effectAnchor.current = items[0];
    setSelectedZoom(items.find((i) => i.kind === "zooms")?.id || "");
    setSelectedEffectId(items.find((i) => i.kind !== "zooms")?.id || "");
    setPanel("selection");
  }
  const title =
    EDITOR_TOOLS.find((item) => item.id === activePanel)?.name ||
    (
      {
        music:t("背景音乐"), cameraMotion:t("摄像头运镜"), keys:t("按键"), batch:t("多选属性"), gap:t("空隙"),
        intro: t("开场"),
        transform: t("变换"),
        motion: t("镜头聚焦"),
        screen3d: t("3D 运镜"),
        sticker: t("贴图"),
        redaction: t("遮罩与强调"),
        subtitle: t("字幕"),
        overlay: t("标题与标注"),
        transition: t("转场"),
      } as Record<string, string>
    )[activePanel] ||
    t("当前选中");
  const hasTimelineSelection = Boolean(selectedGap ||
    selectedTransition ||
      (selectionDomain === "effects" && selectedEffects.length > 0) ||
      (selectionDomain !== "effects" && selected),
  );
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
    if (!keep) chooseEffect(kind,item.id);
    pause();setPanel("selection");
    setClipMenu({ x: event.clientX, y: event.clientY, ids: keep && selectionDomain === "mixed" ? selectedClipIds : [],
      effects: keep ? selectedEffects : [target], targetEffect: target });
  });
  const stableBeginEffectDrag = useStableCallback(beginEffectDrag);
  const stableRulerSeek = useStableCallback(rulerSeek);
  const currentTime = useCallback(() => timeRef.current, []);
  const restingTracks = useRef<ReturnType<typeof buildTimelineTracks>>([]);
  const draggingEffects = !!effectGesture;
  const effectTracks = useMemo(() => {
    const disabled = disabledTracks(project);
    const tracks = buildTimelineTracks(project, collapsedTracks, trackOrder, {
      hideEmpty: true,
      mergeLensTrack: true,
      disabled,
    });
    return draggingEffects ? stabilizeTrackLanes(tracks, restingTracks.current) : tracks;
  }, [project, collapsedTracks, trackOrder, draggingEffects]);
  useLayoutEffect(() => {
    if (!draggingEffects) restingTracks.current = effectTracks;
  }, [draggingEffects, effectTracks]);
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
    const result = selectTimelineEffects(visibleEffectOrder(effectTracks), selectedEffects, effectAnchor.current, {kind,id:item.id}, !!(event?.ctrlKey || event?.metaKey), !!event?.shiftKey);
    if ((event?.ctrlKey || event?.metaKey) && selectedClipIds.length) setSelectionDomain(result.effects.length?"mixed":"clips");
    else { setSelectionDomain("effects"); setSelectedClips([]); setPrimarySelected(""); }
    setSelectedEffects(result.effects); effectAnchor.current = result.anchor;
    const primary = result.effects.find(e=>e.kind===kind && e.id===item.id) ?? result.effects.at(-1);
    setGapId(""); setMarkerSelection([]); setMarkerActive(false);
    setSelectedZoom(primary?.kind==="zooms" ? primary.id : "");
    setSelectedEffectId(primary && primary.kind!=="zooms" ? primary.id : "");
    setPanel("selection");
    pause();

  }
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
  const { updateState, runUpdateCheck, setAutomaticUpdate } = useUpdateChecker({ native, standalone, onNotify: setToast });
  const uiScale = useUiScale();
  const openSettings = (tab: SettingsTab = "general") => { setSettingsTab(tab); setModal("settings"); };
  const openUrl = (url: string) => {
    if (native) void invoke("plugin:opener|open_url", { url }).catch(report);
    else window.open(url, "_blank", "noopener,noreferrer");
  };
  const changeLanguage = (value: LanguagePreference) => { setLanguagePreference(value); setLanguagePref(value); };
  const toggleRegion = (region: OptionalRegion) => updateLayout({ ...editorLayout, visible: { ...editorLayout.visible, [region]: !editorLayout.visible[region] } });
  const startGuide = () => { setModal(null); setPresetOpen(false); setGuide("replay"); };
  const presetItems = PRESET_DEFINITIONS.map((item) => ({ id: item.id, name: t(item.name) }));
  const selectedClipIndex = project?.segments.findIndex((s) => s.id === selected) ?? -1;
  const warnings=useMemo(()=>linkWarnings(project),[project]);
  const warning=warnings[0];
  const statusStart: StatusItem[] = [
    ...(warning?[{id:"link-warning",tone:"warning" as const,content:<button className="status-link"
      title={t("点击依次定位。可右键重新关联、解除关联或切换素材跟随。请检查隐私遮挡。")}
      onClick={()=>{
        const current=warnings.findIndex(w=>selectedEffects.some(e=>e.kind===w.kind && e.id===w.id));
        const next=warnings[(current+1)%warnings.length];
        const item=project?.[next.kind]?.find(x=>x.id===next.id);
        if(item){selectTimelineEffect(next.kind,item as TrackEffect);seek(next.start);}
      }}>{warning.kind==="redactions"?t("请检查遮罩覆盖（{count}）",{count:warnings.length}):
        warning.missing?t("关联目标缺失（{count}）",{count:warnings.length}):t("关联超出片段（{count}）",{count:warnings.length})}</button>}]:[]),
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
  return (
    <div
      className={`app ${standalone ? "standalone" : ""} ${standalone === "memo" ? "memo-window" : ""} ${standalone === "recorder" ? "recorder-window" : ""}`}
      style={{ "--memo-opacity": memoOpacity, "--timeline-height": timelineHeight ? `${timelineHeight}px` : undefined } as React.CSSProperties}
    >
      {startupPending && <StartupScreen message="正在加载编辑器…" />}
      {gpuMissing !== null && <GpuRequiredDialog adapter={gpuMissing} />}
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
        menuBar={
          <TopBar
            native={native}
            project={project}
            workspaceName={workspace.state.current?.name}
            dirty={dirty}
            recording={recording}
            canUndo={history.length > 0}
            canRedo={future.length > 0}
            presetOpen={presetOpen}
            presetItems={presetItems}
            pendingRecordingsCount={pendingRecordings.length}
            appendBusy={appendBusy}
            canCopySelection={selectedEffects.length > 0 || selectedClipIds.length > 0}
            canPasteSelection={!!timelineClipboard.current}
            canPasteEffectAttributes={!!effectClipboard.current && selectedEffects.length > 0}
            theme={theme}
            onOpenHub={() => setHubOpen(true)}
            onUndo={undo}
            onRedo={redo}
            onPresetOpenChange={setPresetOpen}
            onApplyPreset={applyPreset}
            onRenameProject={(name) => edit((p) => { p.name = name; })}
            onAppendPendingRecording={async () => {
              const pending = pendingRecordings[0];
              try {
                await appendRecording(pending);
                setPendingRecordings(items => items.filter(item => item !== pending));
              } catch (error) {
                report(error);
              }
            }}
            onOpenExport={() => openExport()}
            onSaveProject={() => void saveProject()}
            onOpenProject={() => void openProject()}
            onCopySelection={() => copyTimelineSelection()}
            onPasteSelection={() => void pasteTimelineSelection()}
            onPasteEffectAttributes={() => void pasteTimelineEffects(true)}
            onOpenMemo={() => { if (native) void invoke("open_memo_window").catch(report); else setModal("memo"); }}
            onRecordingMarker={() => void recordingMarker()}
            onOpenSettings={() => openSettings("editor")}
            onToggleTheme={() => setTheme(theme === "light" ? "dark" : "light")}
          />
        }
        library={
          <>
          <div className="library-tabs" role="tablist" aria-label={t("素材与特效")}>
            {(["media","effects"] as const).map(id=><button key={id} id={"tab-"+id} role="tab" aria-controls={"library-"+id} aria-selected={libraryTab===id} tabIndex={libraryTab===id?0:-1}
              onClick={()=>setLibraryTab(id)} onKeyDown={e=>{
                if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
                e.preventDefault();e.stopPropagation();
                const next=e.key==="Home"?"media":e.key==="End"?"effects":id==="media"?"effects":"media";
                setLibraryTab(next);document.getElementById("tab-"+next)?.focus();
              }}>{t(id==="media"?"素材":"特效")}</button>)}
          </div>
          <div id="library-media" role="tabpanel" aria-labelledby="tab-media" style={{visibility:libraryTab==="media"?"visible":"hidden"}} inert={libraryTab!=="media"}>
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
          onMoveItems={async (ids, folderId) => edit(p => { Object.assign(p, moveToFolder(p, ids, folderId)); })} {...librarySize} onDeleteItems={deleteMaterials} onError={report} items={libraryItems} onPointerDragStart={libraryDrop.startPointerDrag} />
          </div>
          <div id="library-effects" role="tabpanel" aria-labelledby="tab-effects" hidden={libraryTab!=="effects"}>
            {libraryTab==="effects" && <EffectsLibrary project={project} {...librarySize} getTime={currentTime} edit={atomicEdit} onSelect={showGraphic} onPreview={setTrial} onDropAt={dropGraphic} onToast={setToast}
              selectedId={selectionDomain==="effects" && selectedEffects.length===1 && firstKind==="overlays"?selectedEffects[0].id:undefined}/>}
          </div>
          </>
        }
        viewer={
          <PreviewStage
            playbackClock={playbackClock}
            native={native}
            standalone={standalone}
            project={project}
            outputProject={monitorProject}
            showLive={showLive}
            pageVisible={pageVisible}
            showCanvasFrame={showCanvasFrame}
            previewQuality={previewQuality}
            monitorOpen={monitorOpen}
            hoverPreviewEnabled={hoverPreviewEnabled}
            playing={playing}
            recording={recording}
            gpuEnabled={gpuEnabled}
            gpuPreviewActive={gpuPreview.active}
            gpuPreviewError={gpuPreview.error}
            gpuPreviewStats={gpuPreview.stats}
            showStats={showStats}
            previewStageRef={previewStageRef}
            previewDropActive={libraryDrop.previewActive}
            previewDropHandlers={libraryDrop.previewHandlers}
            captureConfig={capture.config}
            captureSources={capture.sources}
            viewportTool={viewportTool}
            ratio={ratio}
            canvasWidth={canvasWidth}
            canvasHeight={canvasHeight}
            canvasBackground={canvasBackground}
            time={time}
            previewTime={previewTime}
            selectionDomain={selectionDomain}
            selected={selected}
            selectedEffectId={selectedEffectId}
            selectedZoom={selectedZoom}
            panel={activePanel}
            zoom={zoom}
            subtitleInteractive={viewportTool !== "crop"}
            editingSubtitle={editingSubtitle}
            onViewportToolChange={setViewportTool}
            onCloseStats={() => setShowStats(false)}
            onCaptureSourceChange={(id) => {
              void capture
                .update({ ...capture.config, sourceId: id, sourceKind: "display", region: undefined })
                .catch(report);
            }}
            onOpenRecorder={() => { void openRecorder(); }}
            onImportVideo={importVideo}
            onSetGpuCanvas={setGpuCanvas}
            onEdit={edit}
            onEditLive={editLive}
            mediaGroup={selectedEffects.every(e=>e.kind==="stickers")?[...selectedClipIds,...selectedEffects.map(e=>e.id)]:[]}
            snapMedia={snap}
            cancelLive={cancelLive}
            onSelectMedia={(kind, id) => {
              setFormatSourceId(null);
              if (kind === "image") {
                chooseEffect("stickers",id);
              } else {
                setSelectionDomain("clips");
                setSelected(id);
                setPanel("transform");
              }
            }}
            onSelectOverlay={id=>chooseEffect("overlays",id)}
            onSelectChapterBar={() => { setPanel("text"); setTextTab("bookmarks"); }}
            onSelectKeystrokes={() => { setPanel("keys"); }}
            onSelectSubtitle={(id) => {
              selectText("subtitles",[id]);
              if (panel !== "text" || textTab!=="subtitles") setPanel("subtitle");
            }}
            onEditSubtitle={setEditingSubtitle}
            onChangeSubtitle={changeSubtitle}
            onChangeCallout={(id, patch, commit) => {
              editLive((p) => {
                const target = (p.overlays || []).find((o) => o.id === id && o.kind === "callout");
                if (target && target.kind === "callout") Object.assign(target, patch);
              }, commit);
            }}
            onPreviewQualityChange={setPreviewQuality}
            onToggleCanvasFrame={() => setShowCanvasFrame((value) => !value)}
            onToggleMonitor={toggleMonitor}
            onToggleHoverPreview={() => setHoverPreviewEnabled((value) => !value)}
          />
        }
        inspector={
          <ViewportContext.Provider value={{ value: viewportTool, onChange: setViewportTool, disabled: playing }}>
          <EditorInspectorPane
            textTools={{
              tab: textTab, openTab: openText, query: textQueries[textTab],
              setQuery: value => setTextQueries(q => ({ ...q, [textTab]: value })),
              subtitleIds: subtitleSelection, markerIds: markerSelection, select: selectText, anchors: textAnchor.current,
              menu: textMenu, setMenu: setTextMenu, remove: deleteText, convert: convertSelectedText, atomic: atomicEdit,
              showNames: markerNames, setShowNames: setMarkerNames, pause, markerColor: lastMarkerColor,
              setColor: color => { setLastMarkerColor(color); localStorage.setItem("dogsc-marker-color", color); },
              details: (id, at, batch) => {
                if (!batch) selectText("subtitles", [id]);
                setAllSubtitleStyles(false); pause(); seek(at); setPanel("subtitle");
              },
              clock: playbackClock, playing, seekVersion, snap, focus: textFocus, consumeFocus: () => setTextFocus(null),
              insertAt,cancelLive,
            }}
            native={native}
            panel={activePanel}
            title={title}
            project={project}
            zoom={zoom}
            selectedZoomCount={selectedEffects.filter(item => item.kind === "zooms").length}
            zoomScreens={zoomScreens}
            autoZoomBusy={autoZoomBusy}
            selected={selected}
            selectedClipIds={selectedClipIds}
            selectedTransition={selectedTransition}
            selectionDomain={selectionDomain}
            selectedEffectId={selectedEffectId}
            formatSourceId={formatSourceId}
            sceneSourceId={project?.segments.find(s=>s.id===selected)?.sourceId ?? (project ? locate(project,time)?.segment.sourceId : null) ?? null}
            allSubtitleStyles={allSubtitleStyles}
            getTime={currentTime}
            onPanelChange={next => next === "text" ? openText(activePanel === "subtitle" ? "subtitles" : textTab) : setPanel(next)}
            onFocusTimelineMode={() => setPreviewMode("timeline")}
            onEdit={edit}
            onEditLive={editLive}
            onCancelLive={cancelLive}
            onBatchEdit={atomicEdit}
            onPreviewTransition={(id) => {
              const current = projectRef.current;
              const join = current && transitionJoins(current).find(item => item.leftId === id);
              if (!playing && join?.transition) {
                const dur = join.transition.duration;
                if (timeRef.current < join.time - dur / 2 || timeRef.current >= join.time + dur / 2) {
                  seek(join.time - dur / 4);
                }
              }
            }}
            onRequestAutoZoom={requestAutoZoom}
            onEditSelectedZooms={editSelectedZooms}
            onZoomEdit={zoomEdit}
            onPreviewZoomTarget={previewZoomTarget}
            onSelectedZoomIds={selectedZoomIds}
            onDeleteSelectedZooms={() => {
              edit((p) => (p.zooms = p.zooms.filter((z) => !selectedZoomIds().includes(z.id))));
              setSelectedZoom("");
              setSelectedEffects(items => items.filter(item => item.kind !== "zooms"));
            }}
            onError={stableReport}
            onOpenRecorder={stableOpenRecorder}
            onSubtitleScopeChange={setAllSubtitleStyles}
            onAddSubtitle={addSubtitle}
            onImportSrt={() => void importSrt()}
            onExportSrt={() => void exportSrt()}
            onEditSubtitleText={(id) => {
              const item = (projectRef.current?.subtitles as Subtitle[] | undefined)?.find(value => value.id === id);
              if (item) { pause(); seek(item.start + Math.min(0.05, item.duration / 2)); }
              setEditingSubtitle(id);
            }}
            onOpenTextSubtitles={() => openText("subtitles")}
            onOpenKeyDisplay={openKeys}
            effects={selectedEffects} onPick={chooseEffect} onRemove={()=>void removeSegment()} onCopy={()=>copyTimelineSelection()} gapLength={selectedGap ? selectedGap.end-selectedGap.start : 0}
            onSelectOverlay={(id, seekTime) => {
              chooseEffect("overlays",id);
              if (typeof seekTime === "number") { pause(); seek(seekTime); }
            }}
            onAddMarker={() => addMarker()}
            onSeek={(targetTime) => { pause(); seek(targetTime); }}
            onToast={setToast}
            markerColors={MARKER_COLORS}
            onApplyPreset={applyPreset}
            focusPanel={focusPanel}
            hasSelection={hasTimelineSelection}
          />
          </ViewportContext.Provider>
        }
        timeline={
        <section className="timeline" onPointerDownCapture={event => {
          setPreviewMode("timeline"); setFormatSourceId(null);
          if ((event.target as HTMLElement).closest(".timeline-body")) setMarkerActive(false);
        }}>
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
            {parentTimeline && <button className="timeline-back" disabled={exporting || libraryBusy}
              title={parentTimeline.name} onClick={() => void editTimelineObject(parentTimeline.id,true).catch(report)}>
              <ArrowLeft size={15}/>{t("返回上一级")}
            </button>}
            <button className="timeline-main" disabled={exporting || libraryBusy} onClick={() => void editTimelineObject(null).catch(report)}>
              {!parentTimeline && <ArrowLeft size={15}/>}{t("返回主时间轴")}
            </button>
            <span className="timeline-object-name">{savedTimelines.find(object => object.id === project.timelineLibrary?.activeId)?.name}</span>
            <button className="timeline-update" disabled={exporting || libraryBusy} onClick={() => void saveTimelineObject().catch(report)}>
              <Save size={15}/>{t("保存并更新引用")}
            </button>
          </div>}
          <TimelineToolbar onOpenEffects={()=>{setLibraryTab("effects");if(!editorLayout.visible.library)updateLayout({...editorLayout,visible:{...editorLayout.visible,library:true}})}} onAddFreeText={()=>addGraphic()}
            native={native}
            project={project}
            duration={duration}
            exporting={exporting}
            recording={recording}
            libraryBusy={libraryBusy}
            autoZoomBusy={autoZoomBusy}
            transitionSelected={panel!=="text" && panel!=="keys" && !!selectedTransition}
            selectedGap={panel!=="text" && panel!=="keys" && !!selectedGap}
            selectionDomain={panel==="text"||panel==="keys"?"effects":selectionDomain}
            selectedEffectsCount={panel==="keys"?0:panel==="text"?textTab==="bookmarks"?markerSelection.length:subtitleSelection.length:selectedEffects.length}
            selected={selected}
            selectedClipIds={selectedClipIds}
            currentSegment={currentSegment}
            showLive={showLive}
            playing={playing}
            gpuEnabled={gpuEnabled}
            playbackClock={playbackClock}
            rippleInsert={rippleInsert}
            snap={snap}
            timelineScale={timelineScale}
            workRange={clampedWorkRange}
            onOpenSaveTimeline={() => { pause(); setUpdatingTimeline(false); setTimelineName(""); setTimelineError(""); setModal("timeline-save"); }}
            onOpenTextSubtitles={() => openText("subtitles")}
            onOpenKeyDisplay={()=>{
              openKeys();
              if(project && !keystrokeHudOf(project).enabled)atomicEdit(p=>{p.keystrokeHud={...keystrokeHudOf(p),enabled:true}});
            }}
            onAddOverlay={(kind) => {
              const p = projectRef.current;
              if (!p) return;
              pause();
              const at = Math.max(0, timeRef.current);
              const total = totalDuration(p);
              const badgeCount = (p.overlays || []).filter((o) => o.kind === "callout" && o.variant === "badge").length;
              const created =
                kind === "titleCard"
                  ? makeTitleCard(at, total, "center")
                  : kind === "callout-badge"
                    ? makeCallout(at, total, "badge", badgeCount + 1)
                    : makeCallout(at, total, "arrow");
              edit((next) => {
                if(created.kind==="callout" && created.attachToScreen)Object.assign(created,followReference(next,at));
                next.overlays = [...(next.overlays || []), created];
              });
              showGraphic(created.id,created.start+Math.min(.4,created.duration/2));
            }}
            onInsertFreezeFrame={() => insertFreezeFrameAtPlayhead(2.0)}
            onRequestAutoZoom={requestAutoZoom}
            onAddEffect={(kind) => void addTrackItem(kind)}
            onAddRedactionStyle={addRedactionStyle}
            onSplit={split}
            onDelete={() => removeSegment()}
            onAddMarker={() => addMarker()}
            onChangePlaybackRate={(rate) => {
              if (!currentSegment) return;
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
            maxClipSourceDuration={
              project && currentSegment ? resolveSource(project, currentSegment).duration : undefined
            }
            onTrimInLive={(value) => { if (currentSegment) trimLive(value, currentSegment.sourceStart + currentSegment.sourceDuration, "start"); }}
            onTrimOutLive={(value) => { if (currentSegment) trimLive(currentSegment.sourceStart, value, "end"); }}
            onTrimIn={(value) => { if (currentSegment) trim(value, currentSegment.sourceStart + currentSegment.sourceDuration, "start"); }}
            onTrimOut={(value) => { if (currentSegment) trim(currentSegment.sourceStart, value, "end"); }}
            onSetWorkIn={setWorkIn}
            onSetWorkOut={setWorkOut}
            onClearWorkRange={clearWorkRange}
            onToggleLive={() => { pause(); setPreviewMode(showLive ? "timeline" : "live"); }}
            onSeekStart={() => { pause(); seek(clampedWorkRange ? clampedWorkRange.start : 0); }}
            onTogglePlay={() => void togglePlay()}
            onNextClip={() => {
              if (project) {
                pause();
                const loc = locate(project, timeRef.current);
                if (!loc) seek(clipRanges(project.segments).find(r=>r.start>timeRef.current)?.start ?? duration);
                else seek(loc.offset + loc.segment.sourceDuration / loc.segment.playbackRate);
              }
            }}
            onToggleRippleInsert={() => setRippleInsert(v => !v)}
            onToggleSnap={() => setSnap(!snap)}
            onZoomTimeline={zoomTimeline}
            onFitTimeline={fitTimeline}
          />
          <div className="timeline-body is-main-pinned">
            <div
              className="track-labels"
              ref={trackLabelsRef}
              onScroll={(e) => synchronizeTrackScroll(e.currentTarget)}
              onWheel={(e) => {
                if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
                if (timelineRef.current)
                  timelineRef.current.scrollTop += e.deltaY;
              }}
            >
              <div className="ruler-label" aria-hidden />
              {(() => {
                const videoLocked = isTrackLocked(project, "video");
                return (
                  <div
                    className={`video-track-label ${videoLocked ? "is-locked" : ""}`}
                    title={videoLocked ? t("主画面轨道已锁定 · 点击右侧锁图标解锁") : t("点击头部选中主画面全部片段")}
                    onClick={(e) => {
                      if ((e.target as Element).closest("button")) return;
                      selectAllOnTrack("video");
                    }}
                  >
                    <Video size={15} />
                    <span>{t("主画面")}</span>
                    <button
                      onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }}
                      className={`track-mode-toggle ${trackMode === "wave" ? "active" : ""}`}
                      title={trackMode === "frames" ? t("显示音频波形") : t("显示画面帧")}
                      aria-label={trackMode === "frames" ? t("显示音频波形") : t("显示画面帧")}
                      aria-pressed={trackMode === "wave"}
                      onClick={(e) => { e.stopPropagation(); setTrackMode(mode => mode === "frames" ? "wave" : "frames"); }}
                    >
                      {trackMode === "frames" ? <AudioLines size={13} /> : <Film size={13} />}
                    </button>
                    <button className={`track-power ${project?.audio?.systemMuted ? "off" : ""}`} onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }}
                      disabled={!project} aria-pressed={!project?.audio?.systemMuted}
                      title={project?.audio?.systemMuted ? t("取消视频静音") : t("视频静音")} aria-label={project?.audio?.systemMuted ? t("取消视频静音") : t("视频静音")}
                      onClick={(e) => { e.stopPropagation(); edit(p => { p.audio = { ...modelDefaults.audio, ...p.audio, systemMuted: !p.audio?.systemMuted }; }); }}>
                      {project?.audio?.systemMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    </button>
                    <button
                      className={`track-lock ${videoLocked ? "is-locked" : ""}`}
                      onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }}
                      disabled={!project}
                      aria-pressed={videoLocked}
                      title={videoLocked ? t("解锁主画面轨道") : t("锁定主画面轨道（禁止剪辑、变换与选择）")}
                      aria-label={videoLocked ? t("解锁主画面轨道") : t("锁定主画面轨道（禁止剪辑、变换与选择）")}
                      onClick={(e) => { e.stopPropagation(); toggleTrackLock("video"); }}
                    >
                      {videoLocked ? <Lock size={12} /> : <LockOpen size={12} />}
                    </button>
                  </div>
                );
              })()}
              <EffectTrackLabels mediaItems={libraryItems} selectedImage={selectedEffectId} onImageOrder={(id, target) => edit(p => moveImageLayer(p, id, target))}
                tracks={effectTracks}
                lockedKinds={lockedTracks(project)}
                onToggle={(kind) =>
                  setCollapsedTracks((v) => ({ ...v, [kind]: !v[kind] }))
                }
                onSelectTrack={(kind) => selectAllOnTrack(kind)}
                onToggleLocked={project ? (kind) => toggleTrackLock(kind) : undefined}
                onToggleDisabled={project ? (kind) => edit(p => {
                  const current = disabledTracks(p);
                  const targets: readonly EffectKind[] = kind === "zooms" ? LENS_TRACK_KINDS : [kind];
                  const allDisabled = targets.every((item) => current.includes(item));
                  p.disabledTracks = allDisabled
                    ? current.filter((item) => !targets.includes(item))
                    : [...new Set([...current, ...targets])];
                }) : undefined}
                onReorder={(kind, target) => {
                  trackPositionsBefore.current = trackPositions(document.querySelector(".timeline-body") || document);
                  setTrackOrder(order => moveTrack(order, kind, target));
                }}
              />
            </div>
            <div
              className="timeline-scroll"
              ref={timelineRef} data-graphic-drop="timeline"
              {...libraryDrop.handlers}
              {...marquee.handlers}
              onPointerMove={event => { marquee.handlers.onPointerMove(event); hoverPreview.handlers.onPointerMove(event); }}
              onPointerLeave={hoverPreview.handlers.onPointerLeave}
              onContextMenu={event => {
                event.preventDefault();
                const ruler = event.currentTarget.querySelector(".ruler")?.getBoundingClientRect();
                if (ruler && event.clientY >= ruler.top && event.clientY <= ruler.bottom && (event.target as Element).closest(".playhead")) {
                  addMarker(timeRef.current, { x: event.clientX, y: event.clientY });
                  return;
                }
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
                  minHeight: "100%",
                  height: `max(100%, ${
                    TIMELINE_LAYOUT.rulerHeight +
                    TIMELINE_LAYOUT.videoTrackHeight +
                    (effectTracks.length
                      ? effectTracks.reduce((h, t) => h + t.height, 0)
                      : 36)
                  }px)`,
                }}
              >
                <div className="ruler" {...scrub.handlers} style={{ backgroundSize: `${(ticks[1]?.x || 128) / 4}px 6px` }}
                  onContextMenu={event => {
                    event.preventDefault(); event.stopPropagation();
                    const at = (event.clientX - event.currentTarget.getBoundingClientRect().left) / pps;
                    addMarker(at, { x: event.clientX, y: event.clientY });
                  }}>
                  <RulerMarkers pps={pps}
                    markers={markerRows.map(row => { const marker = project?.markers.find(item => item.id === row.markerId); return { ...row, name: marker?.name, color: marker?.color }; })}
                    selected={markerSelection} onSelect={selectRulerMarker}
                    onMove={moveMarker} showNames={markerNames} />
                  {ticks.map((t, i) => (
                    <span key={i} style={{ left: t.x }}>
                      {t.label}
                    </span>
                  ))}
                  {clampedWorkRange && (
                    <div
                      className="timeline-work-area"
                      style={{
                        left: clampedWorkRange.start * pps,
                        width: Math.max(8, (clampedWorkRange.end - clampedWorkRange.start) * pps),
                      }}
                      title={t("工作区范围 {start}–{end} · 拖动边界微调，双击或 Alt+X 清除", {
                        start: timecode(clampedWorkRange.start),
                        end: timecode(clampedWorkRange.end),
                      })}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        clearWorkRange();
                      }}
                    >
                      <span
                        className="timeline-work-handle is-start"
                        onPointerDown={(e) => beginWorkRangeDrag("start", e)}
                      />
                      <span
                        className="timeline-work-handle is-end"
                        onPointerDown={(e) => beginWorkRangeDrag("end", e)}
                      />
                    </div>
                  )}
                  {showTimelineCache && <div className="timeline-cache-strip" aria-label={t("已解码视频缓存")}>
                    {cachedTimelineRanges.map(([start, end], index) => <i key={index}
                      title={t("视频已解码缓存；效果仍实时计算")}
                      style={{ left: start * pps, width: (end - start) * pps }} />)}
                  </div>}
                </div>
                {clampedWorkRange && (
                  <>
                    {clampedWorkRange.start > 0.01 && (
                      <div
                        className="timeline-work-shade"
                        aria-hidden
                        style={{ left: 0, width: clampedWorkRange.start * pps }}
                      />
                    )}
                    {clampedWorkRange.end < duration - 0.01 && (
                      <div
                        className="timeline-work-shade"
                        aria-hidden
                        style={{
                          left: clampedWorkRange.end * pps,
                          width: Math.max(0, (extent - clampedWorkRange.end) * pps),
                        }}
                      />
                    )}
                  </>
                )}
                {marquee.box && <div className="timeline-marquee" aria-hidden="true" style={marquee.box} />}
                <TimelineVideoTrack
                  project={project}
                  locked={isTrackLocked(project, "video")}
                  duration={duration}
                  pps={pps}
                  trackMode={trackMode}
                  emptyRanges={emptyRanges}
                  selectedGapId={selectedGap ? selectedGap.id : null}
                  selectedClipIds={selectedClipIds}
                  selectedTransition={selectedTransition}
                  mediaPreviews={mediaPreviews}
                  timelineScrollLeft={timelineScrollLeft}
                  timelineViewport={timelineViewport}
                  effectTracksHeight={effectTracks.reduce((h, track) => h + track.height, 0)}
                  clipReorderDrag={clipReorder.drag}
                  trimFeedback={trimFeedback}
                  libraryDropTime={libraryDrop.indicator ? libraryDrop.indicator.time : null}
                  fileDropHint={fileDropHint}
                  frameAt={frameAt}
                  clipHandlers={clipReorder.handlers}
                  consumeReorderClick={clipReorder.consumeClick}
                  onSpecialMenu={(event,kind,id)=>{
                    pause();setSelected(kind==="transition"?id:"");setPanel(kind);
                    if(kind==="transition")setSelectedTransition(id);else setGapId(id);
                    setClipMenu({x:event.clientX,y:event.clientY,ids:[],special:kind});
                  }}
                  onSelectGap={(id, start) => { setSelected(""); setPanel("gap"); setGapId(id); pause(); seek(start); }}
                  onCloseGap={(id, start) => { atomicEdit(p => closeGap(p, id)); setGapId(""); pause(); seek(start); }}
                  onSelectClip={(id, toggle, range) => { setPreviewMode("timeline"); selectClip(id, toggle, range); pause(); }}
                  onDoubleClickTimelineObject={(sourceId) => { void editTimelineObject(sourceId).catch(report); }}
                  onClipContextMenu={(event, clipId) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const ids = selectedClipIds.includes(clipId) ? selectedClipIds : [clipId];
                    pause();setPanel("selection");setSelectedTransition("");setGapId("");setMarkerActive(false);
                    if (!selectedClipIds.includes(clipId)) setSelected(clipId);
                    else setPrimarySelected(clipId);
                    setClipMenu({
                      x: event.clientX,
                      y: event.clientY,
                      ids,
                      targetClip: clipId,
                      effects: selectionDomain === "mixed" && selectedClipIds.includes(clipId) ? selectedEffects : [],
                    });
                  }}
                  onTrimKey={(id, edge, direction) => { setSelected(id); trimSegmentById(id, edge, direction); }}
                  onBeginTrim={beginTrim}
                  onEditLive={editLive}
                  onSelectTransition={(id, at) => { setSelected(id); setSelectedTransition(id); setPanel("transition"); pause(); seek(at); }}
                />
                <MemoEffectTrackRows mediaItems={libraryItems} viewportLeft={marquee.box?undefined:timelineScrollLeft} viewportWidth={timelineViewport}
                  tracks={effectTracks}
                  lockedKinds={lockedTracks(project)}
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
                {effectTracks.length === 0 && project && duration > 0 && (
                  <div className="timeline-empty-effects-hint">
                    <span>{t("点击上方「自动聚焦」或「+ 添加效果」往时间轴添加镜头、遮罩与贴图，轨道会自动按需展开。")}</span>
                  </div>
                )}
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
      {clipMenu && (project || !clipMenu.ids.length) && (
        <ClipContextMenuHost
          clipMenu={clipMenu}
          onMediaAction={(target,action)=>void mediaAction(target,action)}
          project={project}
          hasClipboard={!!timelineClipboard.current}
          libraryItems={libraryItems}
          libraryVisible={editorLayout.visible.library}
          currentTime={timeRef.current}
          onClose={closeClipMenu}
          onMarkObjects={markObjects}
          onEditAtomic={(change) => {
            lastEditAt.current = -Infinity;
            edit(change);
            lastEditAt.current = -Infinity;
          }}
          onEdit={edit}
          onToast={setToast}
          onSelectTransition={(leftId, at) => {
            setSelected(leftId);
            setSelectedTransition(leftId);
            setPanel("transition");
            pause();
            seek(at);
          }}
          onEditTimelineObject={(id) => { void editTimelineObject(id).catch(report); }}
          onRemoveSegment={(ripple) => removeSegment(ripple)}
          onCopySelection={(ids, effects) => copyTimelineSelection(ids, effects)}
          onPasteSelection={(at) => { void pasteTimelineSelection(at); }}
          onRevealInLibrary={(materialId) => {
            if (!editorLayout.visible.library) updateLayout({ ...editorLayout, visible: { ...editorLayout.visible, library: true } });
            setLibraryReveal({ id: materialId, nonce: Date.now() });
          }}
          onPauseAndPanel={(nextPanel) => { pause(); setPanel(nextPanel); }}
          onInsertFreezeFrame={() => insertFreezeFrameAtPlayhead(2.0)}
        />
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
      {materialConfirmation && (
        <MaterialConfirmDialog
          text={materialConfirmation.text} media={materialConfirmation.media}
          onResolve={(confirmed) => {
            materialConfirmation.resolve(confirmed);
            setMaterialConfirmation(null);
          }}
        />
      )}
      {modal === "timeline-save" && project && (
        <TimelineSaveDialog
          updatingTimeline={updatingTimeline}
          timelineName={timelineName}
          timelineError={timelineError}
          libraryBusy={libraryBusy}
          onNameChange={(value) => { setTimelineName(value); setTimelineError(""); }}
          onClose={() => setModal(null)}
          onSave={(name) => void saveTimelineObject(name)}
        />
      )}
      {modal === "export" && project && (
        <ExportDialog
          native={native}
          project={project}
          ratio={ratio}
          onClose={() => setModal(null)}
          onError={report}
          {...exportDialogProps}
        />
      )}
      {modal === "memo" && (
        <MemoDialog
          native={native}
          standalone={standalone}
          memo={memo}
          memoFont={memoFont}
          memoOpacity={memoOpacity}
          onMemoChange={setMemo}
          onMemoFontChange={setMemoFont}
          onMemoOpacityChange={setMemoOpacity}
          onClose={() => setModal(null)}
          onError={report}
        />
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
          onAutomaticUpdateChange={setAutomaticUpdate}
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
          {toast === undoNotice?.message && project === undoNotice.project && <button type="button" className="text-button" onClick={() => { undo(); setToast(""); }}>{t("撤销")}</button>}
          <IconButton icon={X} label={t("关闭提示")} onClick={() => setToast("")} />
        </div>
      )}
    </div>
  );
}
