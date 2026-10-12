// Injected into the DogSC page: find the editor's current project and project
// path in React state (read-only), for acceptance checks.
(() => {
  const rootEl = document.getElementById("root");
  const key = Object.keys(rootEl).find(k => k.startsWith("__reactContainer$"));
  const seen = new Set();
  let project = null, projectPath = null, history = null;
  const visit = fiber => {
    for (let f = fiber; f && !seen.has(f); f = f.sibling) {
      seen.add(f);
      for (let h = f.memoizedState; h && typeof h === "object" && "next" in h; h = h.next) {
        const v = h.memoizedState;
        if (!project && v && typeof v === "object" && Array.isArray(v.segments) && v.canvas && "sourcePath" in v) project = v;
        if (!projectPath && typeof v === "string" && /\.dogscproject$/i.test(v)) projectPath = v;
        if (!history && Array.isArray(v) && v.length && v[0] && Array.isArray(v[0].segments)) history = v;
      }
      if (f.child) visit(f.child);
    }
  };
  visit(rootEl[key].stateNode?.current ?? rootEl[key]);
  window.__dogsc = { project, projectPath, history };
  return { found: !!project, segments: project?.segments.length, projectPath, history: history?.length ?? 0 };
})()
