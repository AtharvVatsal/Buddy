import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { architectureViews, fileImports, files, fileSymbols, type ArchitectureViewRow, type BuddyDb } from "@buddy/database";
import type { AnalysisStatus, ArchitectureDiagram, ArchitectureEdge, ArchitectureGroup, ArchitectureNode, ArchitectureState, DataControls } from "@buddy/shared";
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
import { buildOutline, isArchitectureFile } from "./outline";
import { isStandardLibrary } from "./stdlib";
import { buildPrompt, fittedPrompt, PROMPT_VERSION } from "./prompt";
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

/** Whether a path may be shown or sent under a project's data controls, whatever the endpoint. */
const pathFilter = (controls: DataControls) => (path: string) => !isSecretPath(path) && !matchesExclusion(path, controls.excludedPaths);

/**
 * Architecture diagrams: a model proposes components and arrows from Buddy's own description of the code, and Buddy
 * checks every path and arrow against the file index and the import graph before storing it. One generation runs at
 * a time per project, in the background; the last good diagram stays until a new one has been made.
 */
export class ArchitectureService {
  private readonly active = new Map<string, { startedAt: number; abort: AbortController; done: Promise<void> }>();
  private readonly failures = new Map<string, { message: string; at: number }>();

  constructor(private readonly deps: ArchitectureDeps) {}

  private now(): number {
    return (this.deps.clock ?? Date.now)();
  }

  async state(projectId: string): Promise<ArchitectureState> {
    const active = this.active.get(projectId);
    const failure = this.failures.get(projectId);
    return {
      scope: null,
      trail: [],
      diagram: this.read(projectId),
      generating: active ? { startedAt: new Date(active.startedAt).toISOString() } : null,
      failure: failure ? { message: failure.message, at: new Date(failure.at).toISOString() } : null,
      blocked: await this.blocked(projectId),
    };
  }

  /** Why a diagram can't be made now, from what is cheap to know; the data controls are checked when one is asked for. */
  private async blocked(projectId: string): Promise<string | null> {
    const settings = await this.deps.models.get();
    if (!settings.enabled || !settings.endpoint || !settings.model) return "AI reasoning is switched off. Switch it on in Settings to make an architecture diagram.";
    const analysis = this.deps.analysis(projectId);
    if (!analysis) return "The code hasn't been analysed yet. The diagram is made from the analysis: run it from the Codebase page.";
    if (analysis.status === "running") return "The code is being analysed. The diagram is made from the analysis, so it can be made once that finishes.";
    if (analysis.status === "failed") return `The code analysis failed${analysis.error ? `: ${analysis.error}` : ""}. Run it again from the Codebase page.`;
    return null;
  }

