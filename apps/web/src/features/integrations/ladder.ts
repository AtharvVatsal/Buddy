import type { HooksState, IntegrationScope, IntegrationStatus, Verification } from "@buddy/shared";
import { timeAgo } from "@/lib/format";
import type { AgentUi } from "./agents";

/**
 * What one check found. `attention`: it positively identified something broken or incomplete. `unknown`: it got no
 * usable answer, which is not a failure. `not_needed`: it doesn't apply here. `off`: simply not set up. `info` and
 * `lost`: what was recorded, which never proves the connection healthy or broken.
 */
export type Check = "ok" | "attention" | "unknown" | "not_needed" | "off" | "info" | "lost";
export type RungId = "command" | "hooks-project" | "hooks-user" | "mcp" | "session" | "lost";

export interface Rung {
  id: RungId;
  title: string;
  check: Check;
  text: string;
  file?: string;
  /** What to do about it, when something is broken or unanswered. */
  next?: string;
}

export type HeadlineKind = "working" | "connected" | "attention" | "unknown" | "shared_only" | "not_connected" | "not_found";

export interface Ladder {
  name: string;
  headline: { kind: HeadlineKind; text: string };
  rungs: Rung[];
  /** Any part of Buddy is registered with this agent, so there is something to check or remove. */
  setUp: boolean;
  /** The `next` of every rung that has one, in order. */
  todo: string[];
}

export const CHECK_WORDS: Record<Check, string> = {
  ok: "good",
  attention: "needs attention",
  unknown: "couldn't check",
  not_needed: "not needed",
  off: "not set up",
  info: "for information",
  lost: "activity lost",
};

const HOOKS: Record<Exclude<HooksState, "missing">, { check: Check; text: string }> = {
  installed: { check: "ok", text: "Installed." },
  partial: { check: "attention", text: "Only partly installed." },
  outdated: { check: "attention", text: "Installed, but pointing somewhere else." },
  // the file exists but Buddy couldn't make sense of it, so whether hooks are in it isn't known
  unreadable: { check: "unknown", text: "The settings file can't be read, so Buddy won't touch it." },
};
const SCOPE_TITLE: Record<IntegrationScope, string> = { project: "This project only", user: "All my projects" };
const MCP_SCOPE = { project: "this project", user: "all projects", other: "set up elsewhere" } as const;

const isSet = (s: HooksState) => s === "installed" || s === "partial" || s === "outdated";
/** The server's own words when an agent's command gave no answer; everything else it reports is a finding. */
const NO_ANSWER = /timed out|did not answer/i;

const closed = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);

/** What would get an answer, when an agent's command didn't say whether the MCP server works. */
function unanswered(detail: string | null, name: string): string {
  if (detail && /not trusted/i.test(detail)) return `Open ${name} in this project once and trust the folder, then refresh.`;
  return !detail || NO_ANSWER.test(detail) ? "Refresh to ask again." : "Put that right, then refresh.";
}

/**
 * Reads an agent's status check by check. The server's `overall` only says that the parts exist, so it can call
 * outdated hooks or a server that won't start "connected"; the headline here comes from the checks themselves.
 */
