import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { memories, sessionEvents, sessions, type BuddyDb, type SessionRow } from "@buddy/database";
import {
  normalizeRelatedFile,
  type AgentEvent,
  type IngestResult,
  type SessionDetail,
  type SessionEvent,
  type SessionState,
  type SessionSummary,
} from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { isSecretPath } from "../indexing/exclusions";

/** No activity for this long and no end event: the session is "quiet" rather than "active". */
export const ACTIVE_WINDOW_MS = 3 * 60_000;
/** Hook clocks are trusted only roughly: a timestamp this far from now is replaced by now. */
const MAX_CLOCK_SKEW_MS = 7 * 24 * 3600_000;
const DEFAULT_EVENT_LIMIT = 2000;

export interface ProjectFinder {
  findContaining(path: string): Promise<{ id: string } | null>;
}

interface AggregateRow {
  id: string;
  project_id: string;
  agent: string;
  started_at: number;
  ended_at: number | null;
  last_event_at: number;
  end_reason: string | null;
  tool_calls: number;
  files_read: number;
  files_changed: number;
  commands: number;
  failures: number;
  tests_run: number;
  tests_passed: number;
  tests_failed: number;
  tests_unreported: number;
  unreported: number;
  sensitive: number;
}

/**
 * Agent sessions reconstructed from hook events.
 *
 * Everything here works from the event allowlist: there is no prompt, no assistant text, no command line
 * and no output to read, store or leak. Outcomes are *observed* values (an exit code the agent's tool
 * reported), never inferred success.
 */
export class SessionService {
  constructor(
    private readonly db: BuddyDb,
    private readonly projects: ProjectFinder,
    private readonly clock: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
    /** Whether recording is switched on in Settings. Asked once per batch. */
    private readonly isRecording: () => boolean = () => true,
  ) {}

  /** Stores a batch of events. Events from folders outside every registered project are dropped, not stored. */
  async ingest(events: AgentEvent[]): Promise<IngestResult> {
    if (!this.isRecording()) return { accepted: 0, duplicate: 0, ignored: events.length, paused: true };
    const result: IngestResult = { accepted: 0, duplicate: 0, ignored: 0, paused: false };
    const projectByCwd = new Map<string, string | null>();

    // Resolve folders first (async), then write everything in one synchronous transaction.
    const resolved: { event: AgentEvent; projectId: string }[] = [];
    for (const event of events) {
      if (!projectByCwd.has(event.cwd)) projectByCwd.set(event.cwd, (await this.projects.findContaining(event.cwd))?.id ?? null);
      const projectId = projectByCwd.get(event.cwd);
      if (projectId) resolved.push({ event, projectId });
      else result.ignored++;
    }

    const now = this.clock();
    this.db.transaction((tx) => {
      for (const { event, projectId } of resolved) {
        const at = Math.abs(event.at - now) > MAX_CLOCK_SKEW_MS ? now : event.at;
        const session = this.upsertSession(tx, projectId, event, at);

        // Paths: only project-relative ones survive, and a secret-looking name is recorded as a fact, not a name.
        let path: string | null = null;
        let sensitive = false;
        if (event.tool?.path) {
          const normalized = normalizeRelatedFile(event.tool.path);
          if (normalized && isSecretPath(normalized)) sensitive = true;
          else path = normalized;
        }

        const inserted = tx
          .insert(sessionEvents)
          .values({
            uid: event.id,
            sessionId: session.id,
            at,
            kind: event.kind,
            source: event.source ?? event.reason ?? null,
            toolName: event.tool?.name ?? null,
            toolKind: event.tool?.kind ?? null,
            ok: event.tool ? event.tool.ok : null,
            interrupted: event.tool?.interrupted ?? false,
            durationMs: event.tool?.durationMs ?? null,
            path,
            sensitive,
            commandCategory: event.tool?.command?.category ?? null,
            exitCode: event.tool?.command ? (event.tool.command.exitCode ?? (event.tool.ok === true ? 0 : null)) : null,
          })
          .onConflictDoNothing()
          .run();

        if (inserted.changes === 0) {
          result.duplicate++;
          continue;
        }
        result.accepted++;
        this.applyLifecycle(tx, session, event, at);
      }
    });
    return result;
  }

  list(projectId: string, limit = 30): SessionSummary[] {
    return this.summaries(projectId, undefined, limit);
  }

