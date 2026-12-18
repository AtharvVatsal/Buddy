import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { architectureViews, fileImports, files, fileSymbols, type ArchitectureViewRow, type BuddyDb } from "@buddy/database";
import { FILE_VIEW_MAX, VIEWS_LISTED, type ArchitectureComparison, type ArchitectureViewSummary, type AnalysisStatus, type ArchitectureDiagram, type ComponentProfile, type ArchitectureEdge, type ArchitectureGroup, type ArchitectureNode, type ArchitectureState, type DataControls } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { isSecretPath } from "../indexing/exclusions";
import { estimateTokens } from "../intelligence/context-evidence";
import type { DataControlsService } from "../intelligence/data-controls";
import type { ModelSettingsService } from "../intelligence/model-settings";
import { endpointLocality, ProviderError, type ChatMessage } from "../intelligence/openai-compatible";
import { matchesExclusion, outboundPolicy } from "../intelligence/outbound";
import { redact } from "../intelligence/redaction";
import { readmeDraft } from "../projects/readme";
import { checkProposal, staleness, type Basis, type CodeFacts } from "./check";
import { compareViews } from "./compare";
import { codeUnder, fileView, insideOf, neighbours } from "./levels";
import { componentProfile } from "./profile";
import { buildOutline, isArchitectureFile } from "./outline";
import { isStandardLibrary } from "./stdlib";
import { askedLimits, buildPrompt, fittedPrompt, PROMPT_VERSION } from "./prompt";
import { PROPOSAL_JSON_SCHEMA, readProposal } from "./proposal";

/** Room kept for the answer: at most this many tokens and at most half the window. */
const ANSWER_TOKENS = 2_500;
/** Room kept for the note that goes with a retry. */
const RETRY_NOTE_TOKENS = 120;
const MAX_ATTEMPTS = 3;

export interface ArchitectureDeps {
  db: BuddyDb;
  models: ModelSettingsService;
  dataControls: DataControlsService;
  rootOf: (projectId: string) => string;
  /** The project's name, which heads the trail back from a level. */
  nameOf: (projectId: string) => Promise<string>;
  analysis: (projectId: string) => AnalysisStatus | null;
  /** Whether an endpoint is on this machine; tests replace it. */
  locality?: (endpoint: string) => Promise<{ local: boolean }>;
  /** Sizes, timings, model and outcome of each request: never what was sent or received. */
  log?: (entry: Record<string, unknown>) => void;
  /** A failure that isn't the model's or the settings' (a bug): the developer sees a short message, the log the rest. */
  onError?: (projectId: string, err: unknown) => void;
  clock?: () => number;
}

type Graph = { groups: ArchitectureGroup[]; nodes: ArchitectureNode[]; edges: ArchitectureEdge[] };

type Facts = CodeFacts & {
  /** Code files the data controls or the secret rules leave out. */
  excluded: string[];
  all: { path: string; language: string | null; isTest: boolean }[];
};

/** The code inside one folder: what its view is made from and checked against. */
function factsInside(facts: Facts, scope: string): Facts {
  const inside = (path: string) => path.startsWith(`${scope}/`);
  return {
    ...facts,
    files: facts.files.filter(inside),
    imports: facts.imports.filter((i) => inside(i.from) && inside(i.to)),
    packages: facts.packages.filter((p) => inside(p.from)),
    all: facts.all.filter((f) => inside(f.path)),
    excluded: facts.excluded.filter(inside),
    scope,
  };
}

const GONE_VIEW = "That diagram isn't kept any more.";

const summary = (v: Pick<ArchitectureViewRow, "id" | "createdAt" | "madeBy" | "model" | "instructions">): ArchitectureViewSummary => ({
  id: v.id,
  createdAt: new Date(v.createdAt).toISOString(),
  madeBy: v.madeBy,
  model: v.model,
  instructions: v.instructions,
});

/** Failures are kept per view: the overview's and each folder's. */
const failureKey = (projectId: string, scope: string | null) => `${projectId}\0${scope ?? ""}`;

/** Whether a path may be shown or sent under a project's data controls, whatever the endpoint. */
const pathFilter = (controls: DataControls) => (path: string) => !isSecretPath(path) && !matchesExclusion(path, controls.excludedPaths);