export function climb(s: IntegrationStatus, agent: AgentUi, verification: Verification | null = null): Ladder {
  const { project, user } = s.hooks;
  const hooksSet = isSet(project.state) || isSet(user.state);
  const mcpSet = s.mcp.state === "connected" || s.mcp.state === "registered" || s.mcp.state === "failed" || (s.mcp.state === "unknown" && s.mcp.scope !== null);
  const setUp = hooksSet || mcpSet;
  // one registration serves every project, so on its own it says nothing about this one
  const sharedOnly = agent.sharedMcp && s.mcp.state === "registered" && !hooksSet;
  const mcpSilent = s.mcp.state === "unknown" && s.mcp.scope === null;
  const commandMissing = !s.installed && mcpSilent && new RegExp(`${agent.command} command was not found`, "i").test(s.mcp.detail ?? "");

  const command: Rung = {
    id: "command",
    title: `${agent.name} command`,
    ...(s.installed
      ? { check: "ok" as const, text: s.version ? `Found: ${s.version}.` : "Found." }
      : commandMissing
        ? {
            check: setUp ? ("attention" as const) : ("off" as const),
            text: "Not found on this computer. Hooks can still be set up; the MCP server needs it.",
            ...(setUp ? { next: `Install ${agent.name}'s command line, then reconnect.` } : {}),
          }
        : mcpSilent
          ? { check: "unknown" as const, text: `The ${agent.command} command didn't answer.`, next: "Refresh to ask again." }
          : { check: "ok" as const, text: "Found, but it didn't say its version." }),
  };

  const hooksRung = (scope: IntegrationScope): Rung => {
    const { state, file } = s.hooks[scope];
    const other = s.hooks[scope === "project" ? "user" : "project"].state;
    const base = { id: `hooks-${scope}` as const, title: scope === "project" ? "Hooks for this project" : "Hooks for all projects", file };
    if (state !== "missing") {
      const { check, text } = HOOKS[state];
      const next = check === "attention" ? `Reconnect with “${SCOPE_TITLE[scope]}” to put them right.` : check === "unknown" ? "Fix or remove the file, then refresh." : undefined;
      return { ...base, check, text, ...(next ? { next } : {}) };
    }
    if (isSet(other)) return { ...base, check: "not_needed", text: scope === "project" ? "Not needed: the hooks for all projects run here too." : "Not needed: this project has its own hooks." };
    if (scope === "project" && mcpSet && !sharedOnly && other === "missing")
      return { ...base, check: "attention", text: `Not installed, so Buddy doesn't see what ${agent.name} does here.`, next: "Reconnect to add them." };
    return { ...base, check: "off", text: "Not installed." };
  };

  const where = s.mcp.scope ? ` (${MCP_SCOPE[s.mcp.scope]})` : "";
  const mcp: Rung = {
    id: "mcp",
    title: "MCP server",
    ...{
      connected: { check: "ok" as const, text: `Connected${where}.` },
      registered: { check: "ok" as const, text: `Registered${where}. ${agent.name} starts it when a session begins; Buddy can't test that from outside.` },
      failed: {
        check: "attention" as const,
        text: [agent.mcpFailedPrefix, s.mcp.detail].filter(Boolean).join(": ") || `Registered, but ${agent.name} couldn't use it.`,
        next: "Reconnect to register it again.",
      },
      missing: hooksSet
        ? { check: "attention" as const, text: `Not registered, so ${agent.name} can't read this project's memory.`, next: "Reconnect to register it." }
        : { check: "off" as const, text: "Not registered." },
      unknown: {
        check: "unknown" as const,
        text: s.mcp.detail ? closed(s.mcp.detail.replace(/^[-\s]+/, "")) : `${agent.name} didn't say whether it works.`,
        ...(commandMissing ? {} : { next: unanswered(s.mcp.detail, agent.name) }),
      },
    }[s.mcp.state],
  };

  const session: Rung = {
    id: "session",
    title: "Latest session",
    check: "info",
    text: !s.lastSession ? "None recorded." : s.lastSession.state === "active" ? "Working now." : `Last active ${timeAgo(s.lastSession.lastEventAt)}.`,
  };

  const d = s.droppedEvents;
  const at = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const lost: Rung = {
    id: "lost",
    title: "Lost activity",
    ...(d
      ? {
          check: "lost" as const,
          text: `${d.count === 1 ? "1 event" : `${d.count.toLocaleString("en")} events`} from ${agent.name} ${d.count === 1 ? "wasn't" : "weren't"} recorded ${d.firstAt === d.lastAt ? `on ${at(d.lastAt)}` : `between ${at(d.firstAt)} and ${at(d.lastAt)}`} (${timeAgo(d.lastAt)}): Buddy wasn't running and the backlog the hook keeps was full. The count covers every project, so some may not be from this one.`,
          next: "Keep Buddy running while you work, so sessions are complete.",
        }
      : { check: "info" as const, text: "None reported in the last 30 days." }),
  };

  const rungs = [command, hooksRung("project"), hooksRung("user"), mcp, session, lost];
  const todo = rungs.flatMap((r) => (r.next && r.check !== "lost" ? [r.next] : []));
  const kind = headline();
  return { name: agent.name, headline: { kind, text: kind === "not_found" ? `${agent.name} not found` : HEADLINES[kind] }, rungs, setUp, todo };

  function headline(): HeadlineKind {
    const found = (c: Check) => rungs.some((r) => r.check === c);
    const checked = verification ? checkParts(verification, s).map((p) => p.check) : [];
    if (found("attention")) return "attention";
    const unreadable = project.state === "unreadable" || user.state === "unreadable";
    if (!hooksSet) return unreadable ? "unknown" : sharedOnly ? "shared_only" : commandMissing ? "not_found" : "not_connected";
    if (checked.includes("attention")) return "attention";
    if (command.check === "unknown" || mcp.check === "unknown" || checked.includes("unknown")) return "unknown";
    return s.lastSession?.state === "active" ? "working" : "connected";
  }
}

