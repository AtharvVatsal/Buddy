import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { architectureTraces, type ArchitectureTraceRow, type BuddyDb } from "@buddy/database";
import { TRACE_LIMITS, type ArchitectureDiagram, type ArchitectureNode, type ArchitectureTrace, type TraceState, type TraceStep } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { isSecretPath } from "../indexing/exclusions";
import { estimateTokens } from "../intelligence/context-evidence";
import type { DataControlsService } from "../intelligence/data-controls";
import type { ModelSettingsService } from "../intelligence/model-settings";
import { endpointLocality } from "../intelligence/openai-compatible";
import { matchesExclusion, outboundPolicy } from "../intelligence/outbound";
import { redact } from "../intelligence/redaction";
import { askJson } from "./ask";
import type { ArchitectureService } from "./service";
import { buildTracePrompt, checkTrace, readTrace, TRACE_JSON_SCHEMA, type TraceComponent } from "./trace";

export interface TraceDeps {
  db: BuddyDb;
  models: ModelSettingsService;
  dataControls: DataControlsService;
  architecture: Pick<ArchitectureService, "slot" | "viewForTrace">;
  /** Whether an endpoint is on this machine; tests replace it. */
  locality?: (endpoint: string) => Promise<{ local: boolean }>;
  /** Sizes, timings, model and outcome of each request: never what was sent or received. */
  log?: (entry: Record<string, unknown>) => void;
  onError?: (projectId: string, err: unknown) => void;
  clock?: () => number;
}

/** The most room the model's answer gets: twelve short steps fit well within it. */
const ANSWER_TOKENS = 1_000;

const AI_OFF = "AI reasoning is switched off. Switch it on in Settings to trace a flow.";
const NOT_NEWEST = "Flows are traced on the newest diagram of this level.";
const NEWER = "A newer diagram of this level was made since; the steps refer to this one.";
const GONE_TRACE = "That flow isn't kept any more.";

type Context = ArchitectureTrace["context"];

/**
 * Flows traced through a diagram: the configured model names the steps between the diagram's components, and Buddy
 * checks each step against the arrows the import graph showed. Runs in the background through the same one-request
 * slot as making a diagram; a failed attempt stores nothing.
 */
export class TraceService {
  private readonly failures = new Map<string, { message: string; at: number }>();

  constructor(private readonly deps: TraceDeps) {}

  private now(): number {
    return (this.deps.clock ?? Date.now)();
  }

  async state(projectId: string, viewId: string): Promise<TraceState> {
    const view = await this.deps.architecture.viewForTrace(projectId, viewId);
    const stale = !view.newest ? NEWER : view.diagram.stale ? `Its diagram is out of date: ${view.diagram.stale}` : null;
    const rows = this.deps.db
      .select()
      .from(architectureTraces)
      .where(and(eq(architectureTraces.projectId, projectId), eq(architectureTraces.viewId, viewId)))
      .orderBy(desc(architectureTraces.createdAt), desc(sql`rowid`))
      .all();
    const running = this.deps.architecture.slot.running(projectId);
    const failure = this.failures.get(key(projectId, viewId));
    return {
      traces: rows.map((r) => toTrace(r, stale)),
      generating: running?.kind === "trace" && running.viewId === viewId ? { startedAt: new Date(running.startedAt).toISOString(), question: running.question } : null,
      failure: failure ? { message: failure.message, at: new Date(failure.at).toISOString() } : null,
      blocked: await this.blocked(view.newest),
    };
  }

  /** Starts tracing a flow on the newest diagram of a level; answers at once what would make it fail. */
  async start(projectId: string, viewId: string, rawQuestion: string): Promise<TraceState> {
    const view = await this.deps.architecture.viewForTrace(projectId, viewId);
    const why = await this.blocked(view.newest);
    if (why) throw AppError.conflict(why);
    const { slot } = this.deps.architecture;
    const busy = slot.busyMessage(projectId);
    if (busy) throw AppError.conflict(busy);
    const settings = await this.deps.models.get();
    const { local } = await (this.deps.locality ?? endpointLocality)(settings.endpoint!);
    const controls = this.deps.dataControls.get(projectId);
    if (!outboundPolicy(controls, local).allows("filePaths")) {
      throw AppError.conflict(`A flow is traced from the components' paths, and file paths are switched off for ${local ? "local" : "cloud"} endpoints. Switch them on in the project's data controls.`);
    }

    // stored and sent as asked, with anything secret-looking blanked
    const question = redact(rawQuestion).text;
    const parts = view.diagram.nodes.filter((n) => n.role === "part");
    const sent = parts.filter((n) => allowed(n, controls.excludedPaths));
    this.failures.delete(key(projectId, viewId));
    slot.run(
      projectId,
      { kind: "trace", viewId, question },
      (signal) => this.trace({ projectId, viewId, question, local, diagram: { ...view.diagram, nodes: sent }, withheld: parts.length - sent.length, scope: view.scope, signal }),
      (err) => {
        const known = err instanceof AppError;
        if (!known) this.deps.onError?.(projectId, err);
        this.failures.set(key(projectId, viewId), { message: known ? err.message : "Tracing the flow failed unexpectedly. The server log has the details.", at: this.now() });
      },
    );
    return this.state(projectId, viewId);
  }

