import { GitBranch, History, Loader2, ServerCrash } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { CollectionCoverage, IntelligenceState, MilestoneCandidate } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { Lead } from "@/components/ui/lead";
import { State } from "@/components/ui/state";
import { Chronology } from "@/features/history/Chronology";
import { day } from "@/features/history/dates";
import { ModelPanel, type ModelTab } from "@/features/history/ModelPanel";
import { PeriodRecord } from "@/features/history/PeriodRecord";
import { everyCommitKnown, periodParam } from "@/features/history/periods";
import { useActivity, useBranchLines, useCollectHistory, useHistoryState, useMilestones, useProjectSummary, useUpdateHistory } from "@/features/history/queries";
import { WhereItStands } from "@/features/history/WhereItStands";
import { useMemories } from "@/features/memory/queries";
import { SESSIONS_READ } from "@/features/overview/Figures";
import { useCurrentProject, useProjectGit } from "@/features/projects/queries";
import { useSessions } from "@/features/sessions/queries";
import { ApiClientError } from "@/lib/api";
import { formatNumber, plural, timeAgo } from "@/lib/format";
import { OutcomeUnknownError } from "@/lib/outcome";
import { PageHeader } from "@/layout/PageHeader";

const errorText = (err: unknown, fallback: string) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : fallback);
/** Notes read for the Notes lane: the list route's most. */
const NOTES_READ = 500;
const WIDTH = "max-w-[1680px]";
const GUTTER = "px-4 sm:px-6 lg:px-10 2xl:px-12";

export function HistoryPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Content key={project.id} projectId={project.id} name={project.name} />;
}

function Content({ projectId, name }: { projectId: string; name: string }) {
  const state = useHistoryState(projectId);
  const s = state.data;
  if (s?.enabled && s.collection.coverage) return <Collected projectId={projectId} name={name} s={s} />;
  return (
    <>
      <PageHeader title="History" description="How this project came to be: what Git records, and what a model you choose reads in it." className={WIDTH} />
      <div className={`${WIDTH} ${GUTTER} pb-16 pt-1`}>
        {state.isError ? (
          <State
            tone="danger"
            icon={ServerCrash}
            title="Couldn't load the project's history"
            action={
              <Button size="sm" onClick={() => void state.refetch()}>
                Try again
              </Button>
            }
          >
            The Buddy service didn't answer.
          </State>
        ) : !s ? (
          <div aria-busy="true" aria-label="Loading the history" className="space-y-4">
            <LoadingNote>Loading the history…</LoadingNote>
            <Skeleton className="h-5 w-96 max-w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : !s.enabled ? (
          <NotCollected projectId={projectId} />
        ) : (
          <Collecting projectId={projectId} s={s} />
        )}
      </div>
    </>
  );
}

