import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { cloneProject } from "../projectClone";
import { addExportRecord } from "../exportHistory";
import {
  batchFileName,
  loadMode,
  saveMode,
  type ExportSettings,
} from "../exportModes";
import { runExportQueue, type ExportRun } from "../exportQueue";
import { exportStatus } from "../exportStatus";
import {
  exportFileName,
  loadExportMemory,
  projectFolder,
  saveExportMemory,
  type ExportQuality,
} from "../exportTarget";
import { t } from "../i18n";
import { totalDuration, uid, type Project } from "../model";
import {
  exportDimensions as formatExportDimensions,
  projectFormat,
} from "../projectFormat";
import {
  commitActiveTimeline,
  objectProject,
  timelineExportTasks,
  timelineObjects,
  type ExportTask,
} from "../timelineObjects";
import { withoutDisabledTracks } from "../trackLayout";
import type { Modal } from "./constants";

export interface UseExportControllerOptions {
  native: boolean;
  modal: Modal;
  setModal: (modal: Modal) => void;
  project: Project | null;
  projectRef: MutableRefObject<Project | null>;
  projectPath: string;
  projectDirectory: string;
  timeRef: MutableRefObject<number>;
  workRange: { start: number; end: number } | null;
  pause: () => void;
  report: (error: unknown) => void;
  saveTimelineObject: (name?: string) => Promise<boolean>;
  withSubtitleTrack: (
    project: Project,
    width: number,
    height: number,
  ) => Promise<Project>;
}

