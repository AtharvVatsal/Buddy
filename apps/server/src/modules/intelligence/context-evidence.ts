import { and, desc, eq, sql } from "drizzle-orm";
import { kbCommitFiles, kbCommits, kbDocs, type BuddyDb } from "@buddy/database";
import type { Memory } from "@buddy/shared";
import type { MemoryService } from "../memory/service";
import { toTaskQuery } from "../memory/fts-query";
import { historyFacts, renderFacts } from "./facts";
import { readObjects } from "./git-history";
import { gateEvidence, type EvidenceItem, type GateResult, type OutboundPolicy } from "./outbound";
import { personByIdentity } from "./people";
import type { KnowledgeQueries } from "./queries";

const MAX_MATCHED_COMMITS = 15;
const MAX_RECENT_COMMITS = 10;
const MAX_NOTES = 8;
const MAX_BRANCH_LINES = 10;
const MAX_FILES_PER_COMMIT = 20;
const MAX_MESSAGE_CHARS = 1_200;
const MAX_DOC_CHARS = 3_000;
const MAX_NOTE_CHARS = 1_200;
const MAX_DOCS = 12;
const OVERVIEW_FIRST_COMMITS = 5;
const OVERVIEW_LATEST_COMMITS = 8;
const ASKED_FIRST_COMMITS = 3;
const ASKED_LATEST_COMMITS = 5;

/** What a question asks about the shape of the history, which commits matching its words can't answer. */
export type HistoryIntent = "people" | "start" | "recent" | "merges" | "stages";
const INTENTS: [HistoryIntent, RegExp][] = [
  ["people", /\b(who|whom|whose|authors?|contribut\w*|people|persons?|team|maintainers?|committers?|developers?)\b/i],
  ["start", /\b(start\w*|began|begin\w*|first|origins?|original\w*|initial\w*|founded|founders?|created?)\b/i],
  ["recent", /\b(recent\w*|latest|lately|currently|current|now|today|newest|last)\b/i],
  ["merges", /\b(merg\w*|branch\w*|pull requests?)\b/i],
  ["stages", /\b(develop(ed|ment)?|evol\w*|stages?|phases?|timeline|over time|grew|grown|progress\w*|histor(y|ies))\b/i],
];

/** The history intents of a question, by its words (English only); they only change which evidence ranks first. */
export function historyIntents(question: string): Set<HistoryIntent> {
  return new Set(INTENTS.filter(([, re]) => re.test(question)).map(([intent]) => intent));
}

/** How much each kind of doc counts: for a question, and for explaining the whole project. */
const QUESTION_DOC_SCORES: Record<string, number> = { readme: 80, instructions: 75, adr: 65, other: 50 };
// what the project is (README), then how it developed (milestones, 78) and where it stands (latest commits, 72)
const OVERVIEW_DOC_SCORES: Record<string, number> = { readme: 90, instructions: 66, adr: 60, other: 45 };

interface CommitRow {
  id: number;
  sha: string;
  subject: string;
  body: string;
  committedAt: number;
  author: string | null;
}

/** A piece of evidence that may go into the context, with how useful it is for this question (higher first). */
export interface Candidate {
  item: Omit<EvidenceItem, "id">;
  priority: number;
}

export interface BuiltContext {
  /** What goes to the model, with the ids it may cite (E1, E2… in prompt order). */
  items: EvidenceItem[];
  /** The evidence block: one JSON object per line. */
  prompt: string;
  /** Rough size of the evidence block in tokens. */
  tokens: number;
  /** Evidence that would have been allowed but didn't fit the budget. */
  leftOut: number;
  gate: Omit<GateResult, "items">;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
/** About 3.5 characters per token for English text and code; deliberately on the high side. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3.5);

/**
 * Gathers evidence for a question from the knowledge base, never by re-reading history: commits whose messages match
 * (or the most recent ones when nothing matches), the registered docs (read from Git at their recorded blob), notes,
 * milestone candidates and merged branch lines.
 */
export class EvidenceCollector {
  constructor(
    private readonly db: BuddyDb,
    private readonly memory: Pick<MemoryService, "rankedIds" | "getMany" | "list">,
    private readonly queries: Pick<KnowledgeQueries, "milestones" | "branchLines">,
  ) {}

