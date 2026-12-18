import { Lead } from "@/components/ui/lead";
import { AlertTriangle, BookOpen, ShieldAlert, StickyNote } from "lucide-react";
import { Link } from "react-router-dom";
import type { DeliveryChannel, SessionDetail, SessionEvent, SessionSummary } from "@buddy/shared";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { describeEvent, matchesFilter, type Filter, type Tone } from "./describe";

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

const AGENT_NAME: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex" };
export const agentName = (id: string) => AGENT_NAME[id] ?? id;

const STATE_LABEL = { active: "Working now", quiet: "No recent activity", ended: "Ended" } as const;

export function StateDot({ state }: { state: SessionSummary["state"] }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", state === "active" && "bg-ok shadow-[0_0_0_3px_var(--color-ok-soft)]", state === "quiet" && "bg-signal", state === "ended" && "bg-faint")}
    />
  );
}

export function testOutcome(s: SessionSummary): { text: string; tone: "good" | "bad" | "neutral" } | null {
  if (!s.lastTest) return null;
  if (s.lastTest.passed === null) return { text: `Last test command ran, but ${agentName(s.agent)} does not report whether it passed`, tone: "neutral" };
  return s.lastTest.passed ? { text: "Last test command passed", tone: "good" } : { text: `Last test command failed${s.lastTest.exitCode !== null ? ` (exit ${s.lastTest.exitCode})` : ""}`, tone: "bad" };
}