  detail(projectId: string, sessionId: string, limit = DEFAULT_EVENT_LIMIT): SessionDetail {
    const [session] = this.summaries(projectId, sessionId, 1);
    if (!session) throw AppError.notFound("Session not found");

    const total = this.db.get<{ n: number }>(sql`select count(*) as n from session_events where session_id = ${sessionId}`)?.n ?? 0;
    // The newest `limit` events, oldest first: a live view cares about the end of a long session.
    const rows = this.db
      .select()
      .from(sessionEvents)
      .where(eq(sessionEvents.sessionId, sessionId))
      .orderBy(desc(sessionEvents.at), desc(sessionEvents.seq))
      .limit(limit)
      .all()
      .reverse();

    const events: SessionEvent[] = rows.map((r) => ({
      seq: r.seq,
      at: new Date(r.at).toISOString(),
      kind: r.kind,
      source: r.source,
      tool:
        r.kind === "tool" && r.toolName && r.toolKind
          ? {
              name: r.toolName,
              kind: r.toolKind,
              ok: r.ok,
              interrupted: r.interrupted,
              durationMs: r.durationMs,
              path: r.path,
              sensitive: r.sensitive,
              command: r.commandCategory ? { category: r.commandCategory, exitCode: r.exitCode } : null,
            }
          : null,
    }));
    // Notes this agent suggested while this session was running: the MCP server tags them with the agent's session id.
    const external = this.db.select({ externalId: sessions.externalId }).from(sessions).where(eq(sessions.id, sessionId)).get()?.externalId;
    const suggestedMemories = external
      ? this.db
          .select({ id: memories.id, title: memories.title, category: memories.category, verified: memories.verified })
          .from(memories)
          .where(and(eq(memories.projectId, projectId), eq(memories.sourceAgent, session.agent), eq(memories.sourceSession, external)))
          .orderBy(memories.createdAt)
          .all()
      : [];
    // what Buddy handed this session is added by the route, from the delivery records
    return { session, events, suggestedMemories, deliveries: [], truncated: total > rows.length };
  }

  /** Deletes every recorded session of a project (a privacy control). Returns how many. */
  removeAll(projectId: string): number {
    return this.db.delete(sessions).where(eq(sessions.projectId, projectId)).run().changes;
  }

  /** Deletes sessions whose last activity is older than `days` days, in every project. Returns how many. */
  purgeOlderThan(days: number): number {
    const cutoff = this.clock() - days * 24 * 3600_000;
    return this.db.run(sql`delete from sessions where last_event_at < ${cutoff}`).changes;
  }