  /**
   * Evidence for a question. `question` is searched for matching commits, docs and notes; `focus` (the current
   * question, without earlier ones) says what it asks about the history's shape: who (people by commits), how it
   * started (the first commits), what's recent (the latest commits), merges and branches, or how it developed
   * (milestone candidates). The history's counts always go.
   */
  async candidates(projectId: string, root: string, question: string, focus = question): Promise<Candidate[]> {
    const query = toTaskQuery(question);
    const asks = historyIntents(focus);
    const [counts, people] = this.facts(projectId);
    const out: Candidate[] = [
      ...this.commits(projectId, query?.match ?? null),
      ...this.notes(projectId, query?.match ?? null),
      ...this.milestones(projectId).map((m) => (asks.has("stages") ? { ...m, priority: 92 } : m)),
      ...this.branches(projectId).map((b) => (asks.has("merges") ? { ...b, priority: b.priority + 46 } : b)),
      ...(counts ? [{ ...counts, priority: 88 }] : []),
      ...(people ? [{ ...people, priority: asks.has("people") ? 95 : 30 }] : []),
    ];
    if (asks.has("start")) out.push(...this.commitCandidates(projectId, this.ordered(projectId, "first", ASKED_FIRST_COMMITS), (rank) => 94 - rank));
    if (asks.has("recent")) out.push(...this.commitCandidates(projectId, this.ordered(projectId, "latest", ASKED_LATEST_COMMITS), (rank) => 93 - rank));
    out.push(...(await this.docs(projectId, root, query?.terms ?? [], QUESTION_DOC_SCORES)));
    return strongest(out);
  }

  /**
   * Evidence for explaining the whole project to someone new: the README and other docs, every milestone candidate
   * in order, the latest and the first commits, reviewed notes and merged branch lines.
   */
  async overview(projectId: string, root: string): Promise<Candidate[]> {
    const [counts, people] = this.facts(projectId);
    const out: Candidate[] = [
      ...this.milestones(projectId).map((m) => ({ ...m, priority: 78 })),
      ...(counts ? [{ ...counts, priority: 85 }] : []),
      ...(people ? [{ ...people, priority: 60 }] : []),
      ...this.commitCandidates(projectId, this.ordered(projectId, "latest", OVERVIEW_LATEST_COMMITS), () => 72),
      ...this.commitCandidates(projectId, this.ordered(projectId, "first", OVERVIEW_FIRST_COMMITS), () => 68),
      ...this.memory.list(projectId, { statuses: ["active"], verified: true, limit: MAX_NOTES }).map((n) => ({ ...this.noteCandidate(n), priority: 55 })),
      ...this.branches(projectId),
    ];
    out.push(...(await this.docs(projectId, root, [], OVERVIEW_DOC_SCORES)));
    return strongest(out);
  }

  /** The first or the latest commits a branch or tag reaches, by when they were written (author date). */
  private ordered(projectId: string, end: "first" | "latest", limit: number): CommitRow[] {
    const select = { id: kbCommits.id, sha: kbCommits.sha, subject: kbCommits.subject, body: kbCommits.body, committedAt: kbCommits.committedAt, author: kbCommits.authorIdentityId };
    const reachable = and(eq(kbCommits.projectId, projectId), eq(kbCommits.reachable, true));
    const order = end === "first" ? [kbCommits.authoredAt, kbCommits.id] : [desc(kbCommits.authoredAt), kbCommits.id];
    return this.db.select(select).from(kbCommits).where(reachable).orderBy(...order).limit(limit).all();
  }

  /** The history's counts, and people by commits (either missing for a history without commits). */
  private facts(projectId: string): [Candidate | undefined, Candidate | undefined] {
    const items = renderFacts(historyFacts(this.db, projectId));
    const pick = (name: "history" | "contributors") => {
      const item = items.find((i) => i.ref.type === "fact" && i.ref.name === name);
      return item ? { item, priority: 0 } : undefined;
    };
    return [pick("history"), pick("contributors")];
  }