/**
 * Architecture diagrams: a model proposes components and arrows from Buddy's own description of the code, and Buddy
 * checks every path and arrow against the file index and the import graph before storing it. One generation runs at
 * a time per project, in the background; the last good diagram stays until a new one has been made.
 */
export class ArchitectureService {
  /** The model request running for each project (one at a time, for the overview or a folder). */
  private readonly active = new Map<string, { scope: string | null; startedAt: number; abort: AbortController; done: Promise<void> }>();
  private readonly failures = new Map<string, { message: string; at: number }>();

  constructor(private readonly deps: ArchitectureDeps) {}

  private now(): number {
    return (this.deps.clock ?? Date.now)();
  }

  /**
   * The overview (scope null) or the inside of a folder: its newest view, or the kept view asked for, checked against
   * the code as it is now.
   */
  async state(projectId: string, scope: string | null = null, viewId: string | null = null): Promise<ArchitectureState> {
    const allowed = pathFilter(this.deps.dataControls.get(projectId));
    const facts = this.facts(projectId, allowed);
    const at = scope === null ? null : this.scopeOf(projectId, scope, facts, allowed);
    const row = viewId === null ? this.newest(projectId, at ?? "") : this.viewRow(projectId, viewId);
    if (row && row.scope !== (at ?? "")) throw AppError.notFound(GONE_VIEW);
    const active = this.active.get(projectId);
    const failure = this.failures.get(failureKey(projectId, at));
    const { trail, parent } = at === null ? { trail: [], parent: null } : await this.trail(projectId, at);
    return {
      scope: at,
      trail,
      diagram: row ? this.read(row, at, facts, parent) : null,
      generating: active && active.scope === at ? { startedAt: new Date(active.startedAt).toISOString() } : null,
      failure: failure ? { message: failure.message, at: new Date(failure.at).toISOString() } : null,
      blocked: await this.blocked(projectId, at === null ? null : { scope: at, facts }),
      drawnBy: at !== null && codeUnder(at, facts).length <= FILE_VIEW_MAX ? "buddy" : "model",
      views: this.views(projectId, at ?? ""),
    };
  }

  /** A kept view of the project, by id. */
  viewRow(projectId: string, viewId: string): ArchitectureViewRow {
    const row = this.deps.db
      .select()
      .from(architectureViews)
      .where(and(eq(architectureViews.projectId, projectId), eq(architectureViews.id, viewId)))
      .get();
    if (!row) throw AppError.notFound(GONE_VIEW);
    return row;
  }

  /** Deletes a kept view; the level then shows the one before it, if any. */
  removeView(projectId: string, viewId: string): void {
    this.viewRow(projectId, viewId);
    this.deps.db.delete(architectureViews).where(and(eq(architectureViews.projectId, projectId), eq(architectureViews.id, viewId))).run();
  }

  /** What changed from one kept view of a level to another, from the graphs as they were stored. */
  compare(projectId: string, fromId: string, toId: string): ArchitectureComparison {
    if (fromId === toId) throw AppError.validation("Pick two different diagrams to compare.");
    const from = this.viewRow(projectId, fromId);
    const to = this.viewRow(projectId, toId);
    if (from.scope !== to.scope) throw AppError.conflict("Only diagrams of the same level can be compared.");
    const graph = (row: ArchitectureViewRow) => JSON.parse(row.graph) as Graph;
    return { from: summary(from), to: summary(to), ...compareViews(graph(from), graph(to)) };
  }

  /** Every view kept for one level, newest first. */
  private views(projectId: string, scope: string): ArchitectureViewSummary[] {
    return this.deps.db
      .select({ id: architectureViews.id, createdAt: architectureViews.createdAt, madeBy: architectureViews.madeBy, model: architectureViews.model, instructions: architectureViews.instructions })
      .from(architectureViews)
      .where(and(eq(architectureViews.projectId, projectId), eq(architectureViews.scope, scope)))
      .orderBy(desc(architectureViews.createdAt), desc(sql`rowid`))
      .limit(VIEWS_LISTED)
      .all()
      .map(summary);
  }

