import { z } from "zod";
import { MEMORY_CATEGORIES } from "./memory";
import { DATA_CATEGORIES } from "./model-provider";

/**
 * An architecture diagram of one project: components (folders or files of the project, or outside systems) in
 * groups, and the dependencies between them. A model proposes the components and names them; Buddy checks every
 * path against the file index and decides every arrow from the import graph, so an arrow is solid only when the code
 * shows it.
 */

/** What a component is, which decides how it is drawn. */
export const ARCHITECTURE_KINDS = ["component", "interface", "store", "queue", "external", "actor"] as const;
export type ArchitectureKind = (typeof ARCHITECTURE_KINDS)[number];

export const ARCHITECTURE_LIMITS = { groups: 8, nodes: 30, edges: 60, label: 60, description: 240, explanation: 1_500, instructions: 500 } as const;

/** A folder with at most this many code files is drawn by Buddy from its files when opened, without a model. */
export const FILE_VIEW_MAX = 12;

/** Ids are short lowercase words so they can be used as-is in Mermaid and in DOM ids. */
export const ARCHITECTURE_ID = /^[a-z][a-z0-9_]{0,39}$/;

export const ArchitectureGroupSchema = z.object({
  id: z.string().regex(ARCHITECTURE_ID),
  label: z.string().min(1).max(ARCHITECTURE_LIMITS.label),
  description: z.string().max(ARCHITECTURE_LIMITS.description).nullable(),
});
export type ArchitectureGroup = z.infer<typeof ArchitectureGroupSchema>;

export const ArchitectureNodeSchema = z.object({
  id: z.string().regex(ARCHITECTURE_ID),
  label: z.string().min(1).max(ARCHITECTURE_LIMITS.label),
  kind: z.enum(ARCHITECTURE_KINDS),
  description: z.string().max(ARCHITECTURE_LIMITS.description).nullable(),
  group: z.string().regex(ARCHITECTURE_ID).nullable(),
  /** The project folder or file this component is; null for outside systems and people. Checked against the index. */
  path: z.string().nullable(),
  pathKind: z.enum(["file", "folder"]).nullable(),
  /** Code files that belong to this component (files under its path that no more specific component claims). */
  files: z.number().int().nonnegative(),
  /** For an outside system: the packages the code imports it through. Checked against the import graph. */
  packages: z.array(z.string()),
  /** part: a component of this view; neighbour: a component of the level above that the opened folder imports or is imported by. */
  role: z.enum(["part", "neighbour"]),
  /** Whether it can be opened, and how its inside is made: by Buddy from the files, or by the model. Null when it has no inside. */
  inside: z.enum(["model", "buddy"]).nullable(),
});
export type ArchitectureNode = z.infer<typeof ArchitectureNodeSchema>;

/** One import behind an arrow: a project file and the project file or package it imports. */
export const ArchitectureEvidenceSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** True when `to` is a package rather than a project file. */
  package: z.boolean(),
});
export type ArchitectureEvidence = z.infer<typeof ArchitectureEvidenceSchema>;

export const ArchitectureEdgeSchema = z.object({
  from: z.string().regex(ARCHITECTURE_ID),
  to: z.string().regex(ARCHITECTURE_ID),
  label: z.string().max(ARCHITECTURE_LIMITS.label).nullable(),
  /** detected: the import graph shows it; inferred: only the model says so. Decided by Buddy, never by the model. */
  origin: z.enum(["detected", "inferred"]),
  /** True for a detected dependency the model left out, which Buddy added. */
  addedByBuddy: z.boolean(),
  /** How many imports show it (0 when inferred). */
  imports: z.number().int().nonnegative(),
  /** A few of those imports, to open and check. */
  evidence: z.array(ArchitectureEvidenceSchema),
});
export type ArchitectureEdge = z.infer<typeof ArchitectureEdgeSchema>;

