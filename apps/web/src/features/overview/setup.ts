import type { AnalysisStatus, IndexRun } from "@buddy/shared";
import { formatNumber, plural } from "@/lib/format";

export type StepState = "done" | "running" | "todo" | "failed";

/** One of the two things Buddy does to a project before the Overview can say much about it. */
export interface ReadingStep {
  key: "files" | "code";
  title: string;
  state: StepState;
  detail: string;
  action: { kind: "index"; label: string } | null;
}

export interface ReadingInput {
  run: IndexRun | null;
  /** Files in the index once a run has finished. */
  fileCount: number;
  analysis: AnalysisStatus | null;
}

function files({ run, fileCount }: ReadingInput): ReadingStep {
  const base = { key: "files" as const, title: "Reading the files" };
  if (!run) return { ...base, state: "todo", detail: "Buddy lists the files, detects languages and counts lines. It never stores their contents.", action: { kind: "index", label: "Index this project" } };
  if (run.status === "running") {
    const counted = run.phase === "scanning" && run.filesTotal !== null;
    return { ...base, state: "running", detail: counted ? `${formatNumber(run.filesProcessed)} of ${formatNumber(run.filesTotal!)} so far. Secret-looking files are skipped and only counted.` : "Finding the project's files.", action: null };
  }
  if (run.status === "failed") return { ...base, state: "failed", detail: run.error ?? "Indexing didn't finish.", action: { kind: "index", label: "Try again" } };
  const secrets = run.excludedSecrets > 0 ? ` ${plural(run.excludedSecrets, "secret-looking file")} ${run.excludedSecrets === 1 ? "was" : "were"} skipped and never read.` : "";
  return { ...base, state: "done", detail: `${plural(fileCount, "file")}.${secrets}`, action: null };
}

function code({ run, analysis }: ReadingInput): ReadingStep {
  const base = { key: "code" as const, title: "Reading the code", action: null };
  // the code is read from the index: with no index there is nothing it could have read
  if (!analysis || !run) return { ...base, state: "todo", detail: "Imports and symbols, for Changes and the map. Starts when the files are read." };
  if (analysis.status === "running")
    return { ...base, state: "running", detail: analysis.phase === "linking" ? "Linking the imports it found." : `${formatNumber(analysis.filesParsed)} of ${formatNumber(analysis.filesTotal)} source files read.` };
  if (analysis.status === "failed") return { ...base, state: "failed", detail: analysis.error ?? "Reading the code didn't finish." };
  if (analysis.filesTotal === 0) return { ...base, state: "done", detail: "No TypeScript, JavaScript or Python files to read." };
  return { ...base, state: "done", detail: `${plural(analysis.filesTotal, "source file")} read for imports and symbols.` };
}

/** Indexing, in the order it happens: the files, then the code in them. */
export function readingSteps(input: ReadingInput): ReadingStep[] {
  return [files(input), code(input)];
}

/** Whether the project has been read: from then on the Overview stops showing the steps. */
export function isRead(steps: ReadingStep[]): boolean {
  return steps.every((s) => s.state === "done");
}

export interface DiagramNote {
  title: string;
  detail: string;
  action: { label: string; to: string } | null;
  tone: "quiet" | "danger";
}

/**
 * What to say where the map would be when there is none. A map is an enhancement a model makes on request, so its
 * absence is stated plainly as optional, never as an unfinished step.
 */
export function diagramNote(a: { generating: boolean; failure: string | null; blocked: string | null }): DiagramNote {
  if (a.generating) return { title: "A model is drawing the architecture map", detail: "It appears here when it's done. A local model can take minutes.", action: null, tone: "quiet" };
  if (a.failure) return { title: "The last attempt to draw the map failed", detail: a.failure, action: { label: "Try again", to: "/codebase" }, tone: "danger" };
  if (a.blocked) return { title: "No architecture map yet", detail: `Optional. ${a.blocked}`, action: { label: "See how", to: "/codebase" }, tone: "quiet" };
  return { title: "No architecture map yet", detail: "Optional. A model you set up can draw one from the index; the rest of the Overview doesn't need it.", action: { label: "Make one", to: "/codebase" }, tone: "quiet" };
}
