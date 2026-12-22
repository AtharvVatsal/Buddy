import { Link } from "react-router-dom";
import type { Project, SessionSummary } from "@buddy/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { useBriefingPinnedCount, useMemories, useMemorySummary } from "@/features/memory/queries";
import { useDeliverySummary, useSessions } from "@/features/sessions/queries";
import { durationPhrase, sessionDuration } from "@/features/sessions/observatory";
import { agentName, StateDot, testOutcome } from "@/features/sessions/SessionViews";
import { cn } from "@/lib/cn";
import { formatNumber, plural, timeAgo } from "@/lib/format";

/** The most sessions the Overview reads; the list route returns at most this many. */
export const SESSIONS_READ = 100;

const FIG = "block shrink-0 text-[22px] font-bold leading-[1.1] tracking-[-0.02em] tabular-nums";
const SUB = "block text-meta leading-snug text-faint sm:mt-1";
/** On a phone the number sits beside its words, so three figures take three short lines; from `sm`, above them. */
const HEAD = "flex items-baseline gap-2.5 sm:block";
/** A count that couldn't be read: a dash, never a zero. */
const UNREAD = "—";
const LINK = "text-meta font-medium text-accent underline-offset-2 hover:underline";

/**
 * Three figures under what needs you: the project's notes, the agent sessions recorded, and what reached agents this
 * week. Each opens the page it counts.
 */
export function Figures({ project }: { project: Project }) {
  const sessions = useSessions(project.id, SESSIONS_READ);
  const list = sessions.data?.sessions ?? [];
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-3 sm:gap-y-5">
      <NotesFigure projectId={project.id} />
      <SessionsFigure list={list} pending={sessions.isPending} failed={sessions.isError} />
      <GivenFigure projectId={project.id} hasSessions={list.length > 0} />
    </div>
  );
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section aria-label={label} className="min-w-0">
      {children}
    </section>
  );
}

function Loading() {
  return <Skeleton aria-label="Loading" className="h-11 w-full max-w-28" />;
}

