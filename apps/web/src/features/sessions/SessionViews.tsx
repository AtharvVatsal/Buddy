import { Lead } from "@/components/ui/lead";
import { AlertTriangle, BookOpen, ShieldAlert, StickyNote } from "lucide-react";
import { Link } from "react-router-dom";
import type { DeliveryChannel, SessionDetail, SessionEvent, SessionSummary } from "@buddy/shared";
import { arrowList } from "@/lib/arrowList";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { useLayout } from "@/store/layout";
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
    <ul aria-label="Sessions" onKeyDown={arrowList(onSelect)} className="divide-y divide-line overflow-hidden rounded-panel bg-surface">
      {sessions.map((s) => {
        const selected = s.id === selectedId;
        const test = testOutcome(s);
        return (
          <li key={s.id}>
            <button
              type="button"
              data-row={s.id}
              aria-current={selected ? "true" : undefined}
              onClick={() => onSelect(s.id)}
              className={cn("relative block w-full px-4 py-3.5 text-left transition-colors duration-[120ms]", selected ? "bg-accent-soft" : "hover:bg-raised focus-visible:bg-raised")}
            >
              {selected ? <span aria-hidden className="absolute inset-y-0 left-0 w-[2px] bg-accent" /> : null}
              <span className="flex items-center gap-2.5">
                <StateDot state={s.state} />
                <span className="text-ui font-semibold">{agentName(s.agent)}</span>
                <span className={cn("text-micro", s.state === "active" ? "font-medium text-ok" : "text-faint")}>{STATE_LABEL[s.state]}</span>
              </span>
              <span className="mt-1 block text-meta text-muted">
                Started <time dateTime={s.startedAt} title={new Date(s.startedAt).toLocaleString()}>{timeAgo(s.startedAt)}</time>
                {" · "}
                {formatDuration(s.durationSeconds)}
              </span>
              <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-faint">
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

/** Time since the first event shown in the session, as +m:ss (or +h:mm:ss past an hour). */
export function sinceStart(iso: string, startIso: string): string {
  const total = Math.max(0, Math.round((Date.parse(iso) - Date.parse(startIso)) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `+${h}:${String(m).padStart(2, "0")}:${s}` : `+${m}:${s}`;
}

export function Timeline({ events, filter }: { events: SessionEvent[]; filter: Filter }) {
  const times = useLayout((s) => s.timelineTimes);
  const start = events[0]?.at;
  const shown = events.filter((e) => matchesFilter(e, filter));
  if (shown.length === 0) return <p className="py-6 text-ui text-muted">Nothing in this session matches that filter.</p>;
  return (
    <ol aria-label="Session timeline" className="relative">
      <span aria-hidden className="absolute bottom-2 left-[107px] top-2 w-px bg-line-strong" />
      {shown.map((e) => {
        const v = describeEvent(e);
        const Icon = v.icon;
        return (
          <li key={e.seq} className={cn("group relative flex items-start gap-3 rounded-control py-1.5 transition-colors hover:bg-raised/50", v.marker && "py-2.5")}>
            <time dateTime={e.at} title={new Date(e.at).toLocaleString()} className="w-[84px] shrink-0 whitespace-nowrap pt-[3px] text-right font-mono text-micro tabular-nums text-faint">
              {times === "since" && start ? sinceStart(e.at, start) : clock(e.at)}
            </time>
            <span className={cn("relative z-10 mt-[1px] grid size-[22px] shrink-0 place-items-center rounded-full border border-line-strong bg-surface", TONE_CLASS[v.tone], v.tone === "bad" && "border-danger/50 bg-danger-soft", v.tone === "warn" && "border-signal/45 bg-signal-soft")}>
              <Icon className="size-[13px]" strokeWidth={1.8} aria-hidden />
            </span>
            <p className={cn("min-w-0 flex-1 break-words pt-[2px] text-[13.5px] leading-snug", TONE_CLASS[v.tone], v.marker && "text-meta")}>
              {v.text}
              {v.path ? <> <code className="rounded-control bg-raised px-1.5 py-0.5 font-mono text-[12.5px] text-fg">{v.path}</code></> : null}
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
      <h3 id="given-heading" className="flex items-center gap-1.5 text-meta font-semibold text-fg">
        <BookOpen className="size-3.5" aria-hidden /> Context Buddy gave this session
      </h3>
      {given.length === 0 ? (
        <p className="mt-1.5 text-meta text-muted">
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
                    <Link key={n.id} to={`/memory?m=${n.id}`} className="text-fg underline decoration-line-strong underline-offset-2 hover:text-accent hover:decoration-accent">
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
        <p className="mt-1.5 text-micro text-faint">Codex doesn't tell Buddy's MCP server which session a request comes from, so only the briefing at the start can be shown here.</p>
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
        <div className="flex flex-wrap items-center gap-2.5">
          <StateDot state={s.state} />
          <h2 id="session-title" className="text-lead font-semibold">
            {agentName(s.agent)} session
          </h2>
          <span className={cn("text-meta", s.state === "active" ? "font-medium text-ok" : "text-faint")}>{STATE_LABEL[s.state]}</span>
        </div>
        <p className="mt-1 text-ui text-muted">
          Started {new Date(s.startedAt).toLocaleString()} · {s.state === "ended" ? "lasted" : "active for"} {formatDuration(s.durationSeconds)}
          {s.endReason && s.state === "ended" ? "" : ""}
        </p>
      </header>

      <SessionLead session={s} test={test} />

      <dl className="flex flex-wrap gap-x-8 gap-y-3 border-y border-line py-4">
        {[
          ["Tool calls", s.counts.toolCalls],
          ["Files changed", s.counts.filesChanged],
          ["Files read", s.counts.filesRead],
          ["Commands", s.counts.commands],
          ["Problems", s.counts.failures],
        ].map(([label, value]) => (
          <div key={label as string} className="flex flex-row-reverse items-baseline justify-end gap-1.5">
            <dt className="text-meta text-muted">{label}</dt>
            <dd className={cn("text-lead font-semibold tabular-nums", label === "Problems" && (value as number) > 0 && "text-danger")}>{value}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-1.5 text-meta">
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
          <h3 id="suggested-heading" className="flex items-center gap-1.5 text-meta font-semibold text-fg">
            <StickyNote className="size-3.5" aria-hidden /> Notes suggested in this session
          </h3>
          <ul className="mt-1.5 space-y-1">
            {detail.suggestedMemories.map((m) => (
              <li key={m.id} className="text-[13.5px]">
                <Link to={`/memory?m=${m.id}`} className="text-fg underline decoration-line-strong underline-offset-2 hover:text-accent hover:decoration-accent">
                  {m.title}
                </Link>
                <span className={cn("ml-2 text-micro", m.verified ? "text-ok" : "text-signal")}>{m.verified ? "approved" : "waiting for your review"}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="border-t border-line pt-5">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h3 className="mr-auto text-section font-semibold">Timeline</h3>
          <div role="group" aria-label="Filter the timeline" className="inline-flex h-8 items-center rounded-control border border-line bg-canvas p-0.5">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => onFilter(f.id)}
                className={cn("h-full rounded-[4px] px-2.5 text-meta font-medium transition-colors duration-[120ms]", filter === f.id ? "bg-raised text-fg" : "text-muted hover:text-fg")}
              >
                {f.label} <span className="tabular-nums text-faint">{count(f.id)}</span>
              </button>
            ))}
          </div>
          <TimesToggle />
        </div>
        {detail.truncated ? <p className="mb-2 text-meta text-signal">This session is long, so only the most recent events are shown.</p> : null}
        <Timeline events={detail.events} filter={filter} />
      </div>
    </article>
  );
}

/** Clock time or time since the start: kept in the browser, like the sidebar, because it is only how times read. */
function TimesToggle() {
  const times = useLayout((s) => s.timelineTimes);
  const set = useLayout((s) => s.setTimelineTimes);
  const option = (id: "clock" | "since", label: string) => (
    <button
      type="button"
      aria-pressed={times === id}
      onClick={() => set(id)}
      className={cn("h-full rounded-[4px] px-2.5 text-meta font-medium transition-colors duration-[120ms]", times === id ? "bg-raised text-fg" : "text-muted hover:text-fg")}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Show times as" className="inline-flex h-8 items-center rounded-control border border-line bg-canvas p-0.5">
      {option("clock", "Clock")}
      {option("since", "Since start")}
    </div>
  );
}