export function useExportController({
  native,
  modal,
  setModal,
  project,
  projectRef,
  projectPath,
  projectDirectory,
  timeRef,
  workRange,
  pause,
  report,
  saveTimelineObject,
  withSubtitleTrack,
}: UseExportControllerOptions) {
  const [batchExport, setBatchExport] = useState(false);
  const [exportWorkArea, setExportWorkArea] = useState(true);
  const mode = batchExport ? "batch" : "current";
  const [profiles, setProfiles] = useState(() => ({
    current: loadMode("current"),
    batch: loadMode("batch"),
  }));
  const {
    exportScale,
    audioOnly,
    videoFormat,
    gifStart,
    gifEnd,
    gifFps,
    gifWidth,
    gifLoop,
    quality: exportQuality,
    suffix: exportSuffix,
  } = profiles[mode];

  const [foldersByMode, setFoldersByMode] = useState({ current: "", batch: "" });
  const exportFolder = foldersByMode[mode];
  const setExportFolder = (folder: string) =>
    setFoldersByMode((old) => ({ ...old, [mode]: folder }));

  const [exportPath, setExportPath] = useState("");
  const [exportName, setExportName] = useState("");
  const [exportTarget, setExportTarget] = useState("");
  const [exportTargetKey, setExportTargetKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportMessage, setExportMessage] = useState("");
  const [exportDone, setExportDone] = useState(false);
  const [trackExportName, setTrackExportName] = useState("");
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [exportedPaths, setExportedPaths] = useState<string[]>([]);
  const [exportCover, setExportCover] = useState("");
  const exportRun = useRef<ExportRun | null>(null);

  const changeExportPreferences = (patch: Partial<ExportSettings>) => {
    setProfiles((old) => ({ ...old, [mode]: { ...old[mode], ...patch } }));
    setExportDone(false);
  };

  useEffect(() => saveMode("current", profiles.current), [profiles.current]);
  useEffect(() => saveMode("batch", profiles.batch), [profiles.batch]);

  const savedTimelines = timelineObjects(project);
  const savedTimelineIds = savedTimelines.map((object) => object.id).join("|");
  useEffect(() => {
    const available = new Set(savedTimelineIds.split("|").filter(Boolean));
    setBatchIds((ids) =>
      ids.every((id) => available.has(id))
        ? ids
        : ids.filter((id) => available.has(id)),
    );
  }, [savedTimelineIds]);

  useEffect(() => {
    if (!native) return;
    let unlisten: (() => void) | undefined;
    void listen<{
      progress?: number;
      message?: string;
      done?: boolean;
      error?: string;
      jobId?: string;
    }>("export-progress", (e) => {
      const run = exportRun.current;
      if (
        !run ||
        e.payload.jobId !== run.jobId ||
        e.payload.done ||
        e.payload.error
      ) {
        return;
      }
      const progress = Math.max(0, Math.min(1, e.payload.progress || 0));
      setExportProgress((run.index + progress) / run.total);
      setExportMessage(
        `${run.index + 1}/${run.total} · ${run.label} · ${
          e.payload.message
            ? exportStatus(e.payload.message)
            : t("正在处理视频…")
        }`,
      );
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [native]);

  const exportFormat = project ? projectFormat(project) : null;
  const exportFps =
    videoFormat === "gif" && !audioOnly ? gifFps : exportFormat?.fps ?? 30;
  const exportDimensions = exportFormat
    ? formatExportDimensions(
        exportFormat,
        videoFormat === "gif" && !audioOnly
          ? Math.min(
              exportScale,
              gifWidth / Math.max(exportFormat.width, exportFormat.height),
            )
          : exportScale,
      )
    : { width: 1920, height: 1080 };

  const exportTracks = useMemo(
    () =>
      modal === "export" && project
        ? timelineObjects(project).map((object) => {
            const doc =
              project.timelineLibrary?.activeId === object.id
                ? project
                : objectProject(project, object.id);
            return {
              id: object.id,
              name: object.name,
              color: project.objectColors?.[object.id],
              duration: totalDuration(doc),
              format: projectFormat(doc),
            };
          })
        : [],
    [modal, project],
  );

  const exportDuration = batchExport
    ? exportTracks.reduce(
        (sum, item) => sum + (batchIds.includes(item.id) ? item.duration : 0),
        0,
      )
    : totalDuration(project);

  const activeExportTrack = savedTimelines.find(
    (object) => object.id === project?.timelineLibrary?.activeId,
  );
  const exportInputName = activeExportTrack
    ? trackExportName || activeExportTrack.name
    : exportName || project?.name || "";

  const exportBaseName = (date: Date) =>
    exportFileName(exportInputName, exportSuffix, {
      width: exportDimensions.width,
      height: exportDimensions.height,
      fps: exportFps,
      qualityLabel: exportQuality === "compact" ? t("小体积") : t("高画质"),
      audioOnly,
      date,
    });

  function batchName(
    projectName: string,
    trackName: string,
    format: ReturnType<typeof projectFormat>,
    date: Date,
  ) {
    const gif = !audioOnly && videoFormat === "gif";
    const scale = gif
      ? Math.min(
          exportScale,
          Math.min(1280, gifWidth) / Math.max(format.width, format.height),
        )
      : exportScale;
    return batchFileName(projectName, trackName, profiles.batch, {
      ...formatExportDimensions(format, scale),
      fps: gif ? gifFps : format.fps,
      qualityLabel: exportQuality === "compact" ? t("体积优先") : t("画面均衡"),
      audioOnly,
      date,
    });
  }

  const [exportStamp, setExportStamp] = useState(() => new Date());
  useEffect(() => {
    if (modal === "export") setExportStamp(new Date());
  }, [modal, exportTargetKey]);
  const batchRows =
    batchExport && modal === "export" && project
      ? exportTracks.map((item) => ({
          ...item,
          filename:
            batchName(project.name, item.name, item.format, exportStamp) +
            "." +
            (audioOnly ? "m4a" : videoFormat),
        }))
      : [];
  const sampleName = (
    batchRows.find((item) => batchIds.includes(item.id)) || batchRows[0]
  )?.filename;

  const exportBaseNow =
    modal === "export" && project ? exportBaseName(exportStamp) : "";
  const exportProjectFolder = projectFolder(projectDirectory, projectPath);

  useEffect(() => {
    setExportTarget("");
    if (modal !== "export" || !project || !native) return;
    let active = true;
    const timer = setTimeout(() => {
      invoke<string>("export_target", {
        directory: exportFolder,
        projectDirectory: exportProjectFolder,
        name: exportBaseNow,
        extension: audioOnly ? "m4a" : videoFormat,
      })
        .then((path) => {
          if (active) setExportTarget(path);
        })
        .catch(() => {
          if (active) setExportTarget("");
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    modal,
    native,
    exportBaseNow,
    exportFolder,
    exportProjectFolder,
    audioOnly,
    videoFormat,
    exportTargetKey,
    project?.name,
  ]);

  const rememberExport = (memory: { name?: string; folder?: string }) => {
    if (!project) return;
    const id = batchExport ? project.id + "/batch" : project.id;
    saveExportMemory(id, project.name, {
      name: batchExport ? undefined : exportName,
      folder: exportFolder,
      ...memory,
    });
  };

  const exportPackage =
    projectPath ||
    (typeof project?.workspaceProjectPath === "string"
      ? project.workspaceProjectPath
      : "");

  useEffect(() => {
    if (modal !== "export" || !native || !exportPackage) {
      setExportCover("");
      return;
    }
    let active = true;
    invoke<string | null>("project_cover_image", { package: exportPackage })
      .then((path) => {
        if (active)
          setExportCover(path ? `${convertFileSrc(path)}?v=${Date.now()}` : "");
      })
      .catch(() => {
        if (active) setExportCover("");
      });
    return () => {
      active = false;
    };
  }, [modal, native, exportPackage]);

  function newExportRun(total: number): ExportRun {
    const run = {
      cancelled: false,
      jobId: "",
      index: 0,
      total: Math.max(1, total),
      label: "",
    };
    exportRun.current = run;
    setExporting(true);
    setExportDone(false);
    setExportProgress(0);
    setExportedPaths([]);
    setExportMessage(t("正在准备编码器…"));
    return run;
  }

  async function encodeProject(
    doc: Project,
    path: string,
    run: ExportRun,
    scale: number,
    audio: boolean,
    quality: ExportQuality,
  ) {
    if (run.cancelled) throw Error(t("已取消导出"));
    const format = projectFormat(doc);
    const gif = path.toLowerCase().endsWith(".gif");
    if (
      gif &&
      (!Number.isFinite(gifWidth) ||
        gifWidth < 2 ||
        gifWidth > 1280 ||
        !Number.isInteger(gifFps) ||
        gifFps < 1 ||
        gifFps > 20 ||
        !Number.isFinite(gifStart) ||
        !Number.isFinite(gifEnd) ||
        gifStart < 0 ||
        Math.min(gifEnd, totalDuration(doc)) <= gifStart ||
        Math.min(gifEnd, totalDuration(doc)) - gifStart > 15)
    ) {
      throw Error(
        t("GIF需满足：长边不超过1280px、1–20fps，导出范围不超过15秒。"),
      );
    }
    const size = formatExportDimensions(
      format,
      gif
        ? Math.min(
            scale,
            Math.min(1280, gifWidth) / Math.max(format.width, format.height),
          )
        : scale,
    );
    const { width, height } = size;
    const fps = gif ? Math.min(20, Math.max(1, gifFps)) : format.fps;
    const rendered = withoutDisabledTracks(doc);
    const prepared = audio
      ? rendered
      : await withSubtitleTrack(rendered, width, height);
    if (gif) {
      prepared.exportRangeStart = gifStart;
      prepared.exportRangeEnd = Math.min(gifEnd, totalDuration(doc));
      prepared.gifLoop = gifLoop;
    } else if (!batchExport && exportWorkArea && workRange) {
      const total = totalDuration(doc);
      const start = Math.max(0, Math.min(workRange.start, total));
      const end = Math.max(start, Math.min(workRange.end, total));
      if (end - start > 0.02) {
        prepared.exportRangeStart = start;
        prepared.exportRangeEnd = end;
      }
    }
    if (
      path.toLowerCase().endsWith(".mp4") &&
      prepared.canvas.background === "transparent"
    ) {
      prepared.canvas = { ...prepared.canvas, background: "#000000" };
    }
    if (run.cancelled) throw Error(t("已取消导出"));
    run.jobId = uid();
    setExportMessage(
      `${run.index + 1}/${run.total} · ${run.label} · ${t("正在准备编码器…")}`,
    );
    await invoke("export_project", {
      project: prepared,
      jobId: run.jobId,
      options: { outputPath: path, width, height, fps, audioOnly: audio, quality },
    });
    if (run.cancelled) throw Error(t("已取消导出"));
    const start = Number(prepared.exportRangeStart ?? 0);
    const end = Number(prepared.exportRangeEnd ?? totalDuration(doc));
    return { width, height, fps, start, duration: end - start };
  }

  function openExport(ids: string[] = []) {
    if (!project) return;
    setBatchExport(ids.length > 0);
    if (ids.length) setBatchIds(ids);
    const memory = loadExportMemory(project.id);
    setExportName(memory.name || project.name);
    setFoldersByMode({
      current: memory.folder || "",
      batch: loadExportMemory(project.id + "/batch").folder || "",
    });
    setTrackExportName("");
    pause();
    setExportDone(false);
    setExportMessage("");
    setExportedPaths([]);
    if (workRange && !ids.length) {
      setExportWorkArea(true);
      // The previous dialog may still have batch mode selected in this render.
      setProfiles(old => ({ ...old, current: {
        ...old.current,
        gifStart: workRange.start,
        gifEnd: Math.min(workRange.end, workRange.start + 15),
      } }));
    }
    setModal("export");
  }

  async function beginExport() {
    if (!projectRef.current || exportRun.current) return;
    if (!native) {
      report(t("请在 Windows 桌面应用中导出视频"));
      return;
    }
    if (
      projectRef.current.timelineLibrary?.activeId &&
      !(await saveTimelineObject())
    ) {
      return;
    }
    setModal("export");
    let run: ExportRun | null = null;
    try {
      const doc = commitActiveTimeline(projectRef.current);
      const stamp = new Date();
      const tasks: ExportTask[] = batchExport
        ? timelineExportTasks(doc, batchIds).map((task) => ({
            ...task,
            name: batchName(
              doc.name,
              task.name,
              projectFormat(task.project),
              stamp,
            ),
          }))
        : [{ id: "current", name: exportBaseName(stamp), project: cloneProject(doc) }];
      if (!tasks.length) throw Error(t("请至少勾选一个时间轨道"));
      run = newExportRun(tasks.length);
      rememberExport({});
      await runExportQueue(tasks, run, async (task) => {
        run!.label = task.name;
        const path = await invoke<string>("export_target", {
          directory: exportFolder,
          projectDirectory: exportProjectFolder,
          name: task.name,
          extension: audioOnly ? "m4a" : videoFormat,
        });
        setExportPath(path);
        const { start, ...facts } = await encodeProject(
          task.project,
          path,
          run!,
          exportScale,
          audioOnly,
          exportQuality,
        );
        addExportRecord({
          path,
          at: Date.now(),
          project: doc.name,
          audioOnly,
          ...facts,
          quality: exportQuality,
        });
        setExportedPaths((paths) => [...paths, path]);
        setExportProgress((run!.index + 1) / run!.total);
        if (task.id === "current" && !audioOnly && exportPackage) {
          void invoke<string>("save_project_cover", {
            package: exportPackage,
            video: path,
            time: Math.max(0, Math.min(timeRef.current - start, facts.duration - 1 / facts.fps)),
          })
            .then((cover) =>
              setExportCover(`${convertFileSrc(cover)}?v=${Date.now()}`),
            )
            .catch(() => {});
        }
      });
      if (run.cancelled) {
        setExportMessage(t("已取消导出"));
        return;
      }
      setExportProgress(1);
      setExportDone(true);
      setExportMessage(t("导出完成"));
      setExportTargetKey((key) => key + 1);
    } catch (error) {
      const message = run?.cancelled
        ? t("已取消导出")
        : exportStatus(error instanceof Error ? error.message : String(error));
      if (!run?.cancelled) report(message);
      setExportMessage(message);
    } finally {
      if (run) {
        exportRun.current = null;
        setExporting(false);
      }
    }
  }

  async function cancelExport() {
    const run = exportRun.current;
    if (!run) return;
    run.cancelled = true;
    setExportMessage(t("正在取消…"));
    try {
      await invoke("cancel_export");
    } catch (error) {
      report(error);
    }
  }

  return {
    exporting,
    exportRun,
    savedTimelines,
    openExport,
    beginExport,
    cancelExport,
    resetExportSelection: () => {
      setBatchExport(false);
      setBatchIds([]);
    },
    dialogProps: {
      activeExportTrackName: activeExportTrack?.name,
      savedTimelineIds: savedTimelines.map((item) => item.id),
      exportTracks,
      batchRows,
      batchExport,
      batchIds,
      batchProjectPrefix: profiles.batch.projectPrefix,
      sampleName,
      exportInputName,
      exportBaseNow,
      exportTarget,
      exportFolder,
      exportProjectFolder,
      exportSuffix,
      exportScale,
      exportQuality,
      audioOnly,
      videoFormat,
      gifWidth,
      gifFps,
      gifStart,
      gifEnd,
      gifLoop,
      exportDimensions,
      exportFps,
      // GIF in/out are absolute timeline positions, even for a work area.
      exportDuration,
      workRange,
      exportWorkArea,
      onExportWorkAreaChange: (value: boolean) => {
        setExportWorkArea(value);
        setExportDone(false);
      },
      exportCover,
      exporting,
      exportDone,
      exportProgress,
      exportMessage,
      exportPath,
      exportedPaths,
      onBatchChange: (value: boolean) => {
        setBatchExport(value);
        setExportDone(false);
        setExportMessage("");
        setExportedPaths([]);
        setExportProgress(0);
      },
      onBatchIdsChange: (ids: string[]) => {
        setBatchIds(ids);
        setExportDone(false);
      },
      onCommitName: (name: string) => {
        setExportDone(false);
        if (activeExportTrack) setTrackExportName(name);
        else {
          setExportName(name);
          rememberExport({ name });
        }
      },
      onChangePreferences: changeExportPreferences,
      onSelectFolder: (folder: string) => {
        setExportFolder(folder);
        rememberExport({ folder });
      },
      onResetFolder: () => {
        setExportFolder("");
        rememberExport({ folder: "" });
      },
      onBeginExport: () => void beginExport(),
      onCancelExport: () => void cancelExport(),
    },
  };
}
