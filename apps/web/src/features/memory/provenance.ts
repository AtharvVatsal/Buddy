import { DOC_SUGGESTION_SOURCE, type Memory, type SessionSummary } from "@buddy/shared";
import { agentName } from "@/features/sessions/SessionViews";
import { timeAgo } from "@/lib/format";

/**
 * A note's provenance, line by line, from what Buddy stores and the rules the server applies. Where Buddy keeps no
 * record (when a note was approved, the commits behind it) the line says so rather than guess.
 */
export interface Line {
  title: string;
  detail: string;
  tone?: "signal" | "quiet";
}

const day = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });
export const onDay = (iso: string) => day.format(new Date(iso));

export function origin(m: Memory): Line {
  if (m.sourceAgent === null) return { title: "Written by you", detail: `On ${onDay(m.createdAt)}.` };
  if (m.sourceAgent === DOC_SUGGESTION_SOURCE) return { title: "Suggested from your docs", detail: `Found by Buddy in the project's docs on ${onDay(m.createdAt)}.` };
  return { title: `Suggested by ${agentName(m.sourceAgent)}`, detail: `On ${onDay(m.createdAt)}.` };
}

export function review(m: Memory): Line {
  if (m.sourceAgent === null) return { title: "Yours, so nothing to review", detail: "Notes you write are used as written." };
  if (m.verified) return { title: "Approved by you", detail: "Buddy doesn't record when." };
  return { title: "Waiting for your review", detail: "No agent sees it until you approve it.", tone: "signal" };
}

/** How the note would reach an agent, by the server's rules (briefing: reviewed, active restrictions and pinned notes). */
function path(m: Memory): string {
  if (m.status === "archived") return m.verified ? "Archived notes are never given." : "Archived notes are never given. Restore it to put it back in the review queue.";
  if (!m.verified) return "It won't be given until you approve it.";
  if (m.status === "outdated") return "It's left out of the session briefing; an agent that asks Buddy can still get it, marked outdated.";
  if (m.category === "restriction" || m.pinned) return "It goes into the session briefing while briefings are on and it fits, and to an agent that asks.";
  return "It's given when an agent asks Buddy and its task or files match. Pin it to put it in the session briefing.";
}

export function delivery(m: Memory): Line {
  const { count, lastAt } = m.givenToAgents;
  if (count > 0) {
    return {
      title: count === 1 ? "Given to an agent once" : `Given to agents ${count} times`,
      detail: `${lastAt ? `Last ${timeAgo(lastAt)}. ` : ""}${path(m)}`,
    };
  }
  return { title: "Never given to an agent", detail: path(m), tone: m.verified && m.status === "active" ? undefined : "quiet" };
}

/** `indexed`: whether the project has an index, without which a missing file can't be told from one never checked. */
export function files(m: Memory, indexed: boolean): Line {
  const n = m.relatedFiles.length;
  if (n === 0) return { title: "No related files", detail: "Add one, and an agent working on that file is given this note.", tone: "quiet" };
  if (!indexed) return { title: "Its files can't be checked yet", detail: "This project hasn't been indexed, so Buddy can't say whether they exist.", tone: "quiet" };
  const missing = m.missingFiles.length;
  if (missing === 0) return { title: n === 1 ? "Its file is in the latest index" : "Its files are in the latest index", detail: "Checked when you opened it." };
  const moved = m.movedFiles.length;
  if (moved === missing)
    return { title: moved === 1 ? (n === 1 ? "Its file was renamed" : "1 of its files was renamed") : `${moved} of its files were renamed`, detail: "Git history shows the new names below. The note may need them.", tone: "signal" };
  return {
    title: `${missing} of ${n} ${n === 1 ? "file isn't" : missing === 1 ? "files isn't" : "files aren't"} in the latest index`,
    detail: moved > 0 ? `${moved} of them ${moved === 1 ? "was" : "were"} renamed. The note may be out of date.` : "Renamed or deleted: the note may be out of date.",
    tone: "signal",
  };
}

export const COMMITS: Line = { title: "Commits aren't linked", detail: "Buddy keeps a note's files, not the commits behind it.", tone: "quiet" };

const SLACK_MS = 10 * 60_000;

/**
 * Recorded sessions that could hold an agent's suggestion: the same agent, running when the note was written. The
 * page then reads their details, where the server lists the notes each session suggested, and links only on a match.
 * Newest first, at most three.
 */
export function sessionCandidates(sessions: SessionSummary[], m: Memory): SessionSummary[] {
  if (m.sourceAgent === null || m.sourceAgent === DOC_SUGGESTION_SOURCE || m.sourceSession === null) return [];
  const at = Date.parse(m.createdAt);
  // No end bound: a session can go quiet and the agent pick up again later. The match itself is the session
  // detail listing the note, so a wider set can only cost a few local requests, never a wrong link.
  return sessions
    .filter((s) => s.agent === m.sourceAgent && Date.parse(s.startedAt) - SLACK_MS <= at)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, 5);
}