  private commits(projectId: string, match: string | null): Candidate[] {
    const select = { id: kbCommits.id, sha: kbCommits.sha, subject: kbCommits.subject, body: kbCommits.body, committedAt: kbCommits.committedAt, author: kbCommits.authorIdentityId };
    let rows: CommitRow[] = [];
    if (match) {
      rows = this.db.all<CommitRow>(sql`
        SELECT c.id AS id, c.sha AS sha, c.subject AS subject, c.body AS body, c.committed_at AS committedAt, c.author_identity_id AS author
        FROM kb_commits_fts f JOIN kb_commits c ON c.id = f.rowid
        WHERE kb_commits_fts MATCH ${match} AND c.project_id = ${projectId} AND c.reachable = 1
        ORDER BY bm25(kb_commits_fts, 4.0, 1.0) LIMIT ${MAX_MATCHED_COMMITS}`);
    }
    const matched = rows.length > 0;
    if (!matched) {
      rows = this.db
        .select(select)
        .from(kbCommits)
        .where(and(eq(kbCommits.projectId, projectId), eq(kbCommits.reachable, true)))
        .orderBy(desc(kbCommits.committedAt), kbCommits.id)
        .limit(MAX_RECENT_COMMITS)
        .all();
    }
    // the best matches first; recent history is useful but less targeted
    return this.commitCandidates(projectId, rows, (rank) => (matched ? 90 : 45) - rank);
  }

  private commitCandidates(projectId: string, rows: CommitRow[], priority: (rank: number) => number): Candidate[] {
    const people = personByIdentity(this.db, projectId);
    return rows.map((c, rank) => {
      const files = this.db
        .select({ path: kbCommitFiles.path })
        .from(kbCommitFiles)
        .where(and(eq(kbCommitFiles.projectId, projectId), eq(kbCommitFiles.sha, c.sha)))
        .orderBy(kbCommitFiles.path)
        .limit(MAX_FILES_PER_COMMIT)
        .all()
        .map((f) => f.path);
      const person = c.author ? people.get(c.author)?.name : undefined;
      return {
        priority: priority(rank),
        item: {
          ref: { type: "commit", sha: c.sha },
          heading: `commit ${c.sha.slice(0, 7)} · ${iso(c.committedAt)}`,
          fields: [
            { category: "commitMessages", label: "message", text: clip(c.body ? `${c.subject}\n\n${c.body}` : c.subject, MAX_MESSAGE_CHARS) },
            ...(person ? [{ category: "commitMessages" as const, label: "author", text: person }] : []),
            ...(files.length > 0 ? [{ category: "filePaths" as const, label: "files", paths: files }] : []),
          ],
        },
      };
    });
  }

  private notes(projectId: string, match: string | null): Candidate[] {
    const filters = { statuses: ["active" as const, "outdated" as const] };
    const ids = match ? this.memory.rankedIds(projectId, match, filters, MAX_NOTES) : [];
    const notes = ids.length > 0 ? this.memory.getMany(projectId, ids) : this.memory.list(projectId, { ...filters, verified: true, limit: MAX_NOTES });
    return notes.map((n, rank) => ({ ...this.noteCandidate(n), priority: (ids.length > 0 ? 85 : 50) - rank }));
  }

  private noteCandidate(n: Memory): Candidate {
    return {
      priority: 0,
      item: {
        ref: { type: "note", memoryId: n.id },
        heading: `note · ${n.category} · ${n.verified ? "reviewed" : "not reviewed"} · ${n.status}`,
        fields: [
          { category: "noteText", label: "note", text: clip(`${n.title}\n\n${n.content}${n.reason ? `\n\nWhy: ${n.reason}` : ""}`, MAX_NOTE_CHARS) },
          ...(n.relatedFiles.length > 0 ? [{ category: "filePaths" as const, label: "files", paths: n.relatedFiles }] : []),
        ],
      },
    };
  }

  private milestones(projectId: string): Candidate[] {
    return this.queries.milestones(projectId).map((m) => ({
      priority: 70,
      item: {
        ref: { type: "milestone", nodeId: m.id },
        heading: `milestone candidate #${m.index} · ${m.startedAt.slice(0, 10)}..${m.endedAt.slice(0, 10)} · ${m.commits} commits${m.ongoing ? " · ongoing" : ""}${m.ends.length ? ` · ends at: ${m.ends.map((e) => (e.kind === "pause" ? `pause of ${e.days} days` : e.kind === "tag" ? `tag ${e.name}` : `${e.kind} ${e.version}`)).join(", ")}` : ""}`,
        fields: [
          { category: "commitMessages", label: "first and last commits", text: `${m.from.subject}\n…\n${m.to.subject}` },
          { category: "filePaths", label: "busiest modules", paths: m.modules.map((x) => x.module) },
        ],
      },
    }));
  }

