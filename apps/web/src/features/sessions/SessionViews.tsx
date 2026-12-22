import type { SessionSummary } from "@buddy/shared";
import { cn } from "@/lib/cn";

/** Shared session words and marks: the Sessions page, Overview and Memory all say the same thing the same way. */

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

const AGENT_NAME: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex" };
export const agentName = (id: string) => AGENT_NAME[id] ?? id;

/** Buddy's three session states. A quiet session may still be open: it is never called ended. */
export const STATE_LABEL = { active: "Working now", quiet: "No recent activity", ended: "Ended" } as const;

export function StateDot({ state }: { state: SessionSummary["state"] }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        state === "active" && "bg-ok shadow-[0_0_0_3px_var(--color-ok-soft)]",
        state === "quiet" && "border border-signal bg-transparent",
        state === "ended" && "bg-faint",
      )}
    />
  );
}

/** A two-letter mark for the agent, so a list of sessions reads by agent at a glance without relying on colour. */
export function AgentMark({ agent, size = "sm" }: { agent: string; size?: "sm" | "lg" }) {
  const letters = agent === "claude-code" ? "CC" : agent === "codex" ? "CX" : agent.slice(0, 2).toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-control border border-line-strong bg-canvas font-mono font-semibold text-muted",
        size === "sm" ? "size-7 text-meta" : "size-9 text-ui",
      )}
    >
      {letters}
    </span>
  );
}

export function testOutcome(s: SessionSummary): { text: string; tone: "good" | "bad" | "neutral" } | null {
  if (!s.lastTest) return null;
  if (s.lastTest.passed === null) return { text: `Last test command ran, but ${agentName(s.agent)} does not report whether it passed`, tone: "neutral" };
  return s.lastTest.passed ? { text: "Last test command passed", tone: "good" } : { text: `Last test command failed${s.lastTest.exitCode !== null ? ` (exit ${s.lastTest.exitCode})` : ""}`, tone: "bad" };
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/** Time since the session started, as +m:ss (or +h:mm:ss past an hour). */
export function sinceStart(iso: string, startIso: string): string {
  const total = Math.max(0, Math.round((Date.parse(iso) - Date.parse(startIso)) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `+${h}:${String(m).padStart(2, "0")}:${s}` : `+${m}:${s}`;
}