  /**
   * A folder asked for, as the index writes it (an agent's trailing slash or backslashes are fine). Not found unless
   * the data controls allow it and it holds code now or has a view stored, so nothing outside the project is touched.
   */
  private scopeOf(projectId: string, raw: string, facts: CodeFacts, allowed: (path: string) => boolean): string {
    const scope = raw.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
    const known = scope !== "" && allowed(`${scope}/`) && (codeUnder(scope, facts).length > 0 || this.newest(projectId, scope) !== undefined);
    if (!known) throw AppError.notFound(`"${raw}" isn't a folder of this project that holds code.`);
    return scope;
  }

  /**
   * Why a view can't be made now, from what is cheap to know; the data controls are checked when one is asked for. A
   * small folder is drawn by Buddy alone, so it needs the code analysis but not AI reasoning.
   */
  private async blocked(projectId: string, level: { scope: string; facts: CodeFacts } | null): Promise<string | null> {
    if (level !== null) {
      const count = codeUnder(level.scope, level.facts).length;
      if (count === 0) return `"${level.scope}" is no longer in the project, so there is nothing to draw.`;
      if (count <= FILE_VIEW_MAX) return this.analysisBlocked(projectId);
    }
    const settings = await this.deps.models.get();
    if (!settings.enabled || !settings.endpoint || !settings.model) return "AI reasoning is switched off. Switch it on in Settings to make an architecture diagram.";
    return this.analysisBlocked(projectId);
  }

  private analysisBlocked(projectId: string): string | null {
    const analysis = this.deps.analysis(projectId);
    if (!analysis) return "The code hasn't been analysed yet. The diagram is made from the analysis: run it from the Codebase page.";
    if (analysis.status === "running") return "The code is being analysed. The diagram is made from the analysis, so it can be made once that finishes.";
    if (analysis.status === "failed") return `The code analysis failed${analysis.error ? `: ${analysis.error}` : ""}. Run it again from the Codebase page.`;
    return null;
  }

  /**
   * Makes a view of the overview (scope null) or of a folder. A small folder is drawn by Buddy at once (`background`
   * false). Otherwise what would make it fail at once (AI off, nothing may be sent) is answered now; the model's work
   * happens in the background, and `state` says how it went.
   */
  async start(projectId: string, opts: { scope: string | null; instructions: string | null }): Promise<{ state: ArchitectureState; background: boolean }> {
    let scope: string | null = null;
    if (opts.scope !== null) {
      const allowed = pathFilter(this.deps.dataControls.get(projectId));
      const facts = this.facts(projectId, allowed);
      scope = this.scopeOf(projectId, opts.scope, facts, allowed);
      const count = codeUnder(scope, facts).length;
      if (count === 0) throw AppError.conflict(`"${scope}" is no longer in the project, so there is nothing to draw.`);
      if (count <= FILE_VIEW_MAX) {
        const why = this.analysisBlocked(projectId);
        if (why) throw AppError.conflict(why);
        this.drawFiles(projectId, scope, facts);
        return { state: await this.state(projectId, scope), background: false };
      }
    }
    if (this.active.has(projectId)) throw AppError.conflict("A diagram is already being made for this project.");
    const why = await this.blocked(projectId, null);
    if (why) throw AppError.conflict(why);
    const instructions = opts.instructions;
    const settings = await this.deps.models.get();
    const { local } = await (this.deps.locality ?? endpointLocality)(settings.endpoint!);
    const policy = outboundPolicy(this.deps.dataControls.get(projectId), local);
    if (!policy.allows("filePaths")) {
      throw AppError.conflict(`An architecture diagram is made from the project's folder names, and file paths are switched off for ${local ? "local" : "cloud"} endpoints. Switch them on in the project's data controls.`);
    }

    const abort = new AbortController();
    this.failures.delete(failureKey(projectId, scope));
    const entry = { scope, startedAt: this.now(), abort, done: Promise.resolve() };
    this.active.set(projectId, entry);
    // stored and sent as the question to an answer is: with anything secret-looking blanked
    const asked = instructions ? redact(instructions).text : null;
    entry.done = this.generate(projectId, scope, asked, local, abort.signal)
      .catch((err) => {
        if (abort.signal.aborted) return;
        const known = err instanceof AppError;
        if (!known) this.deps.onError?.(projectId, err);
        this.failures.set(failureKey(projectId, scope), { message: known ? err.message : "Making the diagram failed unexpectedly. The server log has the details.", at: this.now() });
      })
      .finally(() => this.active.delete(projectId));
    return { state: await this.state(projectId, scope), background: true };
  }