const HEADLINES: Record<Exclude<HeadlineKind, "not_found">, string> = {
  working: "Working now",
  connected: "Connected",
  attention: "Needs attention",
  unknown: "Couldn't check",
  shared_only: "Not connected in this project",
  not_connected: "Not connected",
};

export interface CheckedPart {
  label: string;
  check: "ok" | "attention" | "unknown";
  message: string;
}

/**
 * A connection check's two answers, telling a failure from no answer. The check itself only says ok or not, so where
 * the status couldn't tell how the MCP server is, a check that didn't pass couldn't either.
 */
export function checkParts(v: Verification, s?: IntegrationStatus): CheckedPart[] {
  const silent = (label: string, message: string) => NO_ANSWER.test(message) || (label === "MCP server" && s?.mcp.state === "unknown");
  return ([["Hooks", v.hooks], ["MCP server", v.mcp]] as const).map(([label, r]) => ({ label, message: r.message, check: r.ok ? "ok" : silent(label, r.message) ? "unknown" : "attention" }));
}

export interface Left {
  id: string;
  title: string;
  check: Check;
  text: string;
  next?: string | undefined;
}

/**
 * What a connect or disconnect in `scope` still has to do, read from the status after it: everything unhealthy after
 * a connect, and only what should be gone and isn't after a disconnect. Empty when it is done.
 */
export function leftToDo(s: IntegrationStatus, agent: AgentUi, mode: "connect" | "disconnect", scope: IntegrationScope, verification: Verification | null = null): Left[] {
  const title = scope === "project" ? "Hooks for this project" : "Hooks for all projects";
  const state = s.hooks[scope].state;
  if (mode === "connect") {
    const left: Left[] = climb(s, agent, verification).rungs.filter((r) => r.next && r.check !== "lost");
    if (state === "missing" && !left.some((r) => r.id === "hooks-project")) left.unshift({ id: `hooks-${scope}`, title, check: "attention", text: "Not installed.", next: "Connect again to add them." });
    if (s.mcp.state === "missing" && !left.some((r) => r.id === "mcp")) left.push({ id: "mcp", title: "MCP server", check: "attention", text: "Not registered.", next: "Connect again to register it." });
    return left;
  }
  const left: Left[] = [];
  if (isSet(state)) left.push({ id: `hooks-${scope}`, title, check: "attention", text: "Still installed.", next: "Disconnect again to remove them." });
  if (state === "unreadable") left.push({ id: `hooks-${scope}`, title, check: "unknown", text: HOOKS.unreadable.text, next: "Fix or remove the file, then refresh." });
  const mine = agent.sharedMcp ? scope === "user" : s.mcp.scope === scope;
  if (s.mcp.scope !== null && mine) left.push({ id: "mcp", title: "MCP server", check: "attention", text: "Still registered.", next: "Disconnect again to remove it." });
  return left;
}

/** What a check result depends on: when this changes, an earlier result no longer describes the connection. */
export const connectionKey = (s: IntegrationStatus) => JSON.stringify([s.installed, s.hooks.project.state, s.hooks.user.state, s.mcp.state, s.mcp.scope]);

const PHRASE: Record<HeadlineKind, { short: string; sentence: string }> = {
  working: { short: "working now", sentence: "is working now" },
  connected: { short: "connected", sentence: "is connected" },
  attention: { short: "needs attention", sentence: "needs attention" },
  unknown: { short: "couldn't be checked", sentence: "couldn't be fully checked" },
  shared_only: { short: "not connected in this project", sentence: "is not connected in this project" },
  not_connected: { short: "not connected", sentence: "is not connected" },
  not_found: { short: "not found", sentence: "wasn't found on this computer" },
};

/** "Claude Code is connected." */
export const sentence = (l: Ladder) => `${l.name} ${PHRASE[l.headline.kind].sentence}.`;

/** Every agent in one line, with the most pressing state's tone. `stale`: the last read failed, so this is what was known before. */
export function agentsSummary(ladders: readonly Ladder[], stale = false): { tone: "attention" | "unknown" | "ok" | "off"; label: string } {
  const has = (...kinds: HeadlineKind[]) => ladders.some((l) => kinds.includes(l.headline.kind));
  return {
    tone: stale ? "unknown" : has("attention") ? "attention" : has("unknown") ? "unknown" : has("working", "connected") ? "ok" : "off",
    label: `Agents${stale ? ", last known" : ""}: ${ladders.map((l) => `${l.name} ${PHRASE[l.headline.kind].short}`).join(", ")}`,
  };
}
