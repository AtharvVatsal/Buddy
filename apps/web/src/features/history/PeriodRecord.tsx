import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { CommitDetail, EvidenceRef, MilestoneCandidate } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { formatNumber, plural } from "@/lib/format";
import { day, span } from "./dates";
import { EvidenceDialog } from "./Evidence";
import { COMMITS_PER_STEP, endsText, quietAfter } from "./periods";
import { usePeriodCommits } from "./queries";

const KIND_HELP = {
  observed: "Seen in Git itself: a tag, or the time between commits.",
  documented: "Written in a file of the repository, such as a changelog or a manifest's version.",
} as const;
/** The server keeps a period's busiest folders and people up to this many. */
const TOP = 5;

/**
 * What Git records about one period: when, how much, who, how it ended, where the work went, and its commits on the
 * main line. A period is a milestone candidate, so the page says so beside it.
 */
export function PeriodRecord({
  projectId,
  periods,
  period,
  main,
  onSelect,
  citedBy,
  citedCommits,
}: {
  projectId: string;
  periods: MilestoneCandidate[];
  period: MilestoneCandidate;
  /** The default branch's short name, if Git says which it is. */
  main: string | null;
  onSelect: (m: MilestoneCandidate) => void;
  /** How many claims of the explanation cite each period. */
  citedBy: Map<string, number>;
  /** The commits the explanation cites. */
  citedCommits: Set<string>;
}) {
  const [opened, setOpened] = useState<EvidenceRef | null>(null);
  const i = periods.findIndex((m) => m.id === period.id);
  const when = span(period.startedAt, period.ongoing ? null : period.endedAt);
  const brought = period.commits - period.lineCommits;
  const line = main ?? "the main line";
  const ends = endsText(period);
  const quiet = quietAfter(period, periods[i + 1]);
  const paused = period.ends.some((e) => e.kind === "pause");
  const cited = citedBy.get(period.id) ?? 0;
  const merges = [...new Set(period.events.merges.flatMap((x) => (x.branch ? [x.branch] : [])))].slice(0, 3);
  const single = period.from.sha === period.to.sha;

  return (
    <section aria-label="The record" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="text-meta font-semibold">
          The record <span className="font-normal text-muted">· from Git</span>
        </h2>
        <div className="flex min-w-0 items-center gap-1">
          <Button size="sm" variant="ghost" aria-label="Earlier period" disabled={i <= 0} onClick={() => onSelect(periods[i - 1]!)}>
            <ChevronLeft className="size-4" />
          </Button>
          <label htmlFor="period-pick" className="sr-only">
            Period
          </label>
          <select
            id="period-pick"
            value={period.id}
            onChange={(e) => onSelect(periods.find((m) => m.id === e.target.value)!)}
            className="min-w-0 max-w-[15rem] truncate rounded-control border border-edge bg-canvas px-2 py-1 text-meta focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 sm:max-w-[19rem]"
          >
            {periods.map((m) => (
              <option key={m.id} value={m.id}>
                {`#${m.index} · ${span(m.startedAt, m.ongoing ? null : m.endedAt)} · ${plural(m.commits, "commit")}`}
              </option>
            ))}
          </select>
          <Button size="sm" variant="ghost" aria-label="Later period" disabled={i >= periods.length - 1} onClick={() => onSelect(periods[i + 1]!)}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>

      <h3 className="mt-3 text-title font-[750] leading-tight">{`#${period.index} · ${when}`}</h3>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 text-body text-muted">
        <span className="font-semibold text-fg">{plural(period.commits, "commit")}</span>
        {brought > 0 ? <span>{`${formatNumber(period.lineCommits)} on ${line}, ${formatNumber(brought)} brought in by merges`}</span> : null}
        {period.ongoing ? <span className="font-medium text-ok">still going</span> : null}
      </p>
      <p className="mt-2 max-w-[75ch] text-meta text-muted">
        {`A milestone candidate: a stretch of ${line} cut by rules, not a confirmed release.`}
        {cited > 0 ? <span className="ml-2 font-medium text-interp">{`Cited by ${plural(cited, "claim")}`}</span> : null}
      </p>

      <div className="mt-6 grid gap-x-10 gap-y-6 md:grid-cols-2">
        <div className="min-w-0 space-y-6">
          <Part title="How it ended">
            {period.ongoing ? (
              <p className="text-ui text-muted">Nothing has ended it yet.</p>
            ) : ends.length === 0 ? null : (
              <ul className="space-y-1">
                {ends.map((e) => (
                  <li key={e.text} className="flex flex-wrap items-baseline gap-x-2 text-ui">
                    <span>{e.text}</span>
                    <Kind kind={e.label} />
                  </li>
                ))}
              </ul>
            )}
            {quiet !== null ? (
              <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-ui text-muted">
                <span>{`${plural(quiet, "quiet day")} followed.`}</span>
                {paused ? <Kind kind="observed" /> : null}
              </p>
            ) : null}
          </Part>

          {period.modules.length > 0 ? (
            <Part title="Where the work went" note={`Commits that touched each folder${period.modules.length >= TOP ? "; the five busiest" : ""}.`}>
              <ul className="space-y-1.5">
                {period.modules.map((x) => (
                  <li key={x.module} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_2.5rem] items-center gap-3 text-meta">
                    <span title={x.module} className="truncate font-mono text-fg/90">
                      {x.module}
                    </span>
                    <span role="img" aria-label={`${x.module}: ${formatNumber(x.commits)} of ${plural(period.commits, "commit")}`} className="h-1.5 rounded-full bg-line">
                      <span className="block h-full rounded-full bg-series" style={{ width: `${Math.min(100, (x.commits / Math.max(period.commits, 1)) * 100)}%` }} />
                    </span>
                    <span className="text-right font-mono tabular-nums text-muted">{formatNumber(x.commits)}</span>
                  </li>
                ))}
              </ul>
            </Part>
          ) : null}

          {period.people.length > 0 ? (
            <Part title="Who" note={period.people.length >= TOP ? "The five with the most commits." : undefined}>
              <p className="text-ui">{period.people.map((p) => `${p.name} ${formatNumber(p.commits)}`).join(", ")}</p>
            </Part>
          ) : null}
        </div>

        <div className="min-w-0 space-y-6">
          {period.events.mergeCount > 0 || period.events.newModuleCount > 0 ? (
            <Part title="What happened in it">
              <div className="space-y-1 text-ui">
                {period.events.mergeCount > 0 ? (
                  <p>{`${plural(period.events.mergeCount, "merge")}${merges.length > 0 ? ` brought in ${merges.join(", ")}${period.events.mergeCount > merges.length ? " and others" : ""}` : ""}`}</p>
                ) : null}
                {period.events.newModuleCount > 0 ? (
                  <p>{`New: ${period.events.newModules
                    .slice(0, 4)
                    .map((x) => x.module)
                    .join(", ")}${period.events.newModuleCount > 4 ? ` and ${formatNumber(period.events.newModuleCount - 4)} more` : ""}`}</p>
                ) : null}
              </div>
            </Part>
          ) : null}

          <Part title="From and to">
            <div className="divide-y divide-line">
              <CommitRow label={single ? "Only commit" : "First commit"} sha={period.from.sha} subject={period.from.subject} at={period.from.authoredAt} onOpen={setOpened} />
              {single ? null : <CommitRow label="Last commit" sha={period.to.sha} subject={period.to.subject} at={period.to.authoredAt} onOpen={setOpened} />}
            </div>
          </Part>
        </div>
      </div>

      <LineCommits key={period.id} projectId={projectId} period={period} line={line} brought={brought} cited={citedCommits} onOpen={setOpened} />

      <EvidenceDialog projectId={projectId} evidence={opened} milestones={periods} onClose={() => setOpened(null)} />
    </section>
  );
}

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="text-meta font-semibold text-muted">{title}</h4>
      {note ? <p className="text-micro text-faint">{note}</p> : null}
      <div className="mt-2">{children}</div>
    </div>
  );
}

