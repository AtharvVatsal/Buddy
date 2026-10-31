import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { files, memories, memoryFiles, type BuddyDb, type MemoryRow } from "@buddy/database";
import {
  MEMORY_CATEGORIES,
  MEMORY_STATUSES,
  type CreateMemoryInput,
  type Memory,
  type MemoryCategory,
  type MemoryStatus,
  type MemorySummary,
  type UpdateMemoryInput,
  CreateMemoryInputSchema,
  UpdateMemoryInputSchema,
} from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { toMatchQuery, tokenize } from "./fts-query";

export const DEFAULT_LIST_LIMIT = 200;
const IN_CHUNK = 400;
const MAX_SIMILAR = 3;

export interface MemoryFilters {
  q?: string | undefined;
  category?: MemoryCategory | undefined;
  status?: MemoryStatus | undefined;
  pinned?: boolean | undefined;
  limit?: number | undefined;
}

/** Who is recording the memory. Omitted = the user typed it in. */
export interface MemorySource {
  agent: string;
  session?: string | null;
  /** Agent-written memories start unverified so the user reviews them before trusting them. */
  verified?: boolean;
}

function* chunks<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

const normalizeTitle = (t: string) => t.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Project memory: create, edit, search and permanently delete.
 *
 * Every method takes a projectId and every query is scoped by it — a memory of one project is never
 * returned for another, even when the memory id is known.
 */
export class MemoryService {
  constructor(
    private readonly db: BuddyDb,
    private readonly clock: () => number = Date.now,
    private readonly newId: () => string = randomUUID,
  ) {}

  list(projectId: string, filters: MemoryFilters = {}): Memory[] {
    const limit = filters.limit ?? DEFAULT_LIST_LIMIT;
    const match = filters.q ? toMatchQuery(filters.q) : null;

    if (match === null) {
      const rows = this.db
        .select()
        .from(memories)
        .where(this.where(projectId, filters))
        .orderBy(desc(memories.pinned), desc(memories.updatedAt), asc(memories.id))
        .limit(limit)
        .all();
      return this.hydrate(projectId, rows);
    }

    const conditions: SQL[] = [sql`memories_fts match ${match}`, sql`m.project_id = ${projectId}`];
    if (filters.category) conditions.push(sql`m.category = ${filters.category}`);
    if (filters.status) conditions.push(sql`m.status = ${filters.status}`);
    if (filters.pinned !== undefined) conditions.push(sql`m.pinned = ${filters.pinned ? 1 : 0}`);

    // Title matters most, then the reason, then the body. Pinned memories win ties.
    const hits = this.db.all<{ id: string; snippet: string }>(sql`
      select m.id as id, snippet(memories_fts, 1, char(2), char(3), '…', 24) as snippet
      from memories_fts join memories m on m.rowid = memories_fts.rowid
      where ${sql.join(conditions, sql` and `)}
      order by bm25(memories_fts, 8.0, 1.0, 2.0), m.pinned desc, m.updated_at desc
      limit ${limit}`);
    if (hits.length === 0) return [];

    const rows = new Map(
      this.db
        .select()
        .from(memories)
        .where(inArray(memories.id, hits.map((h) => h.id)))
        .all()
        .map((r) => [r.id, r]),
    );
    const ordered = hits.flatMap((h) => (rows.has(h.id) ? [rows.get(h.id)!] : []));
    return this.hydrate(projectId, ordered, new Map(hits.map((h) => [h.id, h.snippet])));
  }

  get(projectId: string, id: string): Memory {
    return this.hydrate(projectId, [this.getRow(projectId, id)])[0]!;
  }

