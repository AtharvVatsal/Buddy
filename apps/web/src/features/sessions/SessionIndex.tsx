import { useQueries } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { forwardRef, useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { SessionSummary } from "@buddy/shared";
import { api } from "@/lib/api";
import { arrowList } from "@/lib/arrowList";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { durationPhrase, groupByDay, matchSession, sessionDuration } from "./observatory";
import { sessionKeys } from "./queries";
import { AgentMark, agentName, STATE_LABEL, StateDot } from "./SessionViews";

/** The one outcome worth reading in a list: a test command's result as reported, else reported problems. */
function rowOutcome(s: SessionSummary): { text: string; tone: "bad" | "good" | "neutral" } | null {
  if (s.lastTest) {
    if (s.lastTest.passed === null) return { text: "Test result not reported", tone: "neutral" };
    if (!s.lastTest.passed) return { text: `Test command failed${s.lastTest.exitCode !== null ? ` (exit ${s.lastTest.exitCode})` : ""}`, tone: "bad" };
    if (s.counts.failures === 0) return { text: "Test command passed", tone: "good" };
  }
  if (s.counts.failures > 0) return { text: `${plural(s.counts.failures, "problem")} reported`, tone: "bad" };
  return null;
}

const OUTCOME_TONE = { bad: "text-danger", good: "text-ok", neutral: "text-muted" } as const;

const startClock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export interface IndexProps {
  projectId: string;
  sessions: SessionSummary[];
  /** The list reached the API's limit: older sessions exist but aren't listed. */
  atLimit: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  query: string;
  onQuery: (q: string) => void;
  agent: string | null;
  onAgent: (agent: string | null) => void;
  /** The recording notice (paused, nothing connected), when there is one. */
  notice: ReactNode;
  /** The selection came from a link. Otherwise it is only the newest session, open beside the list on wide screens. */
  linked: boolean;
}

export const SessionIndex = forwardRef<HTMLInputElement, IndexProps>(function SessionIndex(
  { projectId, sessions, atLimit, selectedId, onSelect, query, onQuery, agent, onAgent, notice, linked },
  searchRef,
) {
  const agents = useMemo(() => [...new Set(sessions.map((s) => s.agent))], [sessions]);
  const byAgent = agent ? sessions.filter((s) => s.agent === agent) : sessions;
  const q = query.trim();
  // A file search needs each session's events: the list carries no file names. Fetched only while searching.
  const needEvents = q !== "" ? byAgent.filter((s) => matchSession(s, q, undefined).match === null) : [];
  const details = useQueries({
    queries: needEvents.map((s) => ({
      queryKey: sessionKeys.one(projectId, s.id),
      queryFn: () => api.session(projectId, s.id),
      staleTime: 30_000,
      retry: false,
    })),
  });
  const eventsOf = new Map(needEvents.map((s, i) => [s.id, details[i]?.data?.events]));
  const checked = byAgent.map((s) => ({ s, ...matchSession(s, q, eventsOf.get(s.id)) }));
  const shown = checked.filter((c) => c.match === true);
  const pending = checked.filter((c) => c.match === null).length;
  const fileOf = new Map(shown.map((c) => [c.s.id, c.file]));
  const groups = groupByDay(shown.map((c) => c.s));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-4 px-4 pb-4 pt-6 sm:px-6 tabs:px-5">
        <h1 className="flex items-baseline gap-2.5 text-lead font-bold">
          Sessions
          <span className="text-meta font-normal text-faint">
            {atLimit ? `newest ${sessions.length}` : `${sessions.length} recorded`}
          </span>
        </h1>
        {notice}
        {agents.length > 1 ? (
          <div role="group" aria-label="Agent" className="flex flex-wrap gap-1">
            {[null, ...agents].map((a) => {
              const n = a ? sessions.filter((s) => s.agent === a).length : sessions.length;
              return (
                <button
                  key={a ?? "all"}
                  type="button"
                  aria-pressed={agent === a}
                  onClick={() => onAgent(a)}
                  className={cn(
                    "h-7 rounded-control px-2.5 text-meta font-medium transition-colors duration-[120ms]",
                    agent === a ? "bg-selected text-fg" : "text-muted hover:bg-hover hover:text-fg",
                  )}
                >
                  {a ? agentName(a) : "All"} <span className="tabular-nums text-faint">{n}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                onQuery("");
              }
            }}
            aria-label="Find sessions by agent or file"
            aria-keyshortcuts="/"
            placeholder="Find by agent or file"
            className="h-9 w-full rounded-control border border-edge bg-canvas pl-9 pr-9 text-ui placeholder:text-faint transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear the search"
              onClick={() => onQuery("")}
              className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-control text-faint hover:bg-raised hover:text-fg"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <kbd aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-meta text-faint">
              /
            </kbd>
          )}
        </div>
        {q && pending > 0 ? (
          <p role="status" className="text-meta text-muted">
            Checking the files of {plural(pending, "session")}…
          </p>
        ) : null}
      </div>

      <div className="relative min-h-0 flex-1 px-2 pb-4 sm:px-4 tabs:overflow-y-auto tabs:px-3">
        {q && shown.length === 0 && pending === 0 ? (
          <p role="status" className="px-3 py-6 text-ui text-muted">
            No session matches “{q}”. Search looks at agent names and the project files each listed session touched.
          </p>
        ) : null}
        <ul aria-label="Sessions" onKeyDown={arrowList(onSelect)} className="space-y-4">
          {groups.map((g) => (
            <li key={g.label}>
              <h2 className="px-3 pb-1.5 text-meta font-semibold text-faint">{g.label}</h2>
              <ul className="space-y-0.5">
                {g.sessions.map((s) => (
                  <li key={s.id}>
                    <SessionRow session={s} selected={s.id === selectedId} linked={linked} file={fileOf.get(s.id) ?? null} onSelect={onSelect} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        {atLimit ? <p className="px-3 pt-4 text-meta text-faint">Showing the newest {sessions.length} sessions. Older ones are kept but not listed here.</p> : null}
      </div>

      <p aria-hidden className="hidden flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-line px-5 py-3 text-meta text-faint tabs:flex">
        <Key>↑</Key>
        <Key>↓</Key> sessions <span className="px-1" /> <Key>/</Key> find <span className="px-1" /> <Key>Esc</Key> clear
      </p>
    </div>
  );
});

function Key({ children }: { children: ReactNode }) {
  return <kbd className="rounded-[4px] bg-raised px-1.5 py-px font-mono text-meta text-muted">{children}</kbd>;
}

function SessionRow({ session: s, selected, linked, file, onSelect }: { session: SessionSummary; selected: boolean; linked: boolean; file: string | null; onSelect: (id: string) => void }) {
  const outcome = rowOutcome(s);
  return (
    <button
      type="button"
      data-row={s.id}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(s.id)}
      className={cn(
        "relative grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-row px-3 py-2.5 text-left transition-colors duration-[120ms]",
        selected ? "bg-selected" : "hover:bg-hover",
        // on a phone the list stands alone: nothing is open until a row is chosen
        selected && !linked && "max-tabs:bg-transparent max-tabs:hover:bg-hover",
      )}
    >
      {selected ? <span aria-hidden className={cn("absolute inset-y-2 left-0 w-[2px] rounded-full bg-accent", !linked && "max-tabs:hidden")} /> : null}
      <AgentMark agent={s.agent} />
      <span className="min-w-0">
        <span className="flex items-baseline gap-2">
          <span className="truncate text-ui font-semibold text-fg">{agentName(s.agent)}</span>
          <time dateTime={s.startedAt} title={new Date(s.startedAt).toLocaleString()} className="ml-auto shrink-0 font-mono text-meta tabular-nums text-faint">
            {startClock(s.startedAt)}
          </time>
        </span>
        {/* One line of text rather than a flex row, so a long duration phrase wraps between words, not inside each part. */}
        <span className="mt-0.5 block text-meta text-muted">
          <span className="mr-1.5 inline-flex align-middle">
            <StateDot state={s.state} />
          </span>
          <span className={cn("whitespace-nowrap", s.state === "active" && "font-medium text-ok")}>{STATE_LABEL[s.state]}</span>
          <span className="text-faint"> · {durationPhrase(sessionDuration(s))}</span>
        </span>
        {outcome ? <span className={cn("mt-1 block text-meta font-medium", OUTCOME_TONE[outcome.tone])}>{outcome.text}</span> : null}
        <span className="mt-0.5 block text-meta text-faint">
          {plural(s.counts.toolCalls, "tool call")} · {plural(s.counts.filesChanged, "file")} changed
        </span>
        {file ? (
          <span className="mt-1 block truncate text-meta text-muted">
            touched <code className="font-mono text-fg">{file}</code>
          </span>
        ) : null}
      </span>
    </button>
  );
}
