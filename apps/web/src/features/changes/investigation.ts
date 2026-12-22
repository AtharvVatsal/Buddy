import type { AffectedFile, ArchitectureDiagram, ArchitectureNode, ChangeAnalysis, ChangedFile, RiskAssessment, RiskFactor } from "@buddy/shared";

/** A letter for the rail and a word for every reader: colour never carries a status alone. */
export const STATUS_MARK: Record<ChangedFile["status"], { letter: string; word: string }> = {
  modified: { letter: "M", word: "Modified" },
  added: { letter: "A", word: "Added" },
  untracked: { letter: "U", word: "New, not tracked by Git yet" },
  deleted: { letter: "D", word: "Deleted" },
  renamed: { letter: "R", word: "Renamed" },
};

export type Zone = RiskAssessment["level"];

/** The server's zones (`risk.ts`): low below 25, moderate 25–54, high 55 and up. */
export const ZONES: { zone: Zone; word: string; from: number; to: number }[] = [
  { zone: "low", word: "Low", from: 0, to: 25 },
  { zone: "moderate", word: "Moderate", from: 25, to: 55 },
  { zone: "high", word: "High", from: 55, to: 100 },
];

export const zoneOf = (score: number): Zone => (score < 25 ? "low" : score < 55 ? "moderate" : "high");

/** What the rules could add together, from the factors the server sent; the score itself stops at 100. */
export const limitsTotal = (risk: RiskAssessment) => risk.factors.reduce((sum, f) => sum + f.max, 0);

/**
 * Whether the dependencies can be trusted for this change. Stale is the server's own test: a changed file was modified
 * after the code analysis finished. Only the newest change time is known, so it is for the change as a whole.
 */
export function analysisState(c: ChangeAnalysis): "missing" | "stale" | "current" {
  if (c.analysisCompletedAt === null) return "missing";
  if (c.testEvidence.changedAt !== null && Date.parse(c.testEvidence.changedAt) > Date.parse(c.analysisCompletedAt)) return "stale";
  return "current";
}

export interface FileFacts {
  file: ChangedFile | undefined;
  /** Files reached through this one: the analysis lists each dependent under the nearest changed file only. */
  direct: AffectedFile[];
  further: AffectedFile[];
  tests: ChangeAnalysis["relatedTests"];
  notes: ChangeAnalysis["memories"];
  decisions: ChangeAnalysis["decisionChecks"];
  /** Scoring rules whose evidence names this file, with only those lines of evidence. */
  namedBy: (RiskFactor & { evidence: string[] })[];
  /** Scoring rules that scored but cut their evidence short ("and N more"), so this file may count without being named. */
  capped: RiskFactor[];
}

// A path is named when it stands on its own: followed by the end, a space, a comma or a bracket ("src/a.ts (auth)").
const names = (line: string, path: string) => {
  let at = line.indexOf(path);
  while (at !== -1) {
    const before = at === 0 ? " " : line[at - 1]!;
    const after = line[at + path.length] ?? " ";
    if (/[\s,:(]/.test(before) && /[\s,)]/.test(after)) return true;
    at = line.indexOf(path, at + 1);
  }
  return false;
};

export function fileFacts(c: ChangeAnalysis, path: string): FileFacts {
  const reached = c.affected.filter((a) => a.via === path);
  const factors = c.risk?.factors.filter((f) => f.points > 0) ?? [];
  const namedBy = factors.map((f) => ({ ...f, evidence: f.evidence.filter((line) => names(line, path)) })).filter((f) => f.evidence.length > 0);
  return {
    file: c.changed.find((f) => f.path === path),
    direct: reached.filter((a) => a.distance === 1),
    further: reached.filter((a) => a.distance > 1),
    tests: c.relatedTests.filter((t) => t.forFile === path),
    notes: c.memories.filter((m) => m.path === path),
    decisions: c.decisionChecks.filter((d) => d.paths.includes(path)),
    namedBy,
    capped: factors.filter((f) => !namedBy.some((n) => n.id === f.id) && f.evidence.some((line) => /\band \d+ more\b/.test(line))),
  };
}

export interface Placement {
  node: ArchitectureNode;
  /** Components with an arrow into this one, and whether the imports show it or only the model says so. */
  usedBy: { label: string; origin: "detected" | "inferred" }[];
}

/**
 * The component a file belongs to on the map: the one whose path holds it most specifically (the map's own rule,
 * "files under its path that no more specific component claims"). Null when no component's path holds it.
 */
export function componentOf(diagram: ArchitectureDiagram, path: string): Placement | null {
  let best: ArchitectureNode | null = null;
  for (const n of diagram.nodes) {
    if (n.role !== "part" || n.path === null) continue;
    const holds = n.path === path || (n.pathKind !== "file" && path.startsWith(`${n.path.replace(/\/$/, "")}/`));
    if (holds && (best === null || n.path.length > (best.path ?? "").length)) best = n;
  }
  if (!best) return null;
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const usedBy = diagram.edges
    .filter((e) => e.to === best.id)
    .map((e) => ({ label: byId.get(e.from)?.label ?? e.from, origin: e.origin }));
  return { node: best, usedBy };
}

/** The folder a file lives in, for the Codebase structure view (which opens folders, not files). */
export const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