export function SessionList({ sessions, selectedId, onSelect }: { sessions: SessionSummary[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <ul aria-label="Sessions" className="divide-y divide-line/70 border-y border-line/70">
      {sessions.map((s) => {
        const selected = s.id === selectedId;
        const test = testOutcome(s);
        return (
          <li key={s.id}>
            <button type="button" aria-current={selected ? "true" : undefined} onClick={() => onSelect(s.id)} className={cn("relative block w-full px-4 py-3.5 text-left transition-colors", selected ? "bg-raised" : "hover:bg-surface")}>
              {selected ? <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-accent" /> : null}
              <span className="flex items-center gap-2.5">
                <StateDot state={s.state} />
                <span className="text-[14px] font-medium">{agentName(s.agent)}</span>
                <span className={cn("text-[12px]", s.state === "active" ? "font-medium text-ok" : "text-faint")}>{STATE_LABEL[s.state]}</span>
              </span>
              <span className="mt-1 block text-[13px] text-muted">
                Started <time dateTime={s.startedAt} title={new Date(s.startedAt).toLocaleString()}>{timeAgo(s.startedAt)}</time>
                {" · "}
                {formatDuration(s.durationSeconds)}
              </span>
              <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-faint">
                <span>{plural(s.counts.toolCalls, "tool call")}</span>
                <span>{plural(s.counts.filesChanged, "file")} changed</span>
                {s.counts.failures > 0 ? <span className="text-danger">{plural(s.counts.failures, "problem")}</span> : null}
                {test ? <span className={test.tone === "good" ? "text-ok" : "text-danger"}>{test.text}</span> : null}
                {s.touchedSensitive ? <span className="inline-flex items-center gap-1 text-signal"><ShieldAlert className="size-3" aria-hidden /> secrets-looking file touched</span> : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const TONE_CLASS: Record<Tone, string> = { normal: "text-fg/90", bad: "text-danger", warn: "text-signal", muted: "text-faint" };

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function Timeline({ events, filter }: { events: SessionEvent[]; filter: Filter }) {
  const shown = events.filter((e) => matchesFilter(e, filter));
  if (shown.length === 0) return <p className="py-6 text-sm text-muted">Nothing in this session matches that filter.</p>;
  return (
    <ol aria-label="Session timeline" className="relative">
      <span aria-hidden className="absolute bottom-2 left-[111px] top-2 w-px bg-line" />
      {shown.map((e) => {
        const v = describeEvent(e);
        const Icon = v.icon;
        return (
          <li key={e.seq} className={cn("relative flex items-start gap-3 py-1.5", v.marker && "py-2.5")}>
            <time dateTime={e.at} className="w-[86px] shrink-0 whitespace-nowrap pt-[3px] text-right font-mono text-[11.5px] tabular-nums text-faint">
              {clock(e.at)}
            </time>
            <span className={cn("relative z-10 mt-[3px] grid size-[18px] shrink-0 place-items-center rounded-full bg-canvas", TONE_CLASS[v.tone])}>
              <Icon className="size-[14px]" strokeWidth={1.7} aria-hidden />
            </span>
            <p className={cn("min-w-0 flex-1 break-words text-[13.5px] leading-snug", TONE_CLASS[v.tone], v.marker && "text-[12.5px]")}>
              {v.text}
              {v.path ? <> <code className="rounded bg-raised px-1.5 py-0.5 font-mono text-[12.5px] text-fg">{v.path}</code></> : null}
              {v.result ? <span className={cn("ml-2 text-[12.5px]", v.tone === "bad" ? "font-medium text-danger" : "text-faint")}>{v.result}</span> : null}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "changes", label: "Changes" },
  { id: "commands", label: "Commands" },
  { id: "problems", label: "Problems" },
];

const CHANNEL_LABEL: Record<DeliveryChannel, string> = {
  briefing: "Briefing at session start",
  context: "Asked for context (buddy_get_context)",
  search: "Searched notes",
  decisions: "Asked for decisions",
  impact: "Notes with a change-impact answer",
};

/** What Buddy handed this session. Only what was given: whether the agent acted on it is not something Buddy can see. */
function GivenContext({ detail }: { detail: SessionDetail }) {
  const codex = detail.session.agent === "codex";
  const given = detail.deliveries;
  return (
    <section aria-labelledby="given-heading">
      <h3 id="given-heading" className="flex items-center gap-1.5 text-[13px] font-medium text-muted">
        <BookOpen className="size-3.5" aria-hidden /> Context Buddy gave this session
      </h3>
      {given.length === 0 ? (
        <p className="mt-1.5 text-[13px] text-muted">
          {codex ? "No briefing reached this session." : "Nothing: there was no briefing at the start, and the agent didn't ask Buddy for notes."}
        </p>
      ) : (
        <ul className="mt-1.5 space-y-2">
          {given.map((d) => (
            <li key={d.id} className="text-[13.5px]">
              <span className="text-muted">
                <time dateTime={d.at}>{new Date(d.at).toLocaleTimeString()}</time> · {CHANNEL_LABEL[d.channel]} · {d.noteCount === 0 ? "no notes matched" : plural(d.noteCount, "note")}
                {d.noteCount > d.notes.length ? ` (${d.noteCount - d.notes.length} deleted since)` : ""}
              </span>
              {d.notes.length > 0 ? (
                <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                  {d.notes.map((n) => (
                    <Link key={n.id} to={`/memory?m=${n.id}`} className="text-fg underline decoration-faint hover:decoration-fg underline-offset-2">
                      {n.title}
                    </Link>
                  ))}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {codex ? (
        <p className="mt-1.5 text-[12px] text-faint">Codex doesn't tell Buddy's MCP server which session a request comes from, so only the briefing at the start can be shown here.</p>
      ) : null}
    </section>
  );
}

/** A failed test run, or problems the agent reported, lead the session. Informational: nothing to resolve here. */
function SessionLead({ session: s, test }: { session: SessionDetail["session"]; test: ReturnType<typeof testOutcome> }) {
  const failedTest = test?.tone === "bad";
  if (!failedTest && s.counts.failures === 0) return null;
  return (
    <Lead id="session-lead" label="Needs your attention" tone="danger" title={failedTest ? `${test!.text}.` : `${plural(s.counts.failures, "problem")} reported`}>
      <p>
        {failedTest && s.counts.failures > 0 ? `${plural(s.counts.failures, "problem")} reported in all. ` : ""}
        Choose Problems below to see {s.counts.failures === 1 ? "it" : "them"} in the timeline.
      </p>
    </Lead>
  );
}

export function SessionPanel({ detail, filter, onFilter }: { detail: SessionDetail; filter: Filter; onFilter: (f: Filter) => void }) {
  const { session: s } = detail;
  const test = testOutcome(s);
  const count = (f: Filter) => detail.events.filter((e) => matchesFilter(e, f)).length;

  return (
    <article aria-labelledby="session-title" className="space-y-6">
      <header>
        <div className="flex items-center gap-2.5">
          <StateDot state={s.state} />
          <h2 id="session-title" className="text-xl font-semibold tracking-tight">
            {agentName(s.agent)} session
          </h2>
          <span className={cn("text-[13px]", s.state === "active" ? "font-medium text-ok" : "text-faint")}>{STATE_LABEL[s.state]}</span>
        </div>
        <p className="mt-1 text-sm text-muted">
          Started {new Date(s.startedAt).toLocaleString()} · {s.state === "ended" ? "lasted" : "active for"} {formatDuration(s.durationSeconds)}
          {s.endReason && s.state === "ended" ? "" : ""}
        </p>
      </header>

      <SessionLead session={s} test={test} />

      <dl className="flex flex-wrap gap-x-9 gap-y-4">
        {[
          ["Tool calls", s.counts.toolCalls],
          ["Files changed", s.counts.filesChanged],
          ["Files read", s.counts.filesRead],
          ["Commands", s.counts.commands],
          ["Problems", s.counts.failures],
        ].map(([label, value]) => (
          <div key={label as string}>
            <dd className={cn("text-[22px] font-semibold leading-none tracking-tight tabular-nums", label === "Problems" && (value as number) > 0 && "text-danger")}>{value}</dd>
            <dt className="mt-1.5 text-[13px] text-muted">{label}</dt>
          </div>
        ))}
      </dl>

      <div className="space-y-1.5 text-[13px]">
        <p className={cn(test ? (test.tone === "good" ? "text-ok" : test.tone === "bad" ? "text-danger" : "text-muted") : "text-muted")}>
          {test ? test.text : "No test command was observed."}
          {s.counts.testsRun > 0 ? (
            <span className="text-faint">
              {" "}
              · {s.counts.testsPassed} passed, {s.counts.testsFailed} failed{s.counts.testsUnreported > 0 ? `, ${s.counts.testsUnreported} result not reported` : ""} of {s.counts.testsRun}
            </span>
          ) : null}
        </p>
        {s.counts.unreportedOutcomes > 0 ? (
          <p className="text-muted">
            {agentName(s.agent)} does not tell Buddy whether a tool call succeeded, so {plural(s.counts.unreportedOutcomes, "call")} here have no result and "Problems" can only count what was reported.
          </p>
        ) : null}
        {s.touchedSensitive ? (
          <p className="flex items-center gap-1.5 text-signal">
            <AlertTriangle className="size-3.5" aria-hidden /> The agent touched a file whose name looks like it holds secrets. Buddy kept the fact, not the file name.
          </p>
        ) : null}
        <p className="text-faint">Commands are sorted into kinds by their name, so "test command" is Buddy's reading of the command. Results are the exit codes the agent's tool reported.</p>
      </div>

      <GivenContext detail={detail} />

      {detail.suggestedMemories.length > 0 ? (
        <section aria-labelledby="suggested-heading">
          <h3 id="suggested-heading" className="flex items-center gap-1.5 text-[13px] font-medium text-muted">
            <StickyNote className="size-3.5" aria-hidden /> Notes suggested in this session
          </h3>
          <ul className="mt-1.5 space-y-1">
            {detail.suggestedMemories.map((m) => (
              <li key={m.id} className="text-[13.5px]">
                <Link to={`/memory?m=${m.id}`} className="text-fg underline decoration-faint hover:decoration-fg underline-offset-2">
                  {m.title}
                </Link>
                <span className={cn("ml-2 text-[12px]", m.verified ? "text-ok" : "text-signal")}>{m.verified ? "approved" : "waiting for your review"}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div>
        <div role="group" aria-label="Filter the timeline" className="mb-3 inline-flex rounded-control border border-line-strong bg-surface p-0.5">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => onFilter(f.id)} className={cn("h-8 rounded-[6px] px-3 text-[13px] font-medium transition-colors", filter === f.id ? "bg-raised text-fg" : "text-muted hover:text-fg")}>
              {f.label} <span className="tabular-nums text-faint">{count(f.id)}</span>
            </button>
          ))}
        </div>
        {detail.truncated ? <p className="mb-2 text-[13px] text-signal">This session is long, so only the most recent events are shown.</p> : null}
        <Timeline events={detail.events} filter={filter} />
      </div>
    </article>
  );
}
