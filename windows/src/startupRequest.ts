import type { NewProjectOptions, ProjectSummary } from "./ProjectHub";

export type StartupRequest =
  | { kind: "open"; project: ProjectSummary }
  | { kind: "create"; options: NewProjectOptions }
  | { kind: "browse"; directory: string }
  | { kind: "temporary" }
  | { kind: "resume" };