export const ArchitectureDiagramSchema = z.object({
  id: z.string(),
  /** Null for the overview, otherwise the folder whose inside this is. */
  scope: z.string().nullable(),
  /** model: proposed by the configured model and checked by Buddy; buddy: drawn by Buddy from the files and imports alone. */
  madeBy: z.enum(["model", "buddy"]),
  createdAt: z.string().datetime(),
  /** Null when Buddy drew it without a model. */
  model: z.string().nullable(),
  /** What the developer asked for when generating, if anything. */
  instructions: z.string().nullable(),
  /** The model's short overview of the system. */
  explanation: z.string(),
  groups: z.array(ArchitectureGroupSchema),
  nodes: z.array(ArchitectureNodeSchema),
  edges: z.array(ArchitectureEdgeSchema),
  /** What Buddy changed in the model's proposal, in words (paths removed, arrows downgraded or added…). */
  adjustments: z.array(z.string()),
  /** How much of the code the components cover: code files (tests, examples and build output aside) and how many are in one. */
  coverage: z.object({ codeFiles: z.number().int().nonnegative(), inComponents: z.number().int().nonnegative() }),
  /** What was sent to make it, never the text itself; null when nothing was sent (Buddy drew it). */
  context: z.object({
    local: z.boolean(),
    /** Folders described to the model, and how many smaller ones didn't fit. */
    folders: z.number().int().nonnegative(),
    foldersLeftOut: z.number().int().nonnegative(),
    readme: z.boolean(),
    /** Whether exported names and package names were sent (they count as code excerpts). */
    codeNames: z.boolean(),
    withheld: z.array(z.enum(DATA_CATEGORIES)),
    /** Code files left out as secret-looking or excluded by the data controls. */
    excludedPaths: z.number().int().nonnegative(),
    attempts: z.number().int().positive(),
    ms: z.number().int().nonnegative(),
  }).nullable(),
  /** Why it may no longer match the code, or null while it does. */
  stale: z.string().nullable(),
});
export type ArchitectureDiagram = z.infer<typeof ArchitectureDiagramSchema>;

/** How many kept diagrams of one level the state lists. */
export const VIEWS_LISTED = 100;

/** One kept diagram of a level, as the picker lists it. */
export const ArchitectureViewSummarySchema = z.object({
  id: z.string(),
  createdAt: z.string().datetime(),
  madeBy: z.enum(["model", "buddy"]),
  model: z.string().nullable(),
  instructions: z.string().nullable(),
});
export type ArchitectureViewSummary = z.infer<typeof ArchitectureViewSummarySchema>;

export const ArchitectureStateSchema = z.object({
  /** Null for the overview, otherwise the folder whose inside is asked for. */
  scope: z.string().nullable(),
  /** The way here from the overview: the project (path null), then each component opened, ending with this one. Empty for the overview. */
  trail: z.array(z.object({ label: z.string(), path: z.string().nullable() })),
  diagram: ArchitectureDiagramSchema.nullable(),
  /** Set while a diagram is being made for the project. */
  generating: z.object({ startedAt: z.string().datetime() }).nullable(),
  /** Why the last attempt to make one failed, until the next attempt starts. */
  failure: z.object({ message: z.string(), at: z.string().datetime() }).nullable(),
  /** Why a diagram can't be made right now (AI reasoning off, code not analysed yet…), or null when it can. */
  blocked: z.string().nullable(),
  /** How a new view of this place would be made: by the model, or by Buddy from the files (a small folder). */
  drawnBy: z.enum(["model", "buddy"]),
  /** Every diagram kept for this level, newest first (at most VIEWS_LISTED); the first is the newest. */
  views: z.array(ArchitectureViewSummarySchema),
});
export type ArchitectureState = z.infer<typeof ArchitectureStateSchema>;

/** A project folder, as the file index writes it. */
const ScopePathSchema = z.string().min(1).max(1024);

/** Which view to read: the overview, or the inside of a folder. */
export const ArchitectureLevelQuerySchema = z.object({ path: ScopePathSchema.optional() }).strict();

/** The same, with `view` to show an older kept diagram of the level instead of the newest. */
export const ArchitectureQuerySchema = z.object({ path: ScopePathSchema.optional(), view: z.string().min(1).max(64).optional() }).strict();
export type ArchitectureQuery = z.infer<typeof ArchitectureQuerySchema>;

export const ViewIdParamsSchema = z.object({ id: z.string().min(1), viewId: z.string().min(1).max(64) });

// ---- Comparing two kept diagrams ---------------------------------------------------------------------------------

export const CompareQuerySchema = z.object({ from: z.string().min(1).max(64), to: z.string().min(1).max(64) }).strict();

const ComparedEdgeSchema = z.object({ from: z.string(), to: z.string() });

/**
 * What changed from an older diagram of a level (`from`) to another (`to`). Components are matched by path, pathless
 * ones by label (ignoring case); dependencies only when the import graph showed them. Ids are those of `to`, except
 * removed components, whose ids are prefixed "gone:" so they can't clash.
 */