  /** Draws a small folder from its files and stores it as the folder's newest view. */
  private drawFiles(projectId: string, scope: string, facts: CodeFacts): void {
    const view = fileView(scope, facts, this.exportedNames(projectId, new Set(codeUnder(scope, facts))));
    this.deps.db
      .insert(architectureViews)
      .values({
        id: randomUUID(),
        projectId,
        scope,
        madeBy: "buddy",
        createdAt: this.now(),
        model: null,
        promptVersion: null,
        instructions: null,
        explanation: view.explanation,
        graph: JSON.stringify({ groups: view.groups, nodes: view.nodes, edges: view.edges } satisfies Graph),
        adjustments: JSON.stringify(view.adjustments),
        coverage: JSON.stringify(view.coverage),
        context: null,
        basis: JSON.stringify(view.basis),
      })
      .run();
  }

  /** The names files export at their top level, for the files given. */
  private exportedNames(projectId: string, code: Set<string>): { path: string; name: string }[] {
    return this.deps.db
      .select({ path: fileSymbols.path, name: fileSymbols.name })
      .from(fileSymbols)
      .where(and(eq(fileSymbols.projectId, projectId), eq(fileSymbols.exported, true), isNull(fileSymbols.container)))
      .all()
      .filter((s) => code.has(s.path));
  }

  /**
   * The way back from a folder to the overview: the components opened to reach it, each named as the view above it
   * names it. Where a stored view no longer has the next component, the folder is named by its last segment. Also
   * gives the components of the deepest view found, whose components the folder's neighbours stand for.
   */
  private async trail(projectId: string, scope: string): Promise<{ trail: ArchitectureState["trail"]; parent: ArchitectureNode[] | null }> {
    const trail: ArchitectureState["trail"] = [{ label: await this.deps.nameOf(projectId), path: null }];
    let parent: ArchitectureNode[] | null = null;
    let level = "";
    for (;;) {
      const row = this.newest(projectId, level);
      if (!row) break;
      const nodes = (JSON.parse(row.graph) as Graph).nodes.filter((n) => (n.role ?? "part") === "part");
      parent = nodes;
      let next: ArchitectureNode | null = null;
      for (const n of nodes) {
        if (n.pathKind !== "folder" || n.path === null || n.path === level) continue;
        if (level !== "" && !n.path.startsWith(`${level}/`)) continue;
        if (n.path !== scope && !scope.startsWith(`${n.path}/`)) continue;
        if (next === null || n.path.length > next.path!.length) next = n;
      }
      if (next === null) break;
      trail.push({ label: next.label, path: next.path });
      if (next.path === scope) return { trail, parent };
      level = next.path!;
    }
    trail.push({ label: scope.slice(scope.lastIndexOf("/") + 1), path: scope });
    return { trail, parent };
  }

  private newest(projectId: string, scope: string): ArchitectureViewRow | undefined {
    return this.deps.db
      .select()
      .from(architectureViews)
      .where(and(eq(architectureViews.projectId, projectId), eq(architectureViews.scope, scope)))
      .orderBy(desc(architectureViews.createdAt), desc(sql`rowid`))
      .get();
  }

  /** What Buddy knows about one folder or file, from what is stored: nothing is sent to a model. */
  profile(projectId: string, path: string): ComponentProfile {
    return componentProfile(this.deps.db, projectId, path, this.now());
  }

  /** Resolves when the project's current generation, if any, has finished. */
  async settled(projectId: string): Promise<void> {
    await this.active.get(projectId)?.done;
  }

  async shutdown(): Promise<void> {
    for (const a of this.active.values()) a.abort.abort();
    await Promise.all([...this.active.values()].map((a) => a.done));
  }

