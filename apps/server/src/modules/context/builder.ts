import { and, count, eq, sql } from "drizzle-orm";
import { files, projects, type BuddyDb } from "@buddy/database";
import {
  CONTEXT_DEFAULT_MAX_CHARS,
  CONTEXT_DEFAULT_MAX_ITEMS,
  ContextRequestSchema,
  type ContextItem,
  type ContextPack,
  type ContextRequest,
  type Memory,
} from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { toTaskQuery } from "../memory/fts-query";
import type { MemoryFilters, MemoryService } from "../memory/service";

/** What agents are allowed to see: reviewed memories that are current or flagged outdated — never archived or unreviewed. */
export const AGENT_VISIBLE: MemoryFilters = { statuses: ["active", "outdated"], verified: true };

const SEARCH_HITS = 6;
const SEARCH_CANDIDATES = 12;
const PINNED_LIMIT = 6;
const RESTRICTIONS_ALL_IF_AT_MOST = 3;
const CONTENT_CAP = 700;
const RESTRICTION_CONTENT_CAP = 1200;
const RELATED_FILES_LIMIT = 8;

/** Lower tier = more important. Within a tier, the search rank (or recency) decides. */
const TIER = { restriction: 0, linked: 1, search: 2, pinned: 3 } as const;

interface Candidate {
  tier: number;
  rank: number;
  why: string[];
}

function clip(text: string, cap: number): { text: string; truncated: boolean } {
  if (text.length <= cap) return { text, truncated: false };
  const cut = text.slice(0, cap);
  const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". "), cut.lastIndexOf(" "));
  return { text: `${(lastBreak > cap * 0.6 ? cut.slice(0, lastBreak) : cut).trimEnd()}…`, truncated: true };
}

/** Rough stem so "authenticating" still counts as matching "authentication" when explaining a hit. */
function appearsIn(term: string, haystack: string): boolean {
  const stem = term.length > 6 ? term.slice(0, term.length - 2) : term;
  return haystack.includes(stem);
}

/**
 * Builds a small, ranked, explainable bundle of project knowledge for one task.
 *
 * Deterministic rules, no model: restrictions that matter first, then memories linked to the files being
 * touched, then full-text matches on the task, then pinned notes. Only reviewed memories are used; archived
 * and unreviewed ones never appear. Every item says why it is there; anything that didn't fit is counted.
 */
export class ContextService {
  constructor(
    private readonly db: BuddyDb,
    private readonly memory: MemoryService,
    private readonly clock: () => number = Date.now,
  ) {}

