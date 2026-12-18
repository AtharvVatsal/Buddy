import { ATTENTION_SENSITIVE_DAYS, type AttentionItem, type AttentionList, type ChangeAnalysis, type Memory } from "@buddy/shared";
import type { ChangeService } from "../codeintel/changes";
import type { MemoryService } from "../memory/service";
import type { SessionService } from "../sessions/service";

const EVIDENCE_MAX = 5;
const DAY = 86_400_000;
/** Notes scanned for missing files; projects have hundreds, so this covers them in one query. */
const NOTES_SCANNED = 500;

export interface AttentionDeps {
  memory: Pick<MemoryService, "list" | "unreviewedCount">;
  sessions: Pick<SessionService, "list">;
  changes: Pick<ChangeService, "analyze">;
  clock?: () => number;
  /** Errors from one source are logged and reported as unavailable; they never fail the whole list. */
  onError?: (source: string, err: unknown) => void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Collects what needs the developer, from data Buddy already holds. Nothing is stored and nothing is inferred
 * beyond what each source says: an item is gone as soon as its cause is (see `AttentionListSchema`).
 */
/** A missing file as Attention names it: with its new name when the history shows a rename. */
function describeMissing(m: Memory, path: string): string {
  const moved = m.movedFiles.find((f) => f.from === path);
  return moved ? `${path} (renamed to ${moved.to})` : path;
}
const onlyRenamed = (m: Memory) => m.missingFiles.every((f) => m.movedFiles.some((x) => x.from === f));

export class AttentionService {
  private readonly clock: () => number;

  constructor(private readonly deps: AttentionDeps) {
    this.clock = deps.clock ?? Date.now;
  }

  async list(projectId: string): Promise<AttentionList> {
    const items: AttentionItem[] = [];
    const unavailable: string[] = [];
    const attempt = <T>(source: string, fn: () => T): T | null => {
      try {
        return fn();
      } catch (err) {
        this.deps.onError?.(source, err);
        unavailable.push(source);
        return null;
      }
    };

    let analysis: ChangeAnalysis | null = null;
    try {
      analysis = await this.deps.changes.analyze(projectId);
    } catch (err) {
      this.deps.onError?.("uncommitted changes", err);
      unavailable.push("uncommitted changes");
    }
    if (analysis) items.push(...changeItems(analysis));
    attempt("recorded sessions", () => items.push(...this.sessionItems(projectId)));
    attempt("notes", () => items.push(...this.noteItems(projectId)));

    // danger before warn; within a tone, the order the sources were added (most actionable first)
    const order = { danger: 0, warn: 1 } as const;
    return { items: items.map((it, i) => ({ it, i })).sort((a, b) => order[a.it.tone] - order[b.it.tone] || a.i - b.i).map((x) => x.it), unavailable };
  }

  private sessionItems(projectId: string): AttentionItem[] {
    const out: AttentionItem[] = [];
    const sessions = this.deps.sessions.list(projectId, 100);

    // The newest test result decides: an older failure that a later run fixed is not news.
    const withTest = sessions.filter((s) => s.lastTest !== null && s.lastTest.passed !== null).sort((a, b) => Date.parse(b.lastTest!.at) - Date.parse(a.lastTest!.at));
    const latest = withTest[0];
    if (latest && latest.lastTest!.passed === false) {
      const code = latest.lastTest!.exitCode;
      out.push({
        kind: "failing_test",
        tone: "danger",
        title: "The latest test run failed",
        detail: `The newest command that looked like a test run in a recorded agent session failed${code !== null ? ` (exit code ${code})` : ""}, and no later run has passed.`,
        evidence: [],
        action: { label: "Open the session", to: `/sessions?s=${latest.id}` },
        at: latest.lastTest!.at,
      });
    }

    const since = this.clock() - ATTENTION_SENSITIVE_DAYS * DAY;
    const sensitive = sessions.filter((s) => s.touchedSensitive && Date.parse(s.lastEventAt) >= since).sort((a, b) => Date.parse(b.lastEventAt) - Date.parse(a.lastEventAt));
    if (sensitive.length > 0) {
      out.push({
        kind: "sensitive_files",
        tone: "warn",
        title: sensitive.length === 1 ? "An agent touched a sensitive file" : `Agents touched sensitive files in ${sensitive.length} sessions`,
        // the file's name is never stored, so it can't be shown — only that it looked like a secret
        detail: `In the last ${ATTENTION_SENSITIVE_DAYS} days, ${plural(sensitive.length, "recorded session")} read or changed a file whose name looks like it holds secrets. Buddy doesn't keep the name.`,
        evidence: [],
        action: { label: "Open the session", to: `/sessions?s=${sensitive[0]!.id}` },
        at: sensitive[0]!.lastEventAt,
      });
    }
    return out;
  }