function NotCollected({ projectId }: { projectId: string }) {
  const update = useUpdateHistory(projectId);
  const git = useProjectGit(projectId);
  const g = git.data;
  if (git.isPending)
    return (
      <div aria-busy="true" aria-label="Loading the history" className="space-y-4">
        <LoadingNote>Checking the repository…</LoadingNote>
        <Skeleton className="h-24 w-full" />
      </div>
    );
  // Without Git there is no history to collect; collecting would only fail. A failed check doesn't hide the offer.
  if (g && g.state !== "ok")
    return (
      <State icon={GitBranch} title={g.state === "path_missing" ? "The project's folder can't be found" : "History needs Git"}>
        {g.state === "not_a_repo"
          ? "This folder isn't a Git repository, so there's no history to read. To have one, run git init in the folder yourself: Buddy never runs Git commands that change a folder. Notes, sessions and the code map work without it."
          : g.state === "git_unavailable"
            ? "Buddy couldn't read Git for this folder. Git may not be installed, or it declined to open this repository (for example, because another user owns the folder). Run git status in the folder to see the reason."
            : "There's no history to read until the folder is back where Buddy expects it."}
      </State>
    );
  return (
    <State
      icon={History}
      title="Buddy hasn't read this project's history yet"
      action={
        <div className="space-y-2">
          <Button variant="primary" size="sm" disabled={update.isPending} onClick={() => update.mutate({ enabled: true })}>
            {update.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Collect the history
          </Button>
          {update.isError ? (
            <p role="alert" className="text-meta text-danger">
              {update.error instanceof OutcomeUnknownError ? "Buddy didn't answer, so it isn't known whether that started." : errorText(update.error, "That didn't start. Try again.")}
            </p>
          ) : null}
        </div>
      }
    >
      Buddy reads the commits, branches, tags and docs from Git without changing anything, and keeps what it learns on this computer. New commits are read as branches move. Nothing is sent to any model unless you switch AI reasoning on.
    </State>
  );
}

function Collecting({ projectId, s }: { projectId: string; s: IntelligenceState }) {
  const collect = useCollectHistory(projectId);
  const run = s.collection.lastRun;
  if (s.collectionPaused)
    return (
      <Lead id="history-paused" label="Needs your attention" title="Collection is paused">
        <p>Resume it in Settings, under Project history.</p>
      </Lead>
    );
  if (run?.status === "failed" || run?.status === "interrupted")
    return (
      <div role="alert">
        <Lead
          id="history-failed"
          label="Needs your attention"
          tone="danger"
          title="Reading the history didn't finish"
          actions={
            <Button disabled={collect.isPending} onClick={() => collect.mutate()}>
              Try again
            </Button>
          }
        >
          <p>{run.error ?? "It was interrupted before it finished."}</p>
        </Lead>
      </div>
    );
  return (
    <State icon={History} title="Reading the Git history…">
      {run ? `${formatNumber(run.commitsAdded)} commits so far. ` : ""}This runs in the background; the rest of Buddy works as usual.
    </State>
  );
}

function Collected({ projectId, name, s }: { projectId: string; name: string; s: IntelligenceState }) {
  const c = s.collection.coverage!;
  const milestones = useMilestones(projectId, c.asOf);
  const activity = useActivity(projectId, c.asOf);
  const branches = useBranchLines(projectId, c.asOf);
  const summary = useProjectSummary(projectId);
  const git = useProjectGit(projectId);
  const sessions = useSessions(projectId, SESSIONS_READ);
  const notes = useMemories(projectId, { limit: NOTES_READ });
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<ModelTab>("explanation");

  const list = milestones.data ?? [];
  const period = periodParam(list, params.get("period"));
  const select = (m: MilestoneCandidate) =>
    setParams(
      (p) => {
        p.set("period", String(m.index));
        return p;
      },
      { replace: true },
    );

  const citedBy = new Map<string, number>();
  const citedCommits = new Set<string>();
  for (const claim of summary.data?.summary?.claims ?? []) {
    for (const id of new Set(claim.evidence.flatMap((e) => (e.type === "milestone" ? [e.nodeId] : [])))) citedBy.set(id, (citedBy.get(id) ?? 0) + 1);
    for (const e of claim.evidence) if (e.type === "commit") citedCommits.add(e.sha);
  }
  const since = list[0]?.startedAt ?? activity.data?.from ?? null;
  const recent = git.data?.state === "ok" ? git.data.recentCommits : [];
  const main = c.defaultBranch?.replace(/^refs\/heads\//, "") ?? null;
  const empty = c.commits === 0;
  const other =
    sessions.isError || notes.isError
      ? ("error" as const)
      : sessions.data && notes.data
        ? { sessions: sessions.data.sessions.map((x) => x.startedAt), notes: notes.data.map((n) => n.createdAt), sessionsCapped: sessions.data.sessions.length >= SESSIONS_READ, notesCapped: notes.data.length >= NOTES_READ }
        : ("loading" as const);

  return (
    <>
      <header className={`${WIDTH} ${GUTTER} pb-6 pt-6 sm:pt-8`}>
        <h1 className="text-title font-[750] [overflow-wrap:anywhere]">{`How ${name} came to be`}</h1>
        <p className="mt-1.5 text-body">{empty ? "No commits yet." : `${plural(c.commits, "commit")} by ${plural(c.people, "contributor")}${since ? ` since ${day(since)}` : ""}.`}</p>
        <p className="mt-0.5 text-meta text-muted">
          {`${recordDetails(c)} Collected ${timeAgo(c.asOf)}.`}
          {s.collection.lastRun?.status === "running" ? <span className="ml-2 text-faint">Reading new commits…</span> : null}
        </p>
        {c.shallow ? <p className="mt-1 text-meta text-signal">This is a shallow clone: older history isn't on this computer, so the story starts where the clone does.</p> : null}
        {s.collection.limits.length > 0 ? (
          <details className="mt-1 text-meta text-muted">
            <summary className="cursor-pointer hover:text-fg">{`What this history can't show (${s.collection.limits.length})`}</summary>
            <ul className="mt-1 max-w-[90ch] list-disc space-y-0.5 pl-5">
              {s.collection.limits.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </header>

      <div className={`${WIDTH} ${GUTTER} space-y-8 pb-16`}>
        {empty ? (
          <section aria-label="Timeline" className="rounded-panel bg-panel px-5 py-6 shadow-panel">
            <p className="text-section font-semibold">This repository has no commits yet, so there's no history to draw.</p>
            <p className="mt-1 text-ui text-muted">Once there are commits, Buddy reads them as branches move, and the timeline starts with the first.</p>
          </section>
        ) : activity.isError ? (
          <p role="alert" className="text-ui text-danger">
            Couldn't load the commit activity.
          </p>
        ) : !activity.data || git.isPending ? (
          <div className="space-y-2">
            <LoadingNote>Loading the timeline…</LoadingNote>
            <Skeleton aria-label="Loading the timeline" className="h-44 w-full" />
          </div>
        ) : (
          <div className="rounded-panel bg-panel px-4 pb-4 pt-4 shadow-panel sm:px-5">
            <Chronology projectId={projectId} activity={activity.data} known={everyCommitKnown(c.commits, recent) ? recent : null} other={other} periods={list} selected={period} onSelect={select} />
          </div>
        )}

        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_27rem] xl:gap-x-14 2xl:grid-cols-[minmax(0,1fr)_31rem]">
          <div className="min-w-0 space-y-10">
            {empty ? null : milestones.isError ? (
              <p role="alert" className="text-ui text-danger">
                Couldn't load the periods.
              </p>
            ) : !milestones.data ? (
              <div className="space-y-2">
                <LoadingNote>Loading the periods…</LoadingNote>
                <Skeleton aria-label="Loading the periods" className="h-40 w-full" />
              </div>
            ) : !period ? (
              <p className="text-ui text-muted">No periods: there is no main branch with history to cut.</p>
            ) : (
              <PeriodRecord projectId={projectId} periods={list} period={period} main={main} onSelect={select} citedBy={citedBy} citedCommits={citedCommits} />
            )}
            <div className="border-t border-line pt-6">
              <WhereItStands projectId={projectId} branches={branches.data} mainBranch={main} />
            </div>
          </div>
          <div className="lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-5.5rem)] lg:overflow-y-auto lg:rounded-r-panel">
            <ModelPanel
              projectId={projectId}
              commits={c.commits}
              milestones={list}
              selectedMilestone={period?.id ?? null}
              onMilestone={(id) => {
                const m = list.find((x) => x.id === id);
                if (m) select(m);
              }}
              tab={tab}
              onTab={setTab}
            />
          </div>
        </div>
      </div>
    </>
  );
}

/** "2 branches, no tags, 6 fixes and 12 docs read." */
function recordDetails(c: CollectionCoverage): string {
  const count = (n: number, one: string, many = `${one}s`) => (n === 0 ? `no ${many}` : plural(n, one, many));
  const parts = [count(c.branches + c.remoteBranches, "branch", "branches"), count(c.tags, "tag")];
  if (c.merges > 0) parts.push(plural(c.merges, "merge"));
  parts.push(count(c.fixes, "fix", "fixes"));
  const text = `${parts.join(", ")} and ${plural(c.docs, "doc")} read.`;
  return text[0]!.toUpperCase() + text.slice(1);
}
