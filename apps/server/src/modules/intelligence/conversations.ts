import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { kbConversations, kbInsights, kbMessages, type BuddyDb } from "@buddy/database";
import type { Conversation, ConversationSummary, ConversationTurn, Insight, ReviewStatus } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { readInsights, storeInsight, type NewInsight } from "./insights";

const TITLE_CHARS = 80;

/**
 * The developer's conversations with the project's knowledge base: each turn is a question and its answer (an
 * insight). Deleting a conversation removes its messages and answers; the project's knowledge is never touched.
 */
export class ConversationService {
  constructor(
    private readonly db: BuddyDb,
    private readonly clock: () => number = Date.now,
  ) {}

  list(projectId: string): ConversationSummary[] {
    const turns = sql<number>`(SELECT count(*) FROM kb_messages m WHERE m.conversation_id = kb_conversations.id AND m.role = 'user')`;
    return this.db
      .select({ id: kbConversations.id, title: kbConversations.title, createdAt: kbConversations.createdAt, updatedAt: kbConversations.updatedAt, turns })
      .from(kbConversations)
      .where(eq(kbConversations.projectId, projectId))
      .orderBy(desc(kbConversations.updatedAt), desc(sql`${kbConversations}.rowid`))
      .all()
      .map((c) => ({ id: c.id, title: c.title ?? "", createdAt: iso(c.createdAt), updatedAt: iso(c.updatedAt), turns: c.turns }));
  }

  get(projectId: string, conversationId: string): Conversation {
    const c = this.find(projectId, conversationId);
    const messages = this.db
      .select()
      .from(kbMessages)
      .where(eq(kbMessages.conversationId, conversationId))
      .orderBy(asc(kbMessages.createdAt), asc(sql`${kbMessages}.rowid`))
      .all();
    const insights = readInsights(this.db, messages.flatMap((m) => (m.insightId ? [m.insightId] : [])));
    const turns: ConversationTurn[] = [];
    for (const m of messages) {
      if (m.role === "user") turns.push({ id: m.id, question: m.text ?? "", askedAt: iso(m.createdAt), answer: null });
      else if (turns.length > 0 && m.insightId) turns[turns.length - 1]!.answer = insights.get(m.insightId) ?? null;
    }
    return { id: c.id, title: c.title ?? "", createdAt: iso(c.createdAt), updatedAt: iso(c.updatedAt), turns };
  }

  /** The conversation's latest questions, oldest first; 404 when it isn't one of the project's. */
  previousQuestions(projectId: string, conversationId: string, count: number): string[] {
    this.find(projectId, conversationId);
    return this.db
      .select({ text: kbMessages.text })
      .from(kbMessages)
      .where(and(eq(kbMessages.conversationId, conversationId), eq(kbMessages.role, "user")))
      .orderBy(desc(kbMessages.createdAt), desc(sql`${kbMessages}.rowid`))
      .limit(count)
      .all()
      .map((m) => m.text ?? "")
      .reverse();
  }

  /** Stores a question and its answer as one turn, starting a conversation when there is none yet. */
  record(conversationId: string | null, question: string, answer: Omit<NewInsight, "conversationId" | "kind">): { conversationId: string; turn: ConversationTurn & { answer: Insight } } {
    const now = this.clock();
    const cid = conversationId ?? randomUUID();
    const messageId = randomUUID();
    let insightId = "";
    this.db.transaction(() => {
      if (conversationId) this.db.update(kbConversations).set({ updatedAt: now }).where(eq(kbConversations.id, cid)).run();
      else this.db.insert(kbConversations).values({ id: cid, projectId: answer.projectId, title: title(question), createdAt: now, updatedAt: now }).run();
      this.db.insert(kbMessages).values({ id: messageId, conversationId: cid, role: "user", text: question, createdAt: now }).run();
      insightId = storeInsight(this.db, { ...answer, kind: "answer", conversationId: cid });
      this.db.insert(kbMessages).values({ id: randomUUID(), conversationId: cid, role: "assistant", text: null, insightId, createdAt: now }).run();
    });
    return { conversationId: cid, turn: { id: messageId, question, askedAt: iso(now), answer: readInsights(this.db, [insightId]).get(insightId)! } };
  }

  remove(projectId: string, conversationId: string): void {
    this.find(projectId, conversationId);
    // answers go with it through their foreign keys, and their claims and evidence links with them
    this.db.delete(kbConversations).where(eq(kbConversations.id, conversationId)).run();
  }

  removeAll(projectId: string): void {
    this.db.delete(kbConversations).where(eq(kbConversations.projectId, projectId)).run();
  }

  review(projectId: string, insightId: string, status: ReviewStatus): Insight {
    const found = this.db
      .select({ id: kbInsights.id })
      .from(kbInsights)
      .where(and(eq(kbInsights.id, insightId), eq(kbInsights.projectId, projectId)))
      .get();
    if (!found) throw AppError.notFound("Insight not found");
    this.db.update(kbInsights).set({ reviewStatus: status }).where(eq(kbInsights.id, insightId)).run();
    return readInsights(this.db, [insightId]).get(insightId)!;
  }

  private find(projectId: string, conversationId: string) {
    const c = this.db
      .select()
      .from(kbConversations)
      .where(and(eq(kbConversations.id, conversationId), eq(kbConversations.projectId, projectId)))
      .get();
    if (!c) throw AppError.notFound("Conversation not found");
    return c;
  }
}

const iso = (ms: number) => new Date(ms).toISOString();
const title = (question: string) => (question.length > TITLE_CHARS ? `${question.slice(0, TITLE_CHARS - 1).trimEnd()}…` : question);