  /** The code as the diagram sees it, without what the data controls keep back. */
  private facts(projectId: string, allowed: (path: string) => boolean): Facts {
    const { db } = this.deps;
    const rows = db.select({ path: files.path, kind: files.kind, language: files.language, isTest: files.isTest }).from(files).where(eq(files.projectId, projectId)).all();
    const all: { path: string; language: string | null; isTest: boolean }[] = [];
    const indexed: string[] = [];
    const excluded: string[] = [];
    for (const r of rows) {
      const f = { path: r.path, language: r.kind === "code" ? r.language : null, isTest: r.isTest };
      if (!allowed(r.path)) {
        if (isArchitectureFile(f)) excluded.push(r.path);
        continue;
      }
      indexed.push(r.path);
      all.push(f);
    }
    const code = new Set(all.filter(isArchitectureFile).map((f) => f.path));
    const imports = db
      .select({ from: fileImports.fromPath, to: fileImports.toPath })
      .from(fileImports)
      .where(and(eq(fileImports.projectId, projectId), isNotNull(fileImports.toPath)))
      .all()
      .filter((i): i is { from: string; to: string } => code.has(i.from) && i.to !== null && code.has(i.to));
    const packages = db
      .all<{ from: string; name: string }>(
        sql`select distinct from_path as "from", package_name as name from file_imports
            where project_id = ${projectId} and package_name is not null and to_path is null and package_name not like 'node:%'`,
      )
      .filter((p) => code.has(p.from) && !isStandardLibrary(p.from, p.name));
    return { indexed, files: [...code], imports, packages, pathAllowed: allowed, excluded, all };
  }

  private async generate(projectId: string, scope: string | null, instructions: string | null, local: boolean, signal: AbortSignal): Promise<void> {
    const { db, models } = this.deps;
    const settings = await models.get();
    const controls = this.deps.dataControls.get(projectId);
    const policy = outboundPolicy(controls, local);
    let mode = settings.outputMode;
    if (!mode) {
      const check = await models.check();
      if (!check.outputMode) throw AppError.conflict(`The model endpoint can't be used yet: ${check.problems.join(" ")}`);
      mode = check.outputMode;
    }

    const all = this.facts(projectId, pathFilter(controls));
    const facts = scope === null ? all : factsInside(all, scope);
    if (facts.files.length === 0) {
      throw AppError.conflict(`${scope === null ? "The project has" : `"${scope}" has`} no analysed code outside tests, examples and build output, so there is nothing to draw.`);
    }
    const exported = this.exportedNames(projectId, new Set(facts.files));
    const input = { files: facts.all, imports: facts.imports, packages: facts.packages, exported };
    // read here either way, so a README the data controls keep back is reported as withheld; buildPrompt decides what
    // goes. A folder's inside is described without it: the README is about the project.
    const readme = scope === null ? (await readmeDraft(this.deps.rootOf(projectId))).text : null;
    // the folder as the level above names it, so the model knows what it is opening
    const inside = scope === null ? {} : { scope: { path: scope, label: (await this.trail(projectId, scope)).trail.at(-1)!.label } };

    const answerTokens = Math.min(ANSWER_TOKENS, Math.floor(settings.contextTokens / 2));
    const probe = buildPrompt({ outline: buildOutline(input, scope === null ? {} : { root: scope }), readme, instructions, policy, budgetTokens: Number.MAX_SAFE_INTEGER, answerTokens, ...inside });
    const budget = settings.contextTokens - answerTokens - estimateTokens(probe.system) - RETRY_NOTE_TOKENS - 50;
    const { prompt } = fittedPrompt(input, { readme, instructions, policy, budgetTokens: budget, answerTokens, ...inside });

    const provider = await models.provider();
    const started = this.now();
    let note: string | null = null;
    let attempts = 0;
    // each answer cut off at the length limit halves what the next attempt asks for
    let shrink = 0;
    let lastProblem = "";
    while (attempts < MAX_ATTEMPTS) {
      attempts++;
      if (signal.aborted) return;
      const messages: ChatMessage[] = [
        { role: "system", content: prompt.system },
        { role: "user", content: note ? `${prompt.user}\n\n${note}` : prompt.user },
      ];
      const logBase = { event: "model_request", purpose: "architecture", level: scope === null ? "overview" : "folder", model: settings.model, local, folders: prompt.folders, attempt: attempts, promptChars: messages.reduce((n, m) => n + m.content.length, 0) };
      const t0 = this.now();
      let value: unknown;
      try {
        const reply = await provider.chatJson(messages, PROPOSAL_JSON_SCHEMA, mode, { maxTokens: answerTokens, signal });
        value = reply.value;
        this.deps.log?.({ ...logBase, ms: reply.ms, outcome: "ok", promptTokens: reply.usage?.promptTokens, completionTokens: reply.usage?.completionTokens });
      } catch (err) {
        if (signal.aborted) return;
        this.deps.log?.({ ...logBase, ms: this.now() - t0, outcome: err instanceof ProviderError ? err.kind : "error" });
        // an unreadable reply is worth another try; an endpoint that's down or slow isn't
        if (err instanceof ProviderError && err.kind === "malformed") {
          lastProblem = err.message;
          if (err.cutOff) {
            shrink++;
            const max = askedLimits(answerTokens);
            const nodes = Math.max(3, Math.floor(max.nodes / 2 ** shrink));
            const edges = Math.max(2, Math.floor(max.edges / 2 ** shrink));
            note = `Your previous answer was cut off because it was too long. Answer again with at most ${nodes} components and ${edges} arrows, and keep each description to one short sentence.`;
          } else note = "Your previous answer couldn't be read as JSON. Answer with the JSON object only.";
          continue;
        }
        if (err instanceof ProviderError) throw AppError.model(err.message, err.kind === "timeout");
        throw err;
      }
      const read = readProposal(value);
      if ("problems" in read) {
        lastProblem = read.problems.join(" ");
        note = `Your previous answer couldn't be used: ${read.problems.join(" ")} Answer again with the whole JSON object.`;
        continue;
      }

      const checked = checkProposal(read.proposal, facts);
      const row: ArchitectureViewRow = {
        id: randomUUID(),
        projectId,
        scope: scope ?? "",
        madeBy: "model",
        createdAt: this.now(),
        model: settings.model!,
        promptVersion: PROMPT_VERSION,
        instructions: instructions ? instructions : null,
        explanation: read.proposal.explanation,
        graph: JSON.stringify({ groups: checked.groups, nodes: checked.nodes, edges: checked.edges } satisfies Graph),
        adjustments: JSON.stringify(checked.adjustments),
        coverage: JSON.stringify(checked.coverage),
        context: JSON.stringify({
          local,
          folders: prompt.folders,
          foldersLeftOut: prompt.foldersLeftOut,
          readme: prompt.readme,
          codeNames: prompt.codeNames,
          withheld: prompt.withheld,
          excludedPaths: facts.excluded.length,
          attempts,
          ms: this.now() - started,
        } satisfies NonNullable<ArchitectureDiagram["context"]>),
        basis: JSON.stringify(checked.basis),
      };
      if (signal.aborted) return;
      // a new row: every view is kept, and the newest of a scope is the one shown
      db.insert(architectureViews).values(row).run();
      return;
    }
    throw AppError.model(`The model didn't give a usable diagram in ${MAX_ATTEMPTS} attempts. The last problem: ${lastProblem}`);
  }