  create(projectId: string, input: CreateMemoryInput, source?: MemorySource): Memory {
    const data = CreateMemoryInputSchema.parse(input);
    const now = this.clock();
    const id = this.newId();

    this.db.transaction((tx) => {
      tx.insert(memories)
        .values({
          id,
          projectId,
          category: data.category,
          title: data.title,
          content: data.content,
          reason: data.reason ?? null,
          status: "active",
          pinned: data.pinned ?? false,
          verified: source ? (source.verified ?? false) : true,
          sourceAgent: source?.agent ?? null,
          sourceSession: source?.session ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      this.setFiles(tx, id, data.relatedFiles ?? []);
    });
    return this.get(projectId, id);
  }

  update(projectId: string, id: string, input: UpdateMemoryInput): Memory {
    const patch = UpdateMemoryInputSchema.parse(input);
    this.getRow(projectId, id); // 404 first

    // Pinning or marking verified is bookkeeping, not an edit: it must not change "last updated".
    const editsContent = ["category", "title", "content", "reason", "status", "relatedFiles"].some((k) => k in patch);

    this.db.transaction((tx) => {
      const { relatedFiles, ...columns } = patch;
      const set = { ...columns, ...(editsContent ? { updatedAt: this.clock() } : {}) };
      if (Object.keys(set).length > 0) {
        tx.update(memories).set(set).where(and(eq(memories.id, id), eq(memories.projectId, projectId))).run();
      }
      if (relatedFiles !== undefined) this.setFiles(tx, id, relatedFiles);
    });
    return this.get(projectId, id);
  }

  /** Permanently deletes the memory. Its search entry is removed by the database trigger. */
  remove(projectId: string, id: string): void {
    this.getRow(projectId, id);
    this.db.delete(memories).where(and(eq(memories.id, id), eq(memories.projectId, projectId))).run();
  }

  summary(projectId: string): MemorySummary {
    const byStatus = { active: 0, outdated: 0, archived: 0 };
    const byCategory = Object.fromEntries(MEMORY_CATEGORIES.map((c) => [c, 0])) as Record<MemoryCategory, number>;
    let total = 0;

    const groups = this.db
      .select({ category: memories.category, status: memories.status, n: count() })
      .from(memories)
      .where(eq(memories.projectId, projectId))
      .groupBy(memories.category, memories.status)
      .all();
    for (const g of groups) {
      total += g.n;
      byStatus[g.status] += g.n;
      // Archived memories don't count toward a category's headline number.
      if (g.status !== "archived") byCategory[g.category] += g.n;
    }
    const pinned = this.db
      .select({ n: count() })
      .from(memories)
      .where(and(eq(memories.projectId, projectId), eq(memories.pinned, true)))
      .get()!.n;

    return { total, pinned, byStatus, byCategory };
  }

  /**
   * Advisory duplicate check for the "new memory" form. Exact = same title ignoring case/spacing.
   * Related = every word of a multi-word title also appears in another memory's title or text.
   */
  similar(projectId: string, input: { title: string; excludeId?: string | undefined }): { memory: Memory; exact: boolean }[] {
    const wanted = normalizeTitle(input.title);
    if (!wanted) return [];

    const exactIds = this.db
      .select({ id: memories.id, title: memories.title })
      .from(memories)
      .where(eq(memories.projectId, projectId))
      .all()
      .filter((r) => r.id !== input.excludeId && normalizeTitle(r.title) === wanted)
      .map((r) => r.id);

    const matches: { id: string; exact: boolean }[] = exactIds.slice(0, MAX_SIMILAR).map((id) => ({ id, exact: true }));

    const words = tokenize(input.title);
    if (matches.length < MAX_SIMILAR && words.length >= 2) {
      const match = toMatchQuery(input.title, { prefixLast: false })!;
      const related = this.db.all<{ id: string }>(sql`
        select m.id as id
        from memories_fts join memories m on m.rowid = memories_fts.rowid
        where memories_fts match ${match} and m.project_id = ${projectId}
        order by bm25(memories_fts, 8.0, 1.0, 2.0)
        limit ${MAX_SIMILAR + 3}`);
      for (const r of related) {
        if (matches.length >= MAX_SIMILAR) break;
        if (r.id === input.excludeId || matches.some((m) => m.id === r.id)) continue;
        matches.push({ id: r.id, exact: false });
      }
    }
    if (matches.length === 0) return [];

    const byId = new Map(this.hydrate(projectId, this.rowsByIds(projectId, matches.map((m) => m.id))).map((m) => [m.id, m]));
    return matches.flatMap((m) => (byId.has(m.id) ? [{ memory: byId.get(m.id)!, exact: m.exact }] : []));
  }

  // ---- internals -----------------------------------------------------------

  private where(projectId: string, f: MemoryFilters): SQL {
    const parts: SQL[] = [eq(memories.projectId, projectId)];
    if (f.category) parts.push(eq(memories.category, f.category));
    if (f.status) parts.push(eq(memories.status, f.status));
    if (f.pinned !== undefined) parts.push(eq(memories.pinned, f.pinned));
    return and(...parts)!;
  }

  private getRow(projectId: string, id: string): MemoryRow {
    const row = this.db
      .select()
      .from(memories)
      .where(and(eq(memories.id, id), eq(memories.projectId, projectId)))
      .get();
    if (!row) throw AppError.notFound("Memory not found");
    return row;
  }

  private rowsByIds(projectId: string, ids: string[]): MemoryRow[] {
    return this.db
      .select()
      .from(memories)
      .where(and(eq(memories.projectId, projectId), inArray(memories.id, ids)))
      .all();
  }

  private setFiles(tx: Pick<BuddyDb, "delete" | "insert">, memoryId: string, paths: string[]): void {
    tx.delete(memoryFiles).where(eq(memoryFiles.memoryId, memoryId)).run();
    if (paths.length > 0) tx.insert(memoryFiles).values(paths.map((path) => ({ memoryId, path }))).run();
  }

  /** Adds related files and the computed `missingFiles` to rows, in the order given. */
  private hydrate(projectId: string, rows: MemoryRow[], snippets?: Map<string, string>): Memory[] {
    if (rows.length === 0) return [];

    const ids = rows.map((r) => r.id);
    const related = new Map<string, string[]>();
    for (const part of chunks(ids, IN_CHUNK)) {
      for (const f of this.db.select().from(memoryFiles).where(inArray(memoryFiles.memoryId, part)).orderBy(asc(memoryFiles.path)).all()) {
        (related.get(f.memoryId) ?? related.set(f.memoryId, []).get(f.memoryId)!).push(f.path);
      }
    }

    // A related file is "missing" only if the project has been indexed and the path isn't in the index.
    const allPaths = [...new Set([...related.values()].flat())];
    const indexed = this.db.select({ n: count() }).from(files).where(eq(files.projectId, projectId)).get()!.n > 0;
    const present = new Set<string>();
    if (indexed) {
      for (const part of chunks(allPaths, IN_CHUNK)) {
        for (const f of this.db.select({ path: files.path }).from(files).where(and(eq(files.projectId, projectId), inArray(files.path, part))).all()) {
          present.add(f.path);
        }
      }
    }

    return rows.map((r) => {
      const relatedFiles = related.get(r.id) ?? [];
      return {
        id: r.id,
        projectId: r.projectId,
        category: r.category,
        title: r.title,
        content: r.content,
        reason: r.reason,
        status: r.status,
        pinned: r.pinned,
        verified: r.verified,
        sourceAgent: r.sourceAgent,
        sourceSession: r.sourceSession,
        relatedFiles,
        missingFiles: indexed ? relatedFiles.filter((p) => !present.has(p)) : [],
        snippet: snippets?.get(r.id) ?? null,
        createdAt: new Date(r.createdAt).toISOString(),
        updatedAt: new Date(r.updatedAt).toISOString(),
      };
    });
  }
}

export { MEMORY_STATUSES };
