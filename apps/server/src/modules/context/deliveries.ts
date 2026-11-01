import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { contextDeliveries, contextDeliveryNotes, memories, type BuddyDb } from "@buddy/database";
import type { ContextDelivery, DeliveryChannel, DeliverySummary } from "@buddy/shared";

export interface DeliveryInput {
  projectId: string;
  /** As the agent identified itself. */
  agent: string;
  /** The agent's own session id, when it sent one. */
  sessionId: string | null;
  channel: DeliveryChannel;
  memoryIds: string[];
}

const DAY_MS = 24 * 3600_000;

/**
 * Remembers which reviewed notes Buddy handed to which agent session, so the developer can see what reaches agents
 * and what never does. It records what was given, not whether it was used — Buddy cannot see that. Nothing about the
 * request (task text, search words, file names) is stored. Follows the "record agent activity" setting, and the
 * session retention period.
 */
export class DeliveryService {
  constructor(
    private readonly db: BuddyDb,
    private readonly isRecording: () => boolean = () => true,
    private readonly clock: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
    private readonly onError: (err: unknown) => void = () => {},
  ) {}

  /** Never throws: failing to keep this record must not cost the agent its answer. */
  record(input: DeliveryInput): void {
    if (!this.isRecording()) return;
    try {
      const ids = [...new Set(input.memoryIds)];
      const id = this.newId();
      this.db.transaction((tx) => {
        tx.insert(contextDeliveries)
          .values({ id, projectId: input.projectId, at: this.clock(), agent: input.agent, externalSessionId: input.sessionId, channel: input.channel, noteCount: ids.length })
          .run();
        if (ids.length > 0) tx.insert(contextDeliveryNotes).values(ids.map((memoryId) => ({ deliveryId: id, memoryId }))).run();
      });
    } catch (err) {
      this.onError(err);
    }
  }

  /** What one agent session was given, oldest first, with the notes as they are now (deleted ones drop out). */
  forSession(projectId: string, agent: string, externalSessionId: string): ContextDelivery[] {
    const rows = this.db
      .select()
      .from(contextDeliveries)
      .where(and(eq(contextDeliveries.projectId, projectId), eq(contextDeliveries.agent, agent), eq(contextDeliveries.externalSessionId, externalSessionId)))
      .orderBy(asc(contextDeliveries.at), asc(contextDeliveries.id))
      .limit(500)
      .all();
    if (rows.length === 0) return [];
    const notes = this.db
      .select({ deliveryId: contextDeliveryNotes.deliveryId, id: memories.id, title: memories.title, category: memories.category })
      .from(contextDeliveryNotes)
      .innerJoin(memories, eq(memories.id, contextDeliveryNotes.memoryId))
      .where(inArray(contextDeliveryNotes.deliveryId, rows.map((r) => r.id)))
      .orderBy(asc(memories.title))
      .all();
    const byDelivery = new Map<string, ContextDelivery["notes"]>();
    for (const n of notes) (byDelivery.get(n.deliveryId) ?? byDelivery.set(n.deliveryId, []).get(n.deliveryId)!).push({ id: n.id, title: n.title, category: n.category });
    return rows.map((r) => ({ id: r.id, at: new Date(r.at).toISOString(), agent: r.agent, channel: r.channel, noteCount: r.noteCount, notes: byDelivery.get(r.id) ?? [] }));
  }

  summary(projectId: string, days: number): DeliverySummary {
    const since = this.clock() - days * DAY_MS;
    const totals = this.db.get<{ deliveries: number; notes: number }>(sql`
      select count(distinct d.id) as deliveries, count(distinct n.memory_id) as notes
      from context_deliveries d left join context_delivery_notes n on n.delivery_id = d.id
      where d.project_id = ${projectId} and d.at >= ${since}`);
    const claude = this.db.get<{ sessions: number; without: number }>(sql`
      select count(*) as sessions,
        sum(case when exists (
          select 1 from context_deliveries d
          where d.project_id = s.project_id and d.agent = s.agent and d.external_session_id = s.external_id
        ) then 0 else 1 end) as without
      from sessions s
      where s.project_id = ${projectId} and s.agent = 'claude-code' and s.last_event_at >= ${since}`);
    return {
      days,
      deliveries: totals?.deliveries ?? 0,
      notesGiven: totals?.notes ?? 0,
      claudeSessions: claude?.sessions ?? 0,
      claudeSessionsWithoutContext: claude?.without ?? 0,
    };
  }

  /** With "delete all recorded sessions": what was handed to those sessions goes too. */
  removeAll(projectId: string): number {
    return this.db.delete(contextDeliveries).where(eq(contextDeliveries.projectId, projectId)).run().changes;
  }

  /** With deleting one recorded session: only what is tied to exactly that session. */
  removeForSession(projectId: string, agent: string, externalSessionId: string): number {
    return this.db
      .delete(contextDeliveries)
      .where(and(eq(contextDeliveries.projectId, projectId), eq(contextDeliveries.agent, agent), eq(contextDeliveries.externalSessionId, externalSessionId)))
      .run().changes;
  }

  /** The same retention period as recorded sessions. */
  purgeOlderThan(days: number): number {
    return this.db.run(sql`delete from context_deliveries where at < ${this.clock() - days * DAY_MS}`).changes;
  }
}
