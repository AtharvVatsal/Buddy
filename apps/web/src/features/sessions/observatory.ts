import type { CommandCategory, ContextDelivery, SessionDetail, SessionEvent, SessionSummary } from "@buddy/shared";
import { plural } from "@/lib/format";
import { END_REASON } from "./describe";
import { formatDuration } from "./SessionViews";

const AGENT_NAME: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex" };
const nameOf = (agent: string) => AGENT_NAME[agent] ?? agent;

/** How the timeline draws an event. `test` is a command Buddy classified as a test, whatever its result. */
export type EventCategory = "start" | "end" | "request" | "read" | "change" | "command" | "test" | "problem" | "other";

export function category(e: SessionEvent): EventCategory {
  if (e.kind === "session_start") return "start";
  if (e.kind === "session_end") return "end";
  if (e.kind !== "tool" || !e.tool) return "request";
  const t = e.tool;
  if (t.kind === "shell" && t.command?.category === "test") return "test";
  if (t.ok === false) return "problem";
  if (t.kind === "shell") return "command";
  if (t.kind === "read") return "read";
  if (t.kind === "write" || t.kind === "edit") return "change";
  return "other";
}

export interface Outcome {
  word: "Succeeded" | "Failed" | "Interrupted" | "Not reported";
  /** Who established it, and what it means. */
  detail: string;
}

/** The outcome exactly as the agent reported it. `ok: null` (Codex, always) is never read as success. */
export function outcome(e: SessionEvent, agent: string): Outcome {
  const t = e.tool;
  const who = nameOf(agent);
  if (!t || t.ok === null) return { word: "Not reported", detail: `${who} doesn't tell Buddy whether a tool call succeeded.` };
  if (t.ok) return { word: "Succeeded", detail: t.kind === "shell" ? `${who} reported success, which for a command means exit code 0.` : `${who} reported success.` };
  if (t.interrupted) return { word: "Interrupted", detail: `${who} reported that the call was interrupted.` };
  if (t.kind !== "shell") return { word: "Failed", detail: `${who} reported a failure.` };
  const code = t.command?.exitCode;
  return { word: "Failed", detail: code === null || code === undefined ? `${who} reported a failure without an exit code.` : `${who} reported a failure with exit code ${code}.` };
}

export interface TouchedFile {
  path: string;
  reads: number;
  /** Writes and edits that weren't reported as failed. */
  changes: number;
  /** Writes and edits reported as failed. */
  failed: number;
  first: string;
  last: string;
}

/** Project files this session's events name, in the order they first appear; files Buddy kept no name for are only counted. */
export function filesTouched(events: SessionEvent[]): { files: TouchedFile[]; outside: number; sensitive: number } {
  const byPath = new Map<string, TouchedFile>();
  let outside = 0;
  let sensitive = 0;
  for (const e of events) {
    const t = e.tool;
    if (!t) continue;
    if (t.sensitive) {
      sensitive++;
      continue;
    }
    if (t.kind !== "read" && t.kind !== "write" && t.kind !== "edit") continue;
    if (!t.path) {
      outside++;
      continue;
    }
    const f = byPath.get(t.path) ?? { path: t.path, reads: 0, changes: 0, failed: 0, first: e.at, last: e.at };
    if (t.kind === "read") f.reads++;
    else if (t.ok === false) f.failed++;
    else f.changes++;
    f.last = e.at;
    byPath.set(t.path, f);
  }
  return { files: [...byPath.values()], outside, sensitive };
}

const COMMAND_LABEL: Record<CommandCategory, string> = {
  test: "Test commands",
  build: "Builds",
  git: "Git commands",
  install: "Dependency changes",
  lint: "Code checks",
  run: "Programs run",
  other: "Other commands",
};

export interface CommandRow {
  category: CommandCategory;
  label: string;
  count: number;
  succeeded: number;
  failed: number;
  unreported: number;
}

/** Commands by Buddy's reading of their name, with results as the agent reported them. */
export function commandsRun(events: SessionEvent[]): CommandRow[] {
  const rows = new Map<CommandCategory, CommandRow>();
  for (const e of events) {
    const t = e.tool;
    if (!t || t.kind !== "shell") continue;
    const c = t.command?.category ?? "other";
    const r = rows.get(c) ?? { category: c, label: COMMAND_LABEL[c], count: 0, succeeded: 0, failed: 0, unreported: 0 };
    r.count++;
    if (t.ok === null) r.unreported++;
    else if (t.ok) r.succeeded++;
    else r.failed++;
    rows.set(c, r);
  }
  return [...rows.values()];
}

export type TimelineItem =
  | { type: "event"; key: string; at: string; event: SessionEvent }
  | { type: "delivery"; key: string; at: string; delivery: ContextDelivery }
  | { type: "note"; key: string; at: string; note: SessionDetail["suggestedMemories"][number] };

/**
 * The agent's events with Buddy's own records of the session among them, by time. A suggested note is placed only
 * once its creation time is known (`noteTimes`): never at a guessed time.
 */