function Kind({ kind }: { kind: keyof typeof KIND_HELP }) {
  return (
    <span title={KIND_HELP[kind]} className="rounded-[5px] border border-line-strong px-1.5 text-micro text-muted">
      {kind}
    </span>
  );
}

function CommitRow({ label, sha, subject, at, onOpen }: { label: string; sha: string; subject: string; at: string; onOpen: (e: EvidenceRef) => void }) {
  return (
    <button
      type="button"
      aria-label={`${label}: ${subject}`}
      onClick={() => onOpen({ type: "commit", sha })}
      className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 rounded-control px-1 py-1.5 text-left transition-colors hover:bg-hover"
    >
      <span className="min-w-0">
        <span className="block text-micro text-faint">{label}</span>
        <span className="block truncate text-ui">{subject}</span>
      </span>
      <span className="text-right text-micro text-faint">
        <span className="block font-mono">{sha.slice(0, 7)}</span>
        <span className="block">{day(at)}</span>
      </span>
    </button>
  );
}

/** The period's commits on the main line, newest first, read a step at a time. */
function LineCommits({
  projectId,
  period,
  line,
  brought,
  cited,
  onOpen,
}: {
  projectId: string;
  period: MilestoneCandidate;
  line: string;
  brought: number;
  cited: Set<string>;
  onOpen: (e: EvidenceRef) => void;
}) {
  const q = usePeriodCommits(projectId, period);
  const pages = q.data?.pages ?? [];
  const commits: CommitDetail[] = pages.flatMap((p) => p.commits);
  const failed = pages.at(-1)?.failed ?? null;
  const left = period.lineCommits - commits.length;
  const title = `Commits on ${line}`;

  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 id="line-commits" className="text-meta font-semibold text-muted">
          {title}
        </h4>
        <span className="text-micro text-faint">{commits.length > 0 ? `${formatNumber(commits.length)} of ${plural(period.lineCommits, "commit")}, newest first` : plural(period.lineCommits, "commit")}</span>
      </div>
      {brought > 0 ? <p className="text-micro text-faint">A merge is one commit here; the commits it brought in are counted above.</p> : null}

      {q.isPending ? (
        <div className="mt-2 space-y-2">
          <LoadingNote>Reading this period's commits…</LoadingNote>
          <Skeleton aria-label="Loading this period's commits" className="h-24 w-full" />
        </div>
      ) : q.isError ? (
        <ReadFailed message={q.error instanceof Error ? q.error.message : null} shown={0} onRetry={() => void q.refetch()} />
      ) : (
        <>
          {commits.length > 0 ? (
            <ul aria-labelledby="line-commits" className="mt-2 divide-y divide-line border-y border-line">
              {commits.map((c) => (
                <li key={c.commit.sha}>
                  <button
                    type="button"
                    onClick={() => onOpen({ type: "commit", sha: c.commit.sha })}
                    className="grid w-full grid-cols-[4.25rem_minmax(0,1fr)_auto] items-baseline gap-x-3 px-1 py-1.5 text-left transition-colors hover:bg-hover max-sm:grid-cols-[minmax(0,1fr)_auto]"
                  >
                    <span className="font-mono text-meta text-faint max-sm:hidden">{c.commit.sha.slice(0, 7)}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-ui max-sm:whitespace-normal">{c.commit.subject}</span>
                      {c.commit.isMerge || cited.has(c.commit.sha) ? (
                        <span className="mt-0.5 flex gap-2 text-micro">
                          {c.commit.isMerge ? <span className="text-muted">merge</span> : null}
                          {cited.has(c.commit.sha) ? <span className="font-medium text-interp">Cited</span> : null}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-right text-micro text-faint">
                      <span className="font-mono sm:hidden">{`${c.commit.sha.slice(0, 7)} · `}</span>
                      {day(c.commit.authoredAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {failed !== null ? (
            <ReadFailed message={failed} shown={commits.length} onRetry={() => void q.fetchNextPage()} busy={q.isFetchingNextPage} />
          ) : q.hasNextPage ? (
            <Button size="sm" variant="ghost" className="mt-2" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
              {q.isFetchingNextPage ? "Reading…" : left > 0 ? `Show ${formatNumber(Math.min(COMMITS_PER_STEP, left))} more` : "Show more"}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

function ReadFailed({ message, shown, onRetry, busy = false }: { message: string | null; shown: number; onRetry: () => void; busy?: boolean }) {
  return (
    <div role="alert" className={cn("mt-2 flex flex-wrap items-center gap-3 text-meta text-danger")}>
      <span>{`Couldn't read this period's commits${shown > 0 ? " past the ones listed" : ""}${message ? `: ${message}` : "."}`}</span>
      <Button size="sm" disabled={busy} onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