  build(projectId: string, input: ContextRequest): ContextPack {
    const req = ContextRequestSchema.parse(input);
    const project = this.db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, projectId)).get();
    if (!project) throw AppError.notFound("Project not found");

    const maxItems = req.maxItems ?? CONTEXT_DEFAULT_MAX_ITEMS;
    const maxChars = req.maxChars ?? CONTEXT_DEFAULT_MAX_CHARS;
    const given = req.files ?? [];
    const query = toTaskQuery(req.task);

    const candidates = new Map<string, Candidate>();
    const add = (id: string, tier: number, rank: number, why: string) => {
      const existing = candidates.get(id);
      if (!existing) candidates.set(id, { tier, rank, why: [why] });
      else {
        if (tier < existing.tier || (tier === existing.tier && rank < existing.rank)) {
          existing.tier = tier;
          existing.rank = rank;
        }
        if (!existing.why.includes(why)) existing.why.push(why);
      }
    };

    // 1. memories linked to the files the agent is working on
    for (const [i, link] of this.memory.idsLinkedToFiles(projectId, given, AGENT_VISIBLE).entries()) {
      add(link.id, TIER.linked, i, `Linked to ${link.path}`);
    }

    // 2. full-text matches on the task description (any significant word, best first)
    const hits = query ? this.memory.rankedIds(projectId, query.match, AGENT_VISIBLE, SEARCH_CANDIDATES).slice(0, SEARCH_HITS) : [];
    for (const [i, id] of hits.entries()) add(id, TIER.search, i, "Matches the task");

    // 3. restrictions: those that matter here, plus all of them when there are only a few
    const restrictions = this.memory.list(projectId, { ...AGENT_VISIBLE, category: "restriction", limit: 100 });
    let relevantRestrictions = 0;
    for (const r of restrictions) {
      const relevant = candidates.has(r.id);
      if (relevant || r.pinned || restrictions.length <= RESTRICTIONS_ALL_IF_AT_MOST) {
        // Relevant restrictions first, then pinned ones, then the rest (kept in recency order by the stable sort).
        add(r.id, TIER.restriction, relevant ? 0 : r.pinned ? 1 : 2, relevant ? "Restriction relevant to this task" : "Restriction");
        relevantRestrictions++;
      }
    }
    const otherRestrictions = restrictions.length - relevantRestrictions;

    // 4. pinned notes
    for (const [i, m] of this.memory.list(projectId, { ...AGENT_VISIBLE, pinned: true, limit: PINNED_LIMIT }).entries()) {
      add(m.id, TIER.pinned, i, "Pinned by the developer");
    }

    // Order: tier, then rank (search relevance / link order / recency).
    const ordered = [...candidates.entries()].sort(([, a], [, b]) => a.tier - b.tier || a.rank - b.rank).map(([id]) => id);
    const loaded = new Map(this.memory.getMany(projectId, ordered).map((m) => [m.id, m]));

    const items: ContextItem[] = [];
    let used = 0;
    let omitted = 0;
    for (const id of ordered) {
      const m = loaded.get(id);
      if (!m) continue;
      const item = this.toItem(m, candidates.get(id)!.why, query?.terms ?? []);
      const size = item.title.length + item.content.length + (item.reason?.length ?? 0);
      if (items.length >= maxItems || used + size > maxChars) {
        omitted++;
        continue;
      }
      items.push(item);
      used += size;
    }

    const { relatedFiles, indexed } = this.relatedFiles(projectId, items, loaded, given, query?.terms ?? []);

    return {
      project,
      task: req.task,
      files: given,
      generatedAt: new Date(this.clock()).toISOString(),
      items,
      relatedFiles,
      omitted,
      otherRestrictions,
      unreviewedHidden: this.memory.unreviewedCount(projectId),
      indexed,
      approxChars: used,
    };
  }

  private toItem(m: Memory, why: string[], terms: string[]): ContextItem {
    const cap = m.category === "restriction" ? RESTRICTION_CONTENT_CAP : CONTENT_CAP;
    const content = clip(m.content, cap);

    const reasons = [...why];
    const matched = terms.filter((t) => appearsIn(t, `${m.title} ${m.content} ${m.reason ?? ""}`.toLowerCase()));
    if (matched.length > 0) {
      const i = reasons.indexOf("Matches the task");
      const label = `Matches: ${matched.slice(0, 4).join(", ")}`;
      if (i >= 0) reasons[i] = label;
      else reasons.push(label);
    }
    if (m.status === "outdated") reasons.push("Marked outdated — check before relying on it");
    if (m.missingFiles.length > 0) reasons.push(`Refers to ${m.missingFiles.length === 1 ? "a file" : `${m.missingFiles.length} files`} no longer in the project`);

    return {
      memoryId: m.id,
      category: m.category,
      title: m.title,
      content: content.text,
      contentTruncated: content.truncated,
      reason: m.reason ? clip(m.reason, 400).text : null,
      status: m.status,
      pinned: m.pinned,
      recordedBy: m.sourceAgent,
      updatedAt: m.updatedAt,
      missingFiles: m.missingFiles,
      why: reasons,
    };
  }

  /** Files worth opening: ones the chosen memories mention, files whose names match the task, tests for the given files. */
  private relatedFiles(projectId: string, items: ContextItem[], loaded: Map<string, Memory>, given: string[], terms: string[]): { relatedFiles: ContextPack["relatedFiles"]; indexed: boolean } {
    const total = this.db.select({ n: count() }).from(files).where(eq(files.projectId, projectId)).get()!.n;
    if (total === 0) return { relatedFiles: [], indexed: false };

    const out = new Map<string, { path: string; isTest: boolean; why: string }>();
    const known = new Set(given);
    const push = (path: string, isTest: boolean, why: string) => {
      if (!known.has(path) && !out.has(path) && out.size < RELATED_FILES_LIMIT) out.set(path, { path, isTest, why });
    };

    // a. files named by the selected memories (only ones that exist)
    const mentioned = new Map<string, string>();
    for (const item of items) {
      const m = loaded.get(item.memoryId);
      if (!m) continue;
      for (const f of m.relatedFiles) if (!m.missingFiles.includes(f) && !mentioned.has(f)) mentioned.set(f, item.title);
    }
    if (mentioned.size > 0) {
      const rows = this.db
        .select({ path: files.path, isTest: files.isTest })
        .from(files)
        .where(and(eq(files.projectId, projectId), sql`${files.path} in (${sql.join([...mentioned.keys()].map((p) => sql`${p}`), sql`, `)})`))
        .all();
      for (const r of rows) push(r.path, r.isTest, `Mentioned by “${mentioned.get(r.path)}”`);
    }

    // b. tests that share a file name with the files being edited
    for (const path of given) {
      const stem = (path.split("/").pop() ?? "").replace(/\.[^.]+$/, "").replace(/\.(test|spec)$/, "");
      if (stem.length < 3) continue;
      const rows = this.db
        .select({ path: files.path })
        .from(files)
        .where(and(eq(files.projectId, projectId), eq(files.isTest, true), sql`lower(${files.path}) like ${`%${stem.toLowerCase().replace(/[%_\\]/g, "")}%`}`))
        .limit(3)
        .all();
      for (const r of rows) push(r.path, true, `Test with a matching name for ${path.split("/").pop()}`);
    }

    // c. files whose path contains words from the task
    const words = terms.filter((t) => t.length >= 3).slice(0, 5);
    if (words.length > 0) {
      const like = words.map((w) => sql`lower(${files.path}) like ${`%${w.replace(/[%_\\]/g, "")}%`}`);
      const rows = this.db
        .select({ path: files.path, isTest: files.isTest })
        .from(files)
        .where(and(eq(files.projectId, projectId), sql`${files.kind} in ('code', 'markup', 'config')`, sql`(${sql.join(like, sql` or `)})`))
        .limit(200)
        .all();
      const scored = rows
        .map((r) => {
          const lower = r.path.toLowerCase();
          const hit = words.filter((w) => lower.includes(w));
          return { ...r, hit };
        })
        .sort((a, b) => b.hit.length - a.hit.length || Number(a.isTest) - Number(b.isTest) || a.path.length - b.path.length || a.path.localeCompare(b.path));
      for (const r of scored) push(r.path, r.isTest, `Path matches: ${r.hit.join(", ")}`);
    }

    return { relatedFiles: [...out.values()], indexed: true };
  }
}