  private noteItems(projectId: string): AttentionItem[] {
    const out: AttentionItem[] = [];
    const unreviewed = this.deps.memory.unreviewedCount(projectId);
    if (unreviewed > 0) {
      const examples = this.deps.memory.list(projectId, { verified: false, limit: EVIDENCE_MAX }).filter((m) => m.status !== "archived");
      out.push({
        kind: "unreviewed_notes",
        tone: "warn",
        title: `${plural(unreviewed, "suggested note")} ${unreviewed === 1 ? "awaits" : "await"} your review`,
        detail: "Notes suggested by agents or from your docs reach agents only after you mark them as verified.",
        evidence: examples.map((m) => ({ text: m.title, to: `/memory?m=${m.id}` })),
        action: { label: "Review them", to: "/memory?review=1" },
        at: null,
      });
    }

    const stale = this.deps.memory.list(projectId, { status: "active", limit: NOTES_SCANNED }).filter((m) => m.missingFiles.length > 0);
    if (stale.length > 0) {
      out.push({
        kind: "missing_files",
        tone: "warn",
        title: stale.every(onlyRenamed)
          ? `${plural(stale.length, "note")} ${stale.length === 1 ? "refers" : "refer"} to files that were renamed`
          : `${plural(stale.length, "note")} ${stale.length === 1 ? "refers" : "refer"} to files that no longer exist`,
        detail: stale.some((m) => m.movedFiles.length > 0)
          ? "Their linked files are not in the latest index under those names. Where the Git history shows a rename, the new name is given; update the note so agents get the right file."
          : "Their linked files are not in the latest index: they may have been renamed or deleted, and the note may be out of date.",
        evidence: stale.slice(0, EVIDENCE_MAX).map((m) => ({ text: `${m.title} — ${m.missingFiles.map((f) => describeMissing(m, f)).join(", ")}`, to: `/memory?m=${m.id}` })),
        action: { label: "Open the first note", to: `/memory?m=${stale[0]!.id}` },
        at: null,
      });
    }
    return out;
  }
}

function changeItems(c: ChangeAnalysis): AttentionItem[] {
  const out: AttentionItem[] = [];
  if (c.risk?.level === "high") {
    out.push({
      kind: "high_attention_change",
      tone: "danger",
      title: `Uncommitted changes need a careful look (${c.risk.score}/100)`,
      detail: `${plural(c.changed.length, "file")} changed. ${c.risk.note}`,
      evidence: c.risk.factors
        .filter((f) => f.points > 0)
        .sort((a, b) => b.points - a.points)
        .slice(0, EVIDENCE_MAX)
        .map((f) => ({ text: `+${f.points} ${f.label}`, to: null })),
      action: { label: "Open Changes", to: "/changes" },
      at: c.testEvidence.changedAt,
    });
  }
  if (c.decisionChecks.length > 0) {
    out.push({
      kind: "decisions_touched",
      tone: "warn",
      title: `Your changes touch ${plural(c.decisionChecks.length, "recorded decision")}`,
      detail: "These notes are about files that changed. Buddy can't tell whether the change agrees with them.",
      evidence: c.decisionChecks.slice(0, EVIDENCE_MAX).map((d) => ({ text: `${d.title} — ${d.paths.join(", ")}`, to: `/memory?m=${d.id}` })),
      action: { label: "Open Changes", to: "/changes" },
      at: c.testEvidence.changedAt,
    });
  }
  return out;
}