  /**
   * Starts making a diagram. What would make it fail at once (AI off, nothing may be sent) is answered now; the model's
   * work happens in the background, and `state` says how it went.
   */
  async start(projectId: string, instructions: string | null): Promise<ArchitectureState> {
    if (this.active.has(projectId)) throw AppError.conflict("A diagram is already being made for this project.");
    const why = await this.blocked(projectId);
    if (why) throw AppError.conflict(why);
    const settings = await this.deps.models.get();
    const { local } = await (this.deps.locality ?? endpointLocality)(settings.endpoint!);
    const policy = outboundPolicy(this.deps.dataControls.get(projectId), local);
    if (!policy.allows("filePaths")) {
      throw AppError.conflict(`An architecture diagram is made from the project's folder names, and file paths are switched off for ${local ? "local" : "cloud"} endpoints. Switch them on in the project's data controls.`);
    }

    const abort = new AbortController();
    this.failures.delete(projectId);
    const entry = { startedAt: this.now(), abort, done: Promise.resolve() };
    this.active.set(projectId, entry);
    // stored and sent as the question to an answer is: with anything secret-looking blanked
    const asked = instructions ? redact(instructions).text : null;
    entry.done = this.generate(projectId, asked, local, abort.signal)
      .catch((err) => {
        if (abort.signal.aborted) return;
        const known = err instanceof AppError;
        if (!known) this.deps.onError?.(projectId, err);
        this.failures.set(projectId, { message: known ? err.message : "Making the diagram failed unexpectedly. The server log has the details.", at: this.now() });
      })
      .finally(() => this.active.delete(projectId));
    return this.state(projectId);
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
  private facts(projectId: string, allowed: (path: string) => boolean): CodeFacts & { excluded: number; all: { path: string; language: string | null; isTest: boolean }[] } {
    const { db } = this.deps;
    const rows = db.select({ path: files.path, kind: files.kind, language: files.language, isTest: files.isTest }).from(files).where(eq(files.projectId, projectId)).all();
    const all: { path: string; language: string | null; isTest: boolean }[] = [];
    const indexed: string[] = [];
    let excluded = 0;
    for (const r of rows) {
      const f = { path: r.path, language: r.kind === "code" ? r.language : null, isTest: r.isTest };
      if (!allowed(r.path)) {
        if (isArchitectureFile(f)) excluded++;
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

  private async generate(projectId: string, instructions: string | null, local: boolean, signal: AbortSignal): Promise<void> {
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

    const facts = this.facts(projectId, pathFilter(controls));
    if (facts.files.length === 0) throw AppError.conflict("The project has no analysed code outside tests, examples and build output, so there is nothing to draw.");
    const code = new Set(facts.files);
    const exported = db
      .select({ path: fileSymbols.path, name: fileSymbols.name })
      .from(fileSymbols)
      .where(and(eq(fileSymbols.projectId, projectId), eq(fileSymbols.exported, true), isNull(fileSymbols.container)))
      .all()
      .filter((s) => code.has(s.path));
    const input = { files: facts.all, imports: facts.imports, packages: facts.packages, exported };
    // read here either way, so a README the data controls keep back is reported as withheld; buildPrompt decides what goes
    const readme = (await readmeDraft(this.deps.rootOf(projectId))).text;

    const answerTokens = Math.min(ANSWER_TOKENS, Math.floor(settings.contextTokens / 2));
    const probe = buildPrompt({ outline: buildOutline(input), readme, instructions, policy, budgetTokens: Number.MAX_SAFE_INTEGER, answerTokens });
    const budget = settings.contextTokens - answerTokens - estimateTokens(probe.system) - RETRY_NOTE_TOKENS - 50;
    const { prompt } = fittedPrompt(input, { readme, instructions, policy, budgetTokens: budget, answerTokens });

    const provider = await models.provider();
    const started = this.now();
    let note: string | null = null;
    let attempts = 0;
    let lastProblem = "";
    while (attempts < MAX_ATTEMPTS) {
      attempts++;
      if (signal.aborted) return;
      const messages: ChatMessage[] = [
        { role: "system", content: prompt.system },
        { role: "user", content: note ? `${prompt.user}\n\n${note}` : prompt.user },
      ];
      const logBase = { event: "model_request", purpose: "architecture", model: settings.model, local, folders: prompt.folders, attempt: attempts, promptChars: messages.reduce((n, m) => n + m.content.length, 0) };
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
          note = "Your previous answer couldn't be read as JSON. Answer with the JSON object only.";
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
        scope: "",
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
          excludedPaths: facts.excluded,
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

  /** The newest stored view of a scope, checked against the code as it is now. */
  private read(projectId: string): ArchitectureDiagram | null {
    const row = this.deps.db
      .select()
      .from(architectureViews)
      .where(and(eq(architectureViews.projectId, projectId), eq(architectureViews.scope, "")))
      .orderBy(desc(architectureViews.createdAt), desc(sql`rowid`))
      .get();
    if (!row) return null;
    const stored = JSON.parse(row.graph) as Graph;
    // views stored before components had a role are all parts
    const graph: Graph = { ...stored, nodes: stored.nodes.map((n) => ({ ...n, role: n.role ?? "part", inside: null })) };
    const basis = JSON.parse(row.basis) as Basis;
    const facts = this.facts(projectId, pathFilter(this.deps.dataControls.get(projectId)));
    return {
      id: row.id,
      scope: row.scope === "" ? null : row.scope,
      madeBy: row.madeBy,
      createdAt: new Date(row.createdAt).toISOString(),
      model: row.model,
      instructions: row.instructions,
      explanation: row.explanation,
      ...graph,
      adjustments: JSON.parse(row.adjustments) as string[],
      coverage: JSON.parse(row.coverage) as ArchitectureDiagram["coverage"],
      context: row.context === null ? null : (JSON.parse(row.context) as ArchitectureDiagram["context"]),
      stale: staleness({ nodes: graph.nodes, edges: graph.edges, basis }, facts),
    };
  }
}