  remove(projectId: string, traceId: string): void {
    const where = and(eq(architectureTraces.projectId, projectId), eq(architectureTraces.id, traceId));
    if (!this.deps.db.select({ id: architectureTraces.id }).from(architectureTraces).where(where).get()) throw AppError.notFound(GONE_TRACE);
    this.deps.db.delete(architectureTraces).where(where).run();
  }

  private async blocked(newest: boolean): Promise<string | null> {
    const settings = await this.deps.models.get();
    if (!settings.enabled || !settings.endpoint || !settings.model) return AI_OFF;
    return newest ? null : NOT_NEWEST;
  }

  private async trace(input: {
    projectId: string;
    viewId: string;
    question: string;
    local: boolean;
    diagram: ArchitectureDiagram;
    withheld: number;
    scope: { path: string; label: string } | null;
    signal: AbortSignal;
  }): Promise<void> {
    const { models } = this.deps;
    const settings = await models.get();
    let mode = settings.outputMode;
    if (!mode) {
      const check = await models.check();
      if (!check.outputMode) throw AppError.conflict(`The model endpoint can't be used yet: ${check.problems.join(" ")}`);
      mode = check.outputMode;
    }
    const answerTokens = Math.min(ANSWER_TOKENS, Math.floor(settings.contextTokens / 4));
    const components = input.diagram.nodes.map(toComponent);
    let prompt = buildTracePrompt({ question: input.question, components, scope: input.scope, steps: TRACE_LIMITS.steps });
    // a small context can't take thirty descriptions; the labels and paths are what the steps name
    if (estimateTokens(prompt.system) + estimateTokens(prompt.user) + answerTokens + 50 > settings.contextTokens) {
      prompt = buildTracePrompt({ question: input.question, components: components.map((c) => ({ ...c, description: null })), scope: input.scope, steps: TRACE_LIMITS.steps });
    }

    const answer = await askJson({
      provider: await models.provider(),
      mode,
      system: prompt.system,
      user: prompt.user,
      schema: TRACE_JSON_SCHEMA,
      maxTokens: answerTokens,
      signal: input.signal,
      read: readTrace,
      cutOffNote: (shrink) =>
        `Your previous answer was cut off because it was too long. Answer again with at most ${Math.max(2, Math.floor(TRACE_LIMITS.steps / 2 ** shrink))} steps, each "what" in a few words.`,
      noun: "answer",
      now: () => this.now(),
      ...(this.deps.log ? { log: this.deps.log } : {}),
      logBase: { event: "model_request", purpose: "architecture-trace", model: settings.model, local: input.local, components: components.length },
    });
    if (!answer || input.signal.aborted) return;
    const checked = checkTrace(answer.value, input.diagram);
    const context: Context = { local: input.local, components: components.length, withheld: input.withheld, attempts: answer.attempts };
    this.deps.db
      .insert(architectureTraces)
      .values({
        id: randomUUID(),
        projectId: input.projectId,
        viewId: input.viewId,
        createdAt: this.now(),
        model: settings.model!,
        question: input.question,
        steps: JSON.stringify(checked.steps),
        dropped: JSON.stringify(checked.dropped),
        cannotTell: answer.value.cannotTell,
        context: JSON.stringify(context),
      })
      .run();
  }
}

const key = (projectId: string, viewId: string) => `${projectId}\u0000${viewId}`;

/** Whether a component may be sent: pathless ones always; a folder or file only if nothing keeps its path back. */
function allowed(n: ArchitectureNode, excluded: readonly string[]): boolean {
  if (n.path === null) return true;
  const paths = n.pathKind === "folder" ? [n.path, `${n.path}/`] : [n.path];
  return paths.every((p) => !isSecretPath(p) && !matchesExclusion(p, excluded));
}

const toComponent = (n: ArchitectureNode): TraceComponent => ({ id: n.id, label: n.label, kind: n.kind, path: n.path, description: n.description });

function toTrace(r: ArchitectureTraceRow, stale: string | null): ArchitectureTrace {
  return {
    id: r.id,
    viewId: r.viewId,
    question: r.question,
    createdAt: new Date(r.createdAt).toISOString(),
    model: r.model,
    steps: JSON.parse(r.steps) as TraceStep[],
    dropped: JSON.parse(r.dropped) as string[],
    cannotTell: r.cannotTell,
    stale,
    context: JSON.parse(r.context) as Context,
  };
}
