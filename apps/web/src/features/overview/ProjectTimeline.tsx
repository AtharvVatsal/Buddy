import { useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import type { GitSummary, MilestoneCandidate, Project } from "@buddy/shared";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { useAttention } from "@/features/attention/AttentionSection";
import { CommitRail } from "@/features/git/CommitRail";
import { bucketName, day, span } from "@/features/history/dates";
import { useActivity, useHistoryState, useMilestones } from "@/features/history/queries";
import { useMemories } from "@/features/memory/queries";
import { useProjectGit } from "@/features/projects/queries";
import { useSessions } from "@/features/sessions/queries";
import { agentName } from "@/features/sessions/SessionViews";
import { cn } from "@/lib/cn";
import { formatNumber, plural } from "@/lib/format";
import { useElementSize } from "@/lib/useElementSize";
import { SESSIONS_READ } from "./Figures";
import { commitBars, periodSpan, place, ticks, timelineRange, type Range } from "./timeline";

const DAY = 86_400_000;
/** Notes read for the Notes lane: the list route's most. */
const NOTES_READ = 500;
const NEWEST_SHOWN = 5;
const H = 176;
const LANES = { commits: 54, sessions: 92, notes: 120, needs: 148 } as const;
const LANE_NAMES: [keyof typeof LANES, string][] = [
  ["commits", "Commits"],
  ["sessions", "Sessions"],
  ["notes", "Notes"],
  ["needs", "Needs you"],
];
const BAR_H = 32;
const LINK = "font-medium text-accent underline-offset-2 hover:underline";
const short = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/**
 * What happened in the project over time, on one axis: commits, agent sessions, notes added and what needs you now.
 * With the project history collected, commits are counted per day, week or month and History's milestone candidates
 * are periods that can be selected; without it, the newest commits Git reports are drawn one by one.
 */
export function ProjectTimeline({ project }: { project: Project }) {
  const state = useHistoryState(project.id);
  const asOf = state.data?.collection.coverage?.asOf ?? null;
  const activity = useActivity(project.id, asOf);
  const milestones = useMilestones(project.id, asOf);
  const git = useProjectGit(project.id);
  const sessions = useSessions(project.id, SESSIONS_READ);
  const notes = useMemories(project.id, { limit: NOTES_READ });
  const attention = useAttention(project.id);
  const [selected, setSelected] = useState<number | null>(null);

  const collected = asOf !== null && activity.data !== undefined;
  const waiting = state.isPending || sessions.isPending || notes.isPending || git.isPending || (asOf !== null && activity.isPending);
  const recent = git.data?.state === "ok" ? git.data.recentCommits : [];
  const sessionList = sessions.data?.sessions ?? [];
  const noteList = notes.data ?? [];
  const findings = (attention.data?.items ?? []).filter((i) => i.at !== null);
  const periods = collected ? (milestones.data ?? []) : [];
  const times = [...(collected ? [] : recent.map((c) => c.date)), ...sessionList.map((s) => s.startedAt), ...noteList.map((n) => n.createdAt), ...findings.map((f) => f.at!)];
  const range = waiting ? null : timelineRange({ activity: collected ? activity.data! : null, times, now: Date.now() });
  const period = periods.find((m) => m.index === selected) ?? null;

  const days = range ? Math.round((range.end - range.start) / DAY) : 0;
  const title = !range ? "Activity" : days <= 120 ? `The last ${days} days` : `Since ${new Date(range.start).toLocaleDateString(undefined, { month: "short", year: "numeric" })}`;
  const commitCount = collected ? activity.data!.counts.reduce((a, b) => a + b, 0) : null;

  return (
    <section
      aria-labelledby="timeline-heading"
      className="rounded-panel bg-panel px-4 pb-3 pt-4 shadow-panel sm:px-5"
      onKeyDown={(e) => {
        if (e.key === "Escape" && selected !== null) {
          e.stopPropagation();
          setSelected(null);
        }
      }}
    >
      <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
        <h2 id="timeline-heading" className="text-section font-bold">
          {title}
        </h2>
        {range ? (
          <span className="text-meta text-faint">
            {[
              commitCount !== null ? plural(commitCount, "commit") : recent.length > 0 ? `the ${plural(recent.length, "newest commit")}` : null,
              sessionList.length >= SESSIONS_READ ? `${SESSIONS_READ}+ agent sessions` : plural(sessionList.length, "agent session"),
              noteList.length >= NOTES_READ ? `${NOTES_READ}+ notes` : plural(noteList.length, "note"),
              periods.length > 0 ? "periods are History's milestone candidates" : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        ) : null}
        {periods.length > 1 ? (
          <span aria-hidden className="ml-auto hidden items-center gap-1 text-meta text-faint sm:inline-flex">
            <kbd className="rounded-[5px] border border-line-strong px-1.5 font-mono">←</kbd>
            <kbd className="rounded-[5px] border border-line-strong px-1.5 font-mono">→</kbd>
            periods
          </span>
        ) : null}
      </div>

      {waiting ? (
        <div aria-busy="true" className="mt-3 space-y-2">
          <LoadingNote>Reading what happened…</LoadingNote>
          <Skeleton className="h-32 w-full" />
        </div>
      ) : !range ? (
        <p className="mt-2 text-ui text-muted">
          {git.data?.state === "ok" ? "Nothing here has a date yet: no commits, agent sessions or notes." : "Nothing here has a date yet: no agent sessions or notes, and without Git there are no commits to place."}
        </p>
      ) : (
        <River
          range={range}
          bars={collected ? commitBars(activity.data!).map((b) => ({ ...b, label: `${plural(b.count, "commit")}, ${bucketName(activity.data!, b.index)}` })) : null}
          recent={collected ? [] : recent}
          commitsNote={git.data && git.data.state !== "ok" ? "Needs Git" : null}
          sessions={sessionList.map((s) => ({ at: Date.parse(s.startedAt), label: `${agentName(s.agent)} session, ${day(s.startedAt)}` }))}
          notes={noteList.map((n) => ({ at: Date.parse(n.createdAt), label: `Note added ${day(n.createdAt)}: ${n.title}` }))}
          needs={findings.map((f) => ({ at: Date.parse(f.at!), label: f.title, danger: f.tone === "danger" }))}
          periods={periods}
          selected={selected}
          onSelect={setSelected}
        />
      )}

      {!waiting ? (
        <Footer git={git.data} historyOn={state.data?.enabled ?? false} historyFailed={state.isError} collected={collected} period={period} hasPeriods={periods.length > 0} />
      ) : null}
    </section>
  );
}

interface Mark {
  at: number;
  label: string;
}

function River({
  range,
  bars,
  recent,
  commitsNote,
  sessions,
  notes,
  needs,
  periods,
  selected,
  onSelect,
}: {
  range: Range;
  bars: { start: number; end: number; count: number; label: string }[] | null;
  recent: { date: string; subject: string; shortHash: string }[];
  /** Said in the Commits lane when commits don't apply (no Git), so an empty lane isn't read as none. */
  commitsNote: string | null;
  sessions: Mark[];
  notes: Mark[];
  needs: (Mark & { danger: boolean })[];
  periods: MilestoneCandidate[];
  selected: number | null;
  onSelect: (n: number | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { w } = useElementSize(box);
  const x0 = w < 600 ? 66 : 96;
  const pw = Math.max(0, w - x0 - 8);
  const x = (t: number) => x0 + place(range, t, pw);
  const fz = w < 600 ? 13 : 12;
  const max = Math.max(1, ...(bars ?? []).map((b) => b.count));
  const marks = ticks(range, w < 600 ? 3 : 5);

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-period]")];
    const i = buttons.indexOf(e.target as HTMLButtonElement);
    const next = buttons[Math.min(buttons.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)))];
    if (!next || i < 0) return;
    e.preventDefault();
    next.focus();
    onSelect(Number(next.dataset.period));
  };

  let lastLabel = -99;
  const summary = [
    commitsNote ? null : bars ? `${plural(bars.reduce((a, b) => a + b.count, 0), "commit")}` : `the ${plural(recent.length, "newest commit")}`,
    plural(sessions.length, "agent session"),
    plural(notes.length, "note"),
    plural(needs.length, "finding"),
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <div ref={box} className="relative mt-2" style={{ height: H + 10 }}>
      <p className="sr-only">
        From {day(new Date(range.start).toISOString())} to {day(new Date(range.end).toISOString())}: {summary}.
      </p>
      {w > 0 ? (
        <>
          <svg aria-hidden width={w} height={H + 10} className="absolute inset-0 overflow-visible">
            {LANE_NAMES.map(([k, name]) => (
              <g key={k}>
                <text x={0} y={LANES[k] + 4} fontSize={fz} fill="var(--color-faint)">
                  {name}
                </text>
                <line x1={x0} x2={x0 + pw} y1={LANES[k]} y2={LANES[k]} stroke="var(--color-line)" />
              </g>
            ))}
            {commitsNote ? (
              <text x={x0 + 4} y={LANES.commits - 8} fontSize={fz} fill="var(--color-faint)">
                {commitsNote}
              </text>
            ) : null}
            {bars
              ? bars.map((b) => {
                  const h = Math.max(2, (b.count / max) * BAR_H);
                  return (
                    <rect key={b.start} x={x(b.start) + 0.5} y={LANES.commits - h} width={Math.max(2, x(b.end) - x(b.start) - 1)} height={h} rx={2} fill="var(--color-accent)">
                      <title>{b.label}</title>
                    </rect>
                  );
                })
              : recent.map((c) => (
                  <rect key={c.shortHash} x={x(Date.parse(c.date)) - 1} y={LANES.commits - 12} width={2} height={12} fill="var(--color-accent)">
                    <title>{`${c.shortHash} ${c.subject}`}</title>
                  </rect>
                ))}
            {sessions.map((s, i) => (
              <circle key={i} cx={x(s.at)} cy={LANES.sessions} r={4} fill="var(--color-muted)">
                <title>{s.label}</title>
              </circle>
            ))}
            {notes.map((n, i) => (
              <rect key={i} x={x(n.at) - 1} y={LANES.notes - 5} width={2} height={10} fill="var(--color-fg)">
                <title>{n.label}</title>
              </rect>
            ))}
            {needs.map((f, i) => (
              <circle key={i} cx={x(f.at)} cy={LANES.needs} r={5} fill={f.danger ? "var(--color-danger)" : "var(--color-signal)"}>
                <title>{f.label}</title>
              </circle>
            ))}
            {marks.map((t, i) => (
              <text key={t} x={x(t)} y={H + 4} fontSize={fz} fill="var(--color-faint)" textAnchor={i === 0 ? "start" : i === marks.length - 1 ? "end" : "middle"}>
                {short(t)}
              </text>
            ))}
          </svg>
          {periods.length > 0 ? (
            <div role="group" aria-label="Periods" onKeyDown={move}>
              {periods.map((m) => {
                const p = periodSpan(m, range);
                const left = x(p.start);
                const width = Math.max(10, x(p.end) - left);
                const on = m.index === selected;
                const labelX = Math.max(left + 4, lastLabel + 24);
                lastLabel = labelX;
                return (
                  <button
                    key={m.id}
                    type="button"
                    data-period={m.index}
                    aria-pressed={on}
                    tabIndex={on || (selected === null && m === periods[0]) ? 0 : -1}
                    aria-label={`Period ${m.index}: ${span(m.startedAt, m.ongoing ? null : m.endedAt)}, ${plural(m.commits, "commit")}`}
                    onClick={() => onSelect(on ? null : m.index)}
                    className={cn(
                      "absolute top-1.5 rounded-[6px] transition-colors duration-[120ms] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent",
                      on ? "bg-accent/10 ring-1 ring-inset ring-accent/50" : "hover:bg-accent/[0.06]",
                    )}
                    style={{ left, width, height: H - 22 }}
                  >
                    <span aria-hidden className={cn("absolute top-0.5 whitespace-nowrap text-meta font-semibold", on ? "text-accent" : "text-muted")} style={{ left: labelX - left }}>
                      #{m.index}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function endWords(m: MilestoneCandidate): string | null {
  if (m.ongoing) return "Still going";
  const e = m.ends[0];
  if (!e) return null;
  if (e.kind === "pause") return `Ended with a ${e.days}-day pause (observed)`;
  if (e.kind === "tag") return `Ended at tag ${e.name} (observed)`;
  return `Ended at version ${e.version} (documented in ${e.path})`;
}

function Footer({ git, historyOn, historyFailed, collected, period, hasPeriods }: { git: GitSummary | undefined; historyOn: boolean; historyFailed: boolean; collected: boolean; period: MilestoneCandidate | null; hasPeriods: boolean }) {
  if (period) {
    const end = endWords(period);
    return (
      <div className="mt-1 flex flex-wrap items-baseline gap-x-7 gap-y-2 border-t border-line pt-2.5 text-ui text-muted">
        <span>
          <b className="font-semibold text-fg">#{period.index}</b> {span(period.startedAt, period.ongoing ? null : period.endedAt)}
        </span>
        <span>
          <b className="font-semibold text-fg">{formatNumber(period.commits)}</b> {period.commits === 1 ? "commit" : "commits"}
        </span>
        {period.modules.length > 0 ? (
          <span>
            Most work in{" "}
            {period.modules.slice(0, 3).map((m, i) => (
              <span key={m.module}>
                {i > 0 ? ", " : ""}
                <b className="font-mono text-meta font-medium text-fg">{m.module}</b> {m.commits}
              </span>
            ))}
          </span>
        ) : null}
        {end ? <span>{end}</span> : null}
        <Link to={`/history?period=${period.index}`} className={cn(LINK, "sm:ml-auto")}>
          Open History
        </Link>
      </div>
    );
  }
  const ok = git?.state === "ok" ? git : null;
  return (
    <div className="mt-1 space-y-3 border-t border-line pt-2.5">
      {hasPeriods ? <p className="text-meta text-faint">Select a period to see what happened in it.</p> : null}
      {/* Without Git there is no history to collect: GitState says what is missing instead. */}
      {!collected && git?.state === "ok" ? (
        <p className="text-meta text-muted">
          {historyFailed
            ? "Buddy couldn't read this project's history, so only the newest commits Git reports are drawn."
            : historyOn
              ? "The project history is being collected; until it is, only the newest commits Git reports are drawn."
              : "Project history is off for this project, so only the newest commits Git reports are drawn and there are no periods. It reads Git only."}{" "}
          <Link to="/history" className={LINK}>
            {historyOn || historyFailed ? "Open History" : "Turn it on"}
          </Link>
        </p>
      ) : null}
      <GitState git={git} />
      {ok && ok.recentCommits.length > 0 ? (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="text-ui font-semibold">Newest commits on {ok.branch ?? "this checkout"}</h3>
            <Link to="/history" className={cn(LINK, "text-meta")}>
              The whole history
            </Link>
          </div>
          <div className="mt-2">
            <CommitRail commits={ok.recentCommits.slice(0, NEWEST_SHOWN)} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** What Git said when there are no commits to draw. */
function GitState({ git }: { git: GitSummary | undefined }) {
  if (!git) return <p className="text-meta text-muted">Couldn't read this repository's commits. Check that the Buddy service is still running.</p>;
  if (git.state === "ok") return git.recentCommits.length === 0 ? <p className="text-meta text-muted">This repository has no commits yet.</p> : null;
  if (git.state === "not_a_repo")
    return (
      <p className="text-meta text-muted">
        This folder isn't a Git repository. Buddy still keeps notes and indexes the files. Commits, project history and uncommitted changes need Git first: to have them, run <code className="font-mono text-fg">git init</code> in the folder yourself. Buddy never runs Git commands that change a folder.
      </p>
    );
  if (git.state === "git_unavailable")
    return (
      <p className="text-meta text-muted">
        Buddy couldn't read Git for this folder. Git may not be installed, or it declined to open this repository (for example, because another user owns the folder). Run <code className="font-mono text-fg">git status</code> in the folder to see the reason.
      </p>
    );
  return <p className="text-meta text-muted">The folder can't be found, so there's no Git information until it's back.</p>;
}