  private branches(projectId: string): Candidate[] {
    return this.queries
      .branchLines(projectId)
      .slice(0, MAX_BRANCH_LINES)
      .map((b, rank) => ({
        priority: 40 - rank,
        item: {
          ref: { type: "branch_line", nodeId: b.id },
          heading: `${b.state === "merged" ? "merged branch" : "open branch"}${b.branch ? ` ${b.branch}` : ""} · ${b.commits} commits${b.merge ? ` · merged ${b.merge.authoredAt.slice(0, 10)}` : ""}`,
          fields: [{ category: "commitMessages", label: "tip commit", text: b.tip.subject }],
        },
      }));
  }

  private async docs(projectId: string, root: string, terms: string[], base: Record<string, number>): Promise<Candidate[]> {
    const docs = this.db.select().from(kbDocs).where(eq(kbDocs.projectId, projectId)).orderBy(kbDocs.path).all();
    // root README first, then by kind
    const ranked = docs
      .map((d) => ({ d, score: base[d.kind]! + (d.path.toLowerCase() === "readme.md" ? 5 : 0) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_DOCS);
    const texts = await readObjects(root, ranked.map(({ d }) => d.blobSha));
    if (!texts.ok) return []; // the docs can't be read now; the rest of the evidence still stands
    return ranked.flatMap(({ d, score }, i) => {
      const text = texts.value[i];
      if (text == null) return [];
      const hay = `${d.title ?? ""}\n${text}`.toLowerCase();
      const hits = terms.filter((term) => hay.includes(term)).length;
      return [
        {
          priority: score + Math.min(hits * 5, 15),
          item: {
            ref: { type: "doc", path: d.path, blobSha: d.blobSha },
            heading: `doc · ${d.kind}${d.adrStatus ? ` · status: ${d.adrStatus}` : ""}`,
            subjectPath: d.path,
            fields: [
              { category: "filePaths", label: "path", paths: [d.path] },
              { category: "docText", label: "text", text: clip(text, MAX_DOC_CHARS) },
            ],
          },
        },
      ];
    });
  }
}

/** Each piece of evidence once, at the highest priority any reason gave it: a commit can be both matched and recent. */
function strongest(candidates: readonly Candidate[]): Candidate[] {
  const best = new Map<string, Candidate>();
  for (const c of candidates) {
    const key = JSON.stringify(c.item.ref);
    const seen = best.get(key);
    if (!seen || c.priority > seen.priority) best.set(key, c);
  }
  return [...best.values()];
}

/** One line of the evidence block. JSON, so text from the repository can't pose as structure or as another item. */
function render(item: EvidenceItem): string {
  const obj: Record<string, unknown> = { id: item.id, what: item.heading };
  for (const f of item.fields) obj[f.label] = f.paths ?? f.text;
  return JSON.stringify(obj);
}

/**
 * Applies the data controls, then takes the most useful evidence that fits the token budget, and numbers it in the
 * order the model will see it.
 */
export function buildContext(candidates: readonly Candidate[], policy: OutboundPolicy, budgetTokens: number): BuiltContext {
  const ordered = [...candidates].sort((a, b) => b.priority - a.priority);
  const { items: allowed, ...gate } = gateEvidence(
    ordered.map((c, i) => ({ ...c.item, id: `C${i}` })),
    policy,
  );
  const items: EvidenceItem[] = [];
  const lines: string[] = [];
  let tokens = 0;
  let leftOut = 0;
  for (const candidate of allowed) {
    const item = { ...candidate, id: `E${items.length + 1}` };
    const line = render(item);
    const cost = estimateTokens(line) + 1;
    if (tokens + cost > budgetTokens) {
      leftOut++;
      continue; // a smaller item further down may still fit
    }
    items.push(item);
    lines.push(line);
    tokens += cost;
  }
  return { items, prompt: lines.join("\n"), tokens, leftOut, gate };
}