  /** Deletes one session and all its events (a privacy control). Returns who it was, so related records can go too. */
  remove(projectId: string, sessionId: string): { agent: string; externalId: string } {
    const row = this.db.select().from(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.projectId, projectId))).get();
    if (!row) throw AppError.notFound("Session not found");
    this.db.delete(sessions).where(eq(sessions.id, sessionId)).run();
    return { agent: row.agent, externalId: row.externalId };
  }

  /** The agent's own id for a recorded session, used to match records the agent tagged with it. */
  identity(projectId: string, sessionId: string): { agent: string; externalId: string } | null {
    const row = this.db.select({ agent: sessions.agent, externalId: sessions.externalId }).from(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.projectId, projectId))).get();
    return row ?? null;
  }

  // ---- internals -----------------------------------------------------------

  private upsertSession(tx: Pick<BuddyDb, "select" | "insert">, projectId: string, event: AgentEvent, at: number): SessionRow {
    const existing = tx
      .select()
      .from(sessions)
      .where(and(eq(sessions.projectId, projectId), eq(sessions.agent, event.agent), eq(sessions.externalId, event.sessionId)))
      .get();
    if (existing) return existing;

    const row: SessionRow = { id: this.newId(), projectId, agent: event.agent, externalId: event.sessionId, startedAt: at, endedAt: null, lastEventAt: at, endReason: null };
    tx.insert(sessions).values(row).run();
    return row;
  }

  /** Keeps start / last-activity / end consistent even when events arrive late or out of order. */
  private applyLifecycle(tx: Pick<BuddyDb, "update">, session: SessionRow, event: AgentEvent, at: number): void {
    const patch: Partial<SessionRow> = {};
    if (at < session.startedAt) patch.startedAt = at;
    if (at > session.lastEventAt) patch.lastEventAt = at;

    if (event.kind === "session_end") {
      if (session.endedAt === null || at > session.endedAt) {
        patch.endedAt = at;
        patch.endReason = event.reason ?? "other";
      }
    } else if (session.endedAt !== null && at > session.endedAt) {
      // Activity after the end (a resumed session): it is running again.
      patch.endedAt = null;
      patch.endReason = null;
    }
    if (Object.keys(patch).length > 0) tx.update(sessions).set(patch).where(eq(sessions.id, session.id)).run();
  }

  private summaries(projectId: string, sessionId: string | undefined, limit: number): SessionSummary[] {
    const filter = sessionId ? sql`s.project_id = ${projectId} and s.id = ${sessionId}` : sql`s.project_id = ${projectId}`;
    const rows = this.db.all<AggregateRow>(sql`
      select s.id, s.project_id, s.agent, s.started_at, s.ended_at, s.last_event_at, s.end_reason,
        coalesce(sum(e.kind = 'tool'), 0) as tool_calls,
        count(distinct case when e.tool_kind = 'read' and e.ok is not 0 and e.path is not null then e.path end) as files_read,
        count(distinct case when e.tool_kind in ('write', 'edit') and e.ok is not 0 and e.path is not null then e.path end) as files_changed,
        coalesce(sum(e.tool_kind = 'shell'), 0) as commands,
        coalesce(sum(e.kind = 'tool' and e.ok = 0), 0) as failures,
        coalesce(sum(e.command_category = 'test'), 0) as tests_run,
        coalesce(sum(e.command_category = 'test' and e.ok = 1), 0) as tests_passed,
        coalesce(sum(e.command_category = 'test' and e.ok = 0), 0) as tests_failed,
        coalesce(sum(e.command_category = 'test' and e.ok is null), 0) as tests_unreported,
        coalesce(sum(e.kind = 'tool' and e.ok is null), 0) as unreported,
        coalesce(max(e.sensitive), 0) as sensitive
      from sessions s left join session_events e on e.session_id = s.id
      where ${filter}
      group by s.id
      order by s.started_at desc, s.id desc
      limit ${limit}`);
    if (rows.length === 0) return [];

    // The latest observed test result per session.
    const ids = rows.map((r) => r.id);
    const lastTests = new Map<string, { passed: boolean | null; exitCode: number | null; at: number }>();
    for (const t of this.db
      .select({ sessionId: sessionEvents.sessionId, ok: sessionEvents.ok, exitCode: sessionEvents.exitCode, at: sessionEvents.at })
      .from(sessionEvents)
      .where(and(inArray(sessionEvents.sessionId, ids), eq(sessionEvents.commandCategory, "test")))
      .orderBy(desc(sessionEvents.at), desc(sessionEvents.seq))
      .all()) {
      if (!lastTests.has(t.sessionId)) lastTests.set(t.sessionId, { passed: t.ok, exitCode: t.exitCode, at: t.at });
    }

    const now = this.clock();
    return rows.map((r) => {
      const end = r.ended_at ?? r.last_event_at;
      const state: SessionState = r.ended_at !== null ? "ended" : now - r.last_event_at <= ACTIVE_WINDOW_MS ? "active" : "quiet";
      const test = lastTests.get(r.id);
      return {
        id: r.id,
        projectId: r.project_id,
        agent: r.agent,
        state,
        startedAt: new Date(r.started_at).toISOString(),
        endedAt: r.ended_at === null ? null : new Date(r.ended_at).toISOString(),
        lastEventAt: new Date(r.last_event_at).toISOString(),
        durationSeconds: Math.max(0, Math.round((Math.max(end, r.last_event_at) - r.started_at) / 1000)),
        counts: {
          toolCalls: r.tool_calls,
          filesRead: r.files_read,
          filesChanged: r.files_changed,
          commands: r.commands,
          failures: r.failures,
          testsRun: r.tests_run,
          testsPassed: r.tests_passed,
          testsFailed: r.tests_failed,
          testsUnreported: r.tests_unreported,
          unreportedOutcomes: r.unreported,
        },
        lastTest: test ? { passed: test.passed, exitCode: test.exitCode, at: new Date(test.at).toISOString() } : null,
        touchedSensitive: r.sensitive === 1,
        endReason: r.end_reason,
      };
    });
  }
}