export const ArchitectureComparisonSchema = z.object({
  from: ArchitectureViewSummarySchema,
  to: ArchitectureViewSummarySchema,
  added: z.array(z.string()),
  removed: z.array(ArchitectureNodeSchema.extend({ id: z.string() })),
  renamed: z.array(z.object({ id: z.string(), before: z.string() })),
  gained: z.array(ComparedEdgeSchema),
  lost: z.array(ComparedEdgeSchema),
});
export type ArchitectureComparison = z.infer<typeof ArchitectureComparisonSchema>;

// ---- Tracing a flow ----------------------------------------------------------------------------------------------

export const TRACE_LIMITS = { question: 300, steps: 12, what: 200, cannotTell: 300 } as const;

/**
 * One step of a traced flow between two components of the diagram (the same one for a step inside it). The words are
 * the model's; the origin is Buddy's, from the import graph: detected when `from` imports `to`; inside for a step within
 * one component; otherwise inferred, with `reverse` set when the code shows `to` importing `from` instead (then
 * `imports` and `evidence` are those of the other direction).
 */
export const TraceStepSchema = z.object({
  from: z.string(),
  to: z.string(),
  what: z.string().max(TRACE_LIMITS.what),
  origin: z.enum(["detected", "inferred", "inside"]),
  reverse: z.boolean(),
  imports: z.number().int().nonnegative(),
  evidence: z.array(ArchitectureEvidenceSchema),
});
export type TraceStep = z.infer<typeof TraceStepSchema>;

export const ArchitectureTraceSchema = z.object({
  id: z.string(),
  viewId: z.string(),
  /** As asked, with anything secret-looking blanked. */
  question: z.string(),
  createdAt: z.string().datetime(),
  model: z.string(),
  steps: z.array(TraceStepSchema),
  /** Steps left out because they named something that isn't a component of the diagram, in words. */
  dropped: z.array(z.string()),
  /** The model's own words on what the diagram can't show about the question. */
  cannotTell: z.string().nullable(),
  /** Why the steps may no longer fit: a newer diagram, or a diagram that is out of date; null when they do. */
  stale: z.string().nullable(),
  /** What was sent: counts only, never the text. */
  context: z.object({ local: z.boolean(), components: z.number().int().nonnegative(), withheld: z.number().int().nonnegative(), attempts: z.number().int().nonnegative() }),
});
export type ArchitectureTrace = z.infer<typeof ArchitectureTraceSchema>;

export const TraceStateSchema = z.object({
  /** Flows traced on this diagram, newest first. */
  traces: z.array(ArchitectureTraceSchema),
  /** Set while a flow is being traced on this diagram. */
  generating: z.object({ startedAt: z.string().datetime(), question: z.string() }).nullable(),
  /** Why the last attempt on this diagram failed, until the next one starts. */
  failure: z.object({ message: z.string(), at: z.string().datetime() }).nullable(),
  /** Why a flow can't be traced on this diagram right now, or null when it can. */
  blocked: z.string().nullable(),
});
export type TraceState = z.infer<typeof TraceStateSchema>;

export const TraceQuestionSchema = z.object({ question: z.string().trim().min(1).max(TRACE_LIMITS.question) }).strict();
export const TraceIdParamsSchema = z.object({ id: z.string().min(1), traceId: z.string().min(1).max(64) });

export const GenerateArchitectureSchema = z
  .object({ path: ScopePathSchema.optional(), instructions: z.string().trim().max(ARCHITECTURE_LIMITS.instructions).optional() })
  .strict();
export type GenerateArchitecture = z.infer<typeof GenerateArchitectureSchema>;

// ---- Component profile ------------------------------------------------------------------------------------------

/** How long each list in a profile may be; `more` says how many each one left out. */
export const PROFILE_LIMITS = { keyFiles: 5, entryPoints: 5, exports: 12, packages: 8, tests: 8, notes: 8 } as const;

const count = z.number().int().nonnegative();

/**
 * What Buddy knows about one folder or file of the project, computed from the file index, the code analysis, History
 * and Memory (never by a model). Entry points and tests linked by name are inferred, and say so where shown.
 */
