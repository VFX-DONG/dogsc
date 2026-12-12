import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Project } from "./model";
import { requireFiniteProjectNumbers } from "./projectNumbers";
import { t } from "./i18n";
import { readSession, writeSession, clearSession, loadPreviewMedia, type EditorSession } from "./editorSession";

interface Options {
  paused?: boolean;
  playing?: boolean;
  /** Explicit project choices bypass unrelated recovery I/O. */
  restorePrevious?: boolean;
  native: boolean;
  standalone: string | null;
  project: Project | null;
  projectPath: string;
  directory: string;
  time: number;
  currentTime?: () => number;
  restore: (session: EditorSession, mediaUrl?: string) => void;
  saved: (project: Project, path: string) => void;
  report: (error: unknown) => void;
}
export default function useEditorPersistence(options: Options) {
  const current = useRef(options);
  current.current = options;
  const [ready, setReady] = useState(!!options.standalone || options.restorePrevious === false);
  const [status, setStatus] = useState("");
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const lastSaved = useRef<Project | null>(null);
  const validatedProject = useRef<Project | null>(null);
  const validate = (project: Project) => {
    requireFiniteProjectNumbers(project, validatedProject.current);
    validatedProject.current = project;
  };
  const lastBackupError = useRef(false);
  const sessionGeneration = useRef(0);
  const backup = () => {
    const value = current.current;
    if (value.paused || !value.project || value.standalone) return null;
    try { validate(value.project); }
    catch (error) {
      if (!lastBackupError.current) value.report(error);
      lastBackupError.current = true;
      return null;
    }
    lastBackupError.current = false;
    const session: EditorSession = {
      project: value.project, projectPath: value.projectPath || null,
      time: value.currentTime?.() ?? value.time, savedAt: Date.now(),
    };
    // The desktop app journals through the native session file; serializing a
    // long recording into localStorage as well costs milliseconds per pause and
    // exceeds the storage quota for big projects.
    if (value.native) return session;
    try { writeSession(session); lastBackupError.current = false; }
    catch (error) {
      if (!lastBackupError.current) value.report(t("恢复快照写入失败：{error}", { error: String(error) }));
      lastBackupError.current = true;
    }
    return session;
  };
  useEffect(() => {
    if (options.standalone || options.restorePrevious === false) { setReady(true); return; }
    let active = true;
    void (async () => {
      try {
        let snapshot = readSession();
        if (options.native) {
          let stored: EditorSession | null = null;
          try { stored = await invoke<EditorSession | null>("load_editor_session"); }
          catch (error) { if (!snapshot) throw error; }
          if (stored && (!snapshot || stored.savedAt > snapshot.savedAt)) snapshot = stored;
          else if (snapshot) {
            await invoke("save_editor_session", snapshot as unknown as Record<string, unknown>);
            snapshot = await invoke<EditorSession | null>("load_editor_session");
          }
        }
        if (!snapshot || !active || current.current.project) return;
        let mediaUrl: string | undefined;
        if (!options.native) {
          const blob = await loadPreviewMedia(snapshot.project.id);
          if (blob) mediaUrl = URL.createObjectURL(blob);
        }
        if (active && !current.current.project) {
          current.current.restore(snapshot, mediaUrl);
          setStatus(t("已恢复上次编辑"));
        }
      } catch (error) { if (active) current.current.report(t("恢复上次编辑失败：{error}", { error: String(error) })); }
      finally { if (active) setReady(true); }
    })();
    return () => { active = false; };
  }, [options.native, options.standalone, options.restorePrevious]);

  // Journal for crash/refresh recovery. Serializing the whole project on every
  // slider tick is expensive, so it is written once edits pause (and on unload).
  const journaled = useRef<Project | null>(null);
  // A paused seek changes the recovery position even when the project is
  // unchanged. Ignore clock ticks during playback to avoid serializing per frame.
  const pausedTime = options.playing ? null : options.time;
  useEffect(() => {
    if (!ready || options.paused || options.standalone || !options.project) return;
    const generation = sessionGeneration.current;
    const timer = setTimeout(() => {
      if (generation !== sessionGeneration.current) return;
      const snapshot = backup();
      journaled.current = current.current.project;
      if (!options.native || !snapshot) return;
      void invoke("save_editor_session", snapshot as unknown as Record<string, unknown>)
        .catch(error => current.current.report(t("恢复快照保存失败：{error}", { error: String(error) })));
    }, 300);
    return () => clearTimeout(timer);
  }, [ready, options.paused, options.project, options.projectPath, pausedTime]);
  useEffect(() => {
    if (!ready || options.standalone) return;
    const flush = () => { if (current.current.project && journaled.current !== current.current.project) { backup(); journaled.current = current.current.project; } };
    const timer = setInterval(flush, 1500);
    const leaving = () => { if (current.current.native) flush(); else backup(); };
    window.addEventListener("pagehide", leaving);
    window.addEventListener("beforeunload", leaving);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", leaving);
      window.removeEventListener("beforeunload", leaving);
    };
  }, [ready, options.standalone]);

  function saveNow() {
    const work = queue.current.catch(() => {}).then(async () => {
      const value = current.current;
      const project = value.project;
      if (value.paused || !project || !value.native || value.standalone) return;
      validate(project);
      setStatus(t("正在保存工程…"));
      // The native side returns the project only when saving rewrote it (first save
      // relocates media); otherwise the editor keeps its own object untouched.
      const result = await invoke<{project: Project | null; projectPath: string}>("autosave_project", {
        project, path: value.projectPath || null,
      });
      if (current.current.project === project) {
        const saved = result.project ?? project;
        lastSaved.current = saved;
        current.current.saved(saved, result.projectPath);
        // Close/reload can happen before React commits a newly assigned path.
        if (result.projectPath !== value.projectPath)
          void invoke("save_editor_session", { project: saved, projectPath: result.projectPath,
            time: current.current.currentTime?.() ?? current.current.time, savedAt: Date.now() }).catch(() => {});
        setStatus(t("工程已自动保存"));
      } else setStatus(t("有新的修改待保存"));
    });
    queue.current = work;
    return work.catch(error => {
      setStatus(t("自动保存失败 · 按 Ctrl+S 重试"));
      current.current.report(error);
      throw error;
    });
  }
  useEffect(() => {
    if (!ready || options.paused || options.standalone || !options.native || !options.directory ||
        !options.project || lastSaved.current === options.project) return;
    const timer = setTimeout(() => { void saveNow().catch(() => {}); }, 650);
    return () => clearTimeout(timer);
  }, [ready, options.paused, options.project, options.projectPath, options.directory, options.native, options.standalone]);
  async function clear() {
    ++sessionGeneration.current;
    current.current = { ...current.current, project: null, projectPath: "" };
    lastSaved.current = null;
    clearSession();
    setStatus("");
    if (current.current.native) await invoke("clear_editor_session", { savedAt: Date.now() });
  }
  return { ready, status, saveNow, clear, idle: () => queue.current };
}