function NotesFigure({ projectId }: { projectId: string }) {
  const summary = useMemorySummary(projectId);
  const first = useMemories(projectId, { status: "active", limit: 2 });
  // the summary's `pinned` counts archived notes too; this line is about the active ones
  const pinned = useBriefingPinnedCount(projectId);
  const s = summary.data;
  return (
    <Cell label="Notes">
      {summary.isPending ? (
        <Loading />
      ) : summary.isError || !s ? (
        <span className={HEAD}>
          <span className={cn(FIG, "text-faint")}>{UNREAD}</span>
          <span className={SUB}>Couldn't load this project's notes.</span>
        </span>
      ) : s.total === 0 ? (
        <>
          <span className={HEAD}>
            <span className={cn(FIG, "text-faint")}>0</span>
            <span className={SUB}>notes</span>
          </span>
          <span className="mt-1.5 flex flex-wrap items-start gap-x-4 gap-y-1 sm:flex-col">
            <Link to="/memory?new=1" className={LINK}>
              Add the first note
            </Link>
            <Link to="/memory?suggest=docs" className={LINK}>
              Suggest notes from your docs
            </Link>
          </span>
        </>
      ) : (
        <>
          <Link to="/memory" className={cn(HEAD, "group rounded-control")}>
            <span className={cn(FIG, "group-hover:text-accent")}>{formatNumber(s.total)}</span>
            <span className={SUB}>{s.neverGiven > 0 ? `${s.total === 1 ? "note" : "notes"}, ${formatNumber(s.neverGiven)} never given to an agent` : s.total === 1 ? "note" : "notes"}</span>
          </Link>
          <span className="mt-1 block text-meta text-muted">
            {s.byStatus.active} active
            {s.byStatus.outdated > 0 ? (
              <>
                , <span className="text-signal">{s.byStatus.outdated} outdated</span>
              </>
            ) : null}
            {pinned ? <>, {pinned} pinned</> : null}
          </span>
          {s.unreviewed > 0 ? (
            <Link to="/memory?review=1" className="mt-1 inline-flex items-center gap-1.5 text-meta font-medium text-signal underline-offset-2 hover:underline">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-signal" />
              {s.unreviewed === 1 ? "1 suggested note needs" : `${s.unreviewed} suggested notes need`} your review
            </Link>
          ) : null}
          {first.data && first.data.length > 0 ? (
            <ul aria-label="Notes to open" className="mt-1 space-y-0.5">
              {first.data.map((m) => (
                <li key={m.id} className="min-w-0">
                  <Link to={`/memory?m=${m.id}`} title={m.title} className={cn(LINK, "block truncate")}>
                    {m.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </Cell>
  );
}

function SessionsFigure({ list, pending, failed }: { list: SessionSummary[]; pending: boolean; failed: boolean }) {
  const latest = list[0];
  return (
    <Cell label="Agent sessions">
      {pending ? (
        <Loading />
      ) : failed ? (
        <span className={HEAD}>
          <span className={cn(FIG, "text-faint")}>{UNREAD}</span>
          <span className={SUB}>Couldn't load agent activity.</span>
        </span>
      ) : !latest ? (
        <span className={HEAD}>
          <span className={cn(FIG, "text-faint")}>0</span>
          <span className={SUB}>agent sessions recorded</span>
        </span>
      ) : (
        <Link to="/sessions" className={cn(HEAD, "group rounded-control")}>
          <span className={cn(FIG, "group-hover:text-accent")}>{list.length >= SESSIONS_READ ? `${SESSIONS_READ}+` : list.length}</span>
          <span className={SUB}>
            {list.length === 1 ? "agent session" : "agent sessions"}, last {timeAgo(latest.lastEventAt)}
          </span>
        </Link>
      )}
    </Cell>
  );
}

/** How much reviewed knowledge reached agents lately: given, not necessarily used. */
function GivenFigure({ projectId, hasSessions }: { projectId: string; hasSessions: boolean }) {
  const { data, isPending, isError } = useDeliverySummary(projectId);
  const notes = useMemorySummary(projectId).data;
  return (
    <Cell label="Notes given to agents">
      {isPending ? (
        <Loading />
      ) : isError || !data ? (
        <span className={HEAD}>
          <span className={cn(FIG, "text-faint")}>{UNREAD}</span>
          <span className={SUB}>Couldn't load what reached agents.</span>
        </span>
      ) : (
        <>
          <span className={HEAD}>
            <span className={cn(FIG, data.notesGiven === 0 && "text-faint")}>{formatNumber(data.notesGiven)}</span>
            <span className={SUB}>
              {data.deliveries === 0
                ? `notes given to agents in the last ${data.days} days.`
                : `${data.notesGiven === 1 ? "note" : "notes"} given to agents in ${plural(data.deliveries, "hand-over")} in the last ${data.days} days.`}
            </span>
          </span>
          {hasSessions && data.claudeSessions > 0 ? (
            <span className={cn("mt-1 block text-meta", data.claudeSessionsWithoutContext > 0 ? "text-signal" : "text-muted")}>
              {data.claudeSessionsWithoutContext === 0 ? "Every Claude Code session got some." : `${data.claudeSessionsWithoutContext} of ${plural(data.claudeSessions, "Claude Code session")} got none.`}
            </span>
          ) : null}
          {/* the list behind the link is the verified, active notes no agent has been given: offered only when there are some */}
          {!notes ? null : notes.neverGiven > 0 ? (
            <Link to="/memory?given=never" className={cn(LINK, "mt-1 block")}>
              Notes no agent has been given
            </Link>
          ) : (
            <span className="mt-1 block text-meta text-muted">{notes.total === 0 ? "No notes to give yet." : "Every verified, active note has reached an agent at least once."}</span>
          )}
        </>
      )}
    </Cell>
  );
}

/** Is an agent working here, and what did the last one do? Recorded sessions only: checking the connection runs the agents' own commands, which the Overview doesn't do. */
/** The newest agent session: which agent, whether it is still working, what it did and how its last test run went. */
export function LatestSession({ project }: { project: Project }) {
  const sessions = useSessions(project.id, SESSIONS_READ);
  if (sessions.isPending || sessions.isError) return null;
  const latest = sessions.data.sessions[0];
  if (!latest) {
    return (
      <section aria-label="Latest agent session" className="border-t border-line pt-5">
        <h2 className="text-section font-bold">Latest agent session</h2>
        <p className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-ui text-muted">
          <span>No agent has worked in this project since Buddy started watching.</span>
          <Link to="/integrations" className={LINK}>
            Connect Claude Code
          </Link>
        </p>
      </section>
    );
  }
  const test = testOutcome(latest);
  // the Sessions page's state words (Working now / No recent activity / Ended), with when
  const when =
    latest.state === "active"
      ? "Working now"
      : latest.state === "quiet"
        ? `No recent activity, last event ${timeAgo(latest.lastEventAt)}`
        : `Ended ${timeAgo(latest.endedAt ?? latest.lastEventAt)}`;
  return (
    <section aria-label="Latest agent session" className="border-t border-line pt-5">
      <h2 className="text-section font-bold">Latest agent session</h2>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-ui font-semibold">
        <StateDot state={latest.state} />
        {agentName(latest.agent)}
        <span className={cn("text-meta font-normal", latest.state === "active" ? "font-medium text-ok" : "text-muted")}>{when}</span>
        <Link to={`/sessions?s=${latest.id}`} className={cn(LINK, "ml-auto")}>
          Open the timeline
        </Link>
      </p>
      <p className="mt-1 text-meta leading-relaxed text-muted">
        {plural(latest.counts.toolCalls, "tool call")}, {plural(latest.counts.filesChanged, "file")} changed, {durationPhrase(sessionDuration(latest))}.
        {latest.counts.failures > 0 ? <span className="text-danger"> {plural(latest.counts.failures, "problem")}.</span> : null}
        {test ? <span className={cn(test.tone === "good" ? "text-ok" : test.tone === "bad" ? "text-danger" : "text-muted")}> {test.text}.</span> : null}
      </p>
    </section>
  );
}