  /**
   * The newest stored view of a scope, checked against the code as it is now: which components can be opened, whether
   * it is out of date, and, for a folder, the boxes around it for what it imports and what imports it.
   */
  private read(row: ArchitectureViewRow, scope: string | null, facts: Facts, parent: ArchitectureNode[] | null): ArchitectureDiagram {
    const stored = JSON.parse(row.graph) as Graph;
    // views stored before components had a role are all parts; neighbours are never stored
    const parts: ArchitectureNode[] = stored.nodes.map((n) => {
      const part = { ...n, role: "part" as const };
      return { ...part, inside: n.path === scope ? null : insideOf(part, facts) };
    });
    const basis = JSON.parse(row.basis) as Basis;
    const around = scope === null ? { nodes: [], edges: [] } : neighbours(scope, parts, parent, facts);
    return {
      id: row.id,
      scope: row.scope === "" ? null : row.scope,
      madeBy: row.madeBy,
      createdAt: new Date(row.createdAt).toISOString(),
      model: row.model,
      instructions: row.instructions,
      explanation: row.explanation,
      groups: stored.groups,
      nodes: [...parts, ...around.nodes],
      edges: [...stored.edges, ...around.edges],
      adjustments: JSON.parse(row.adjustments) as string[],
      coverage: JSON.parse(row.coverage) as ArchitectureDiagram["coverage"],
      context: row.context === null ? null : (JSON.parse(row.context) as ArchitectureDiagram["context"]),
      stale: staleness({ nodes: parts, edges: stored.edges, basis }, facts, row.madeBy === "buddy" && scope !== null ? { everyFileUnder: scope } : {}),
    };
  }
}