export function timelineItems(detail: SessionDetail, noteTimes: Record<string, string>): TimelineItem[] {
  const items: TimelineItem[] = [
    ...detail.events.map((event): TimelineItem => ({ type: "event", key: `e${event.seq}`, at: event.at, event })),
    ...detail.deliveries.map((delivery): TimelineItem => ({ type: "delivery", key: `d${delivery.id}`, at: delivery.at, delivery })),
    ...detail.suggestedMemories.flatMap((note): TimelineItem[] => (noteTimes[note.id] ? [{ type: "note", key: `n${note.id}`, at: noteTimes[note.id]!, note }] : [])),
  ];
  // stable: at the same instant the agent's event comes first
  return items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (dayKey(d) === dayKey(now)) return "Today";
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (dayKey(d) === dayKey(y)) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

export function groupByDay(sessions: SessionSummary[], now = new Date()): { label: string; sessions: SessionSummary[] }[] {
  const groups: { label: string; sessions: SessionSummary[] }[] = [];
  for (const s of sessions) {
    const label = dayLabel(s.startedAt, now);
    const last = groups.at(-1);
    if (last?.label === label) last.sessions.push(s);
    else groups.push({ label, sessions: [s] });
  }
  return groups;
}

/**
 * Does a session match a search? By agent name from the summary; by touched file only from its events, so without
 * them the answer is `null` (not known yet), never a no.
 */
export function matchSession(s: SessionSummary, query: string, events: SessionEvent[] | undefined): { match: boolean | null; file: string | null } {
  const q = query.trim().toLowerCase();
  if (!q || nameOf(s.agent).toLowerCase().includes(q) || s.agent.toLowerCase().includes(q)) return { match: true, file: null };
  if (!events) return { match: null, file: null };
  const hit = events.find((e) => e.tool?.path?.toLowerCase().includes(q));
  return hit ? { match: true, file: hit.tool!.path } : { match: false, file: null };
}

export type SessionDuration = { label: string; value: string; established: boolean; why?: string };

/**
 * How long a session took, in the words its state allows. The server's figure is the span from the start to the
 * last event (or the reported end). Only an ended session "lasted" it; a working one has been "active for" it; a quiet
 * one may have been closed at any point after its last event, so all Buddy knows is how far its recorded activity spans.
 * A session with nothing after its first instant has no span at all, which is not the same as a duration of 0.
 */
export function sessionDuration(s: SessionSummary): SessionDuration {
  if (s.state === "ended") return { label: "Lasted", value: s.durationSeconds === 0 ? "under a second" : formatDuration(s.durationSeconds), established: true };
  if (s.durationSeconds === 0) {
    const why = s.lastEventAt === s.startedAt ? "only the session's start was recorded" : "everything recorded happened within one second";
    return { label: "Duration", value: "Not established", established: false, why };
  }
  return { label: s.state === "active" ? "Active for" : "Recorded activity spanned", value: formatDuration(s.durationSeconds), established: true };
}

/** The same, inside a sentence: "lasted 12 min", "duration not established". */
export const durationPhrase = (d: SessionDuration) => (d.established ? `${d.label.toLowerCase()} ${d.value}` : "duration not established");

/** The state, in Buddy's three words, and what each means for this session. A quiet session is never called ended. */
export function stateSentence(s: SessionSummary): string {
  const who = nameOf(s.agent);
  if (s.state === "active") return "Working now: its last event arrived less than 3 minutes ago.";
  if (s.state === "quiet") return `No recent activity: nothing for more than 3 minutes, and ${who} hasn't reported an end. It may still be open, or it was closed without reporting one.`;
  const why = s.endReason ? END_REASON[s.endReason] : undefined;
  return `Ended: ${who} reported the session ended${why ? ` (${why})` : ""}.`;
}

/** What this record can't tell you: always the things Buddy never records, then what applies to this session. */
export function limitations(detail: SessionDetail, context: { droppedEvents: number | null; retentionDays: number | null }): string[] {
  const s = detail.session;
  const who = nameOf(s.agent);
  const out = [
    "Buddy doesn't record prompts, the agent's replies, command text, command output or file contents. A request shows only when it started and ended.",
    "Command kinds such as “test” are Buddy's reading of the command's name. The command itself never reaches Buddy.",
    "Files outside the project, and files whose names look like they hold secrets, are recorded without a name.",
  ];
  if (s.counts.unreportedOutcomes > 0) {
    const n = s.counts.unreportedOutcomes;
    out.push(`${plural(n, "tool call")} ${n === 1 ? "has" : "have"} no outcome: ${who} doesn't tell Buddy whether a call succeeded, so problems can only count what was reported.`);
  }
  if (s.agent === "codex") {
    out.push("Codex doesn't report how long a call took.");
    out.push("Codex doesn't tell Buddy which session a note or an answer belongs to, so only the briefing at the start can be tied to this session.");
  }
  if (s.agent === "claude-code") out.push("Claude Code reports an exit code only when a command fails. Success means exit code 0.");
  if (detail.truncated) out.push("Only the most recent 2,000 events are shown. The session's earlier events aren't shown here, though the counts include them.");
  if (context.droppedEvents) out.push(`${who}'s hook dropped ${plural(context.droppedEvents, "event")} in the last 30 days because its backlog was full. Some may belong to this session.`);
  out.push(context.retentionDays ? `Sessions are deleted after ${plural(context.retentionDays, "day")}, as set in Settings.` : "Sessions are kept until you delete them, as set in Settings.");
  return out;
}
