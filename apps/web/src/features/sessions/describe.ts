import { AlertTriangle, FileEdit, FilePlus2, FileText, Flag, GitBranch, Hammer, MessageSquare, Package, Play, Search, ShieldAlert, SquareTerminal, FlaskConical, Wrench, type LucideIcon } from "lucide-react";
import type { CommandCategory, SessionEvent } from "@buddy/shared";

export type Tone = "normal" | "bad" | "warn" | "muted";
export type Filter = "all" | "files" | "commands" | "problems";

export interface EventView {
  icon: LucideIcon;
  /** What happened, in plain words. Describes only what was observed. */
  text: string;
  /** The project file the event concerns, shown separately in a monospace face. */
  path: string | null;
  /** What came of it: "failed (exit 3)", "2.4 s"… */
  result: string | null;
  tone: Tone;
  /** Turn and session markers are drawn lighter than tool calls. */
  marker: boolean;
}

const COMMAND_TEXT: Record<CommandCategory, { text: string; icon: LucideIcon }> = {
  test: { text: "Ran a test command", icon: FlaskConical },
  build: { text: "Ran a build", icon: Hammer },
  git: { text: "Ran a git command", icon: GitBranch },
  install: { text: "Installed or changed dependencies", icon: Package },
  lint: { text: "Ran a code check", icon: Wrench },
  run: { text: "Ran a program", icon: Play },
  other: { text: "Ran a command", icon: SquareTerminal },
};

const START_SOURCE: Record<string, string> = { resume: " (resumed)", clear: " (after a clear)", compact: " (after compaction)", fork: " (forked from another session)" };
export const END_REASON: Record<string, string> = { clear: "cleared", logout: "logged out", prompt_input_exit: "exited", resume: "resumed elsewhere" };

export function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s < 10 ? s.toFixed(1) : Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

function friendlyToolName(name: string): string {
  if (name.startsWith("mcp__buddy__buddy_")) return `Asked Buddy: ${name.slice("mcp__buddy__buddy_".length).replaceAll("_", " ")}`;
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  return mcp ? `Used ${mcp[2]!.replaceAll("_", " ")} (${mcp[1]})` : `Used ${name}`;
}

export function describeEvent(e: SessionEvent): EventView {
  switch (e.kind) {
    case "session_start":
      return { icon: Flag, text: `Session started${START_SOURCE[e.source ?? ""] ?? ""}`, path: null, result: null, tone: "muted", marker: true };
    case "session_end":
      return { icon: Flag, text: `Session ended${e.source && END_REASON[e.source] ? ` (${END_REASON[e.source]})` : ""}`, path: null, result: null, tone: "muted", marker: true };
    case "turn_start":
      return { icon: MessageSquare, text: "New request", path: null, result: null, tone: "muted", marker: true };
    case "turn_end":
      return { icon: MessageSquare, text: "Finished responding", path: null, result: null, tone: "muted", marker: true };
    case "tool":
      break;
  }

  const t = e.tool!;
  const where = t.sensitive ? "a file that looks like it holds secrets" : null;
  let icon: LucideIcon = Wrench;
  let text: string;
  let path: string | null = t.path;

  switch (t.kind) {
    case "read":
      icon = FileText;
      text = where ? `Read ${where}` : t.path ? "Read" : "Read a file outside the project";
      break;
    case "write":
      icon = FilePlus2;
      text = where ? `Wrote ${where}` : t.path ? "Wrote" : "Wrote a file outside the project";
      break;
    case "edit":
      icon = FileEdit;
      text = where ? `Edited ${where}` : t.path ? "Edited" : "Edited a file outside the project";
      break;
    case "search":
      icon = Search;
      text = t.name === "WebSearch" || t.name === "WebFetch" ? "Searched the web" : "Searched the project";
      break;
    case "shell": {
      const c = COMMAND_TEXT[t.command?.category ?? "other"];
      icon = c.icon;
      text = c.text;
      break;
    }
    default:
      text = friendlyToolName(t.name);
  }
  if (t.sensitive) {
    icon = ShieldAlert;
    path = null;
  }

  let result: string | null = null;
  // `ok === null` means the agent did not report an outcome (Codex): never "succeeded"; a command says so outright.
  const failed = t.ok === false;
  if (failed) {
    const code = t.command?.exitCode;
    result = t.interrupted ? "interrupted" : t.kind === "shell" ? (code !== null && code !== undefined ? `failed (exit ${code})` : "failed") : "failed";
  } else if (t.ok === true && t.kind === "shell") {
    result = t.command?.category === "test" ? "passed" : "succeeded";
  } else if (t.ok === null && t.kind === "shell") {
    result = "result not reported";
  }
  if (t.durationMs !== null && t.durationMs >= 1000) result = [result, formatDurationMs(t.durationMs)].filter(Boolean).join(" · ");

  return { icon: failed ? AlertTriangle : icon, text, path, result, tone: failed ? "bad" : t.sensitive ? "warn" : "normal", marker: false };
}

export function matchesFilter(e: SessionEvent, filter: Filter): boolean {
  if (filter === "all") return true;
  if (e.kind !== "tool") return false;
  const t = e.tool!;
  if (filter === "files") return t.kind === "read" || t.kind === "write" || t.kind === "edit";
  if (filter === "commands") return t.kind === "shell";
  // only what the agent reported: a secrets-looking name is Buddy's flag, shown on the event itself
  return t.ok === false;
}