export const ComponentProfileSchema = z.object({
  path: z.string(),
  kind: z.enum(["file", "folder"]),
  /** Code files that are part of how the system works: not tests, examples or build output. */
  codeFiles: count,
  lines: count,
  /** Most code first. */
  languages: z.array(z.string()),
  /** The files other parts of the project import most, with how many files outside the component import each. */
  keyFiles: z.array(z.object({ path: z.string(), importedBy: count })),
  /** Likely entry points: code files no other project code imports (inferred from the imports). */
  entryPoints: z.array(z.object({ path: z.string(), reason: z.string() })),
  /** Names the key files export. */
  exports: z.array(z.string()),
  /** Outside packages its code imports, with how many of its files import each. */
  packages: z.array(z.object({ name: z.string(), files: count })),
  /** Test files inside it, and test files elsewhere named after one of its files (inferred). */
  tests: z.object({ inside: count, linked: count, paths: z.array(z.string()) }),
  /** Commits touching it in the last 30 days, and the latest at all; only once History has been collected. */
  recent: z.object({ collected: z.boolean(), commits30d: count, lastAt: z.string().datetime().nullable() }),
  /** Memory notes about its files that aren't archived, with whether the developer has reviewed them. */
  notes: z.array(z.object({ id: z.string(), title: z.string(), category: z.enum(MEMORY_CATEGORIES), status: z.enum(["active", "outdated"]), reviewed: z.boolean() })),
  more: z.object({ keyFiles: count, entryPoints: count, exports: count, packages: count, tests: count, notes: count }),
});
export type ComponentProfile = z.infer<typeof ComponentProfileSchema>;

export const ComponentProfileQuerySchema = z.object({ path: ScopePathSchema }).strict();

// ---- Mermaid ---------------------------------------------------------------------------------------------------

/**
 * Text that is safe inside a quoted Mermaid label: every character Mermaid gives a meaning to becomes an entity, so
 * a label can never close its quotes, start a directive or add a link.
 */
export function escapeMermaidText(text: string): string {
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  const out = flat.replace(/[&#<>"`\\|[\]{}()]/g, (ch) => `&#${ch.charCodeAt(0)};`);
  return out || "Unnamed";
}

const SHAPES: Record<ArchitectureKind, [string, string]> = {
  component: ['["', '"]'],
  interface: ['(["', '"])'],
  store: ['[("', '")]'],
  queue: ['[["', '"]]'],
  external: ['{{"', '"}}'],
  actor: ['(("', '"))'],
};

/**
 * The diagram as Mermaid flowchart source, written by code (never by the model): groups become subgraphs, detected
 * arrows are solid, inferred ones dashed. No click links: a project path means nothing outside this computer.
 */
export function toMermaid(d: Pick<ArchitectureDiagram, "groups" | "nodes" | "edges" | "createdAt" | "model">, projectName: string): string {
  const how = d.model === null ? "from the files and the imports between them" : `with ${d.model.replace(/[\r\n]+/g, " ")}`;
  const lines = [
    `%% Architecture of ${projectName.replace(/[\r\n]+/g, " ")}, made by Buddy on ${d.createdAt.slice(0, 10)} ${how}.`,
    "%% Solid arrows are imports found in the code; dashed ones are inferred and not shown in the code.",
    "flowchart TD",
  ];
  const node = (n: ArchitectureNode, indent: string) => {
    const [open, close] = SHAPES[n.kind];
    return `${indent}n_${n.id}${open}${escapeMermaidText(n.label)}${close}`;
  };
  const groupIds = new Set(d.groups.map((g) => g.id));
  for (const g of d.groups) {
    const members = d.nodes.filter((n) => n.group === g.id);
    if (members.length === 0) continue;
    lines.push(`  subgraph g_${g.id}["${escapeMermaidText(g.label)}"]`);
    for (const n of members) lines.push(node(n, "    "));
    lines.push("  end");
  }
  for (const n of d.nodes) if (n.group === null || !groupIds.has(n.group)) lines.push(node(n, "  "));
  for (const e of d.edges) {
    const arrow = e.origin === "detected" ? "-->" : "-.->";
    lines.push(`  n_${e.from} ${arrow}${e.label ? `|"${escapeMermaidText(e.label)}"|` : ""} n_${e.to}`);
  }
  // neighbours stand for components of the level above, so they are drawn like outside systems
  const external = d.nodes.filter((n) => n.kind === "external" || n.role === "neighbour").map((n) => `n_${n.id}`);
  if (external.length > 0) {
    lines.push("  classDef outside stroke-dasharray: 4 3");
    lines.push(`  class ${external.join(",")} outside`);
  }
  return `${lines.join("\n")}\n`;
}
