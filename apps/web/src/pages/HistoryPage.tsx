import { History, Loader2, ServerCrash } from "lucide-react";
import { useState } from "react";
import type { CollectionCoverage, IntelligenceState } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { Lead } from "@/components/ui/lead";
import { State } from "@/components/ui/state";
import { ActivityChart } from "@/features/history/ActivityChart";
import { day } from "@/features/history/dates";
import { ModelPanel, type ModelTab } from "@/features/history/ModelPanel";
import { useActivity, useBranchLines, useCollectHistory, useHistoryState, useMilestones, useProjectSummary, useUpdateHistory } from "@/features/history/queries";
import { Timeline } from "@/features/history/Timeline";
import { useCurrentProject } from "@/features/projects/queries";
import { ApiClientError } from "@/lib/api";
import { formatNumber, plural, timeAgo } from "@/lib/format";
import { PageHeader } from "@/layout/PageHeader";

const errorText = (err: unknown, fallback: string) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : fallback);

export function HistoryPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Content key={project.id} projectId={project.id} />;
}

function Content({ projectId }: { projectId: string }) {
  const state = useHistoryState(projectId);
  const s = state.data;
  return (
    <>
      <PageHeader title="History" description="How this project came to be: what Git records, and what a model you choose reads in it." className="max-w-[1440px]" />
      <div className="max-w-[1440px] px-4 pb-16 pt-1 sm:px-6 lg:px-10">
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
            <Skeleton className="h-5 w-96" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : !s.enabled ? (
          <NotCollected projectId={projectId} />
        ) : !s.collection.coverage ? (
          <Collecting projectId={projectId} s={s} />
        ) : (
          <Collected projectId={projectId} s={s} />
        )}
      </div>
    </>
  );
}

function NotCollected({ projectId }: { projectId: string }) {
  const update = useUpdateHistory(projectId);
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
              {errorText(update.error, "That didn't start. Try again.")}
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

function Collected({ projectId, s }: { projectId: string; s: IntelligenceState }) {
  const c = s.collection.coverage!;
  const milestones = useMilestones(projectId, c.asOf);
  const activity = useActivity(projectId, c.asOf);
  const branches = useBranchLines(projectId, c.asOf);
  const summary = useProjectSummary(projectId);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<ModelTab>("explanation");
  const list = milestones.data ?? [];
  const toggle = (id: string) => setSelected((cur) => (cur === id ? null : id));
  const citedBy = new Map<string, number>();
  for (const claim of summary.data?.summary?.claims ?? []) {
    for (const id of new Set(claim.evidence.flatMap((e) => (e.type === "milestone" ? [e.nodeId] : [])))) citedBy.set(id, (citedBy.get(id) ?? 0) + 1);
  }
  const since = list[0]?.startedAt ?? activity.data?.from ?? null;

  return (
    <div className="space-y-5">
      <section aria-label="The record" className="space-y-5 rounded-panel border border-line bg-surface p-5 shadow-panel sm:p-6">
        <div className="space-y-1">
          <p className="text-section font-semibold">{`${plural(c.commits, "commit")} by ${plural(c.people, "contributor")}${since ? ` since ${day(since)}` : ""}.`}</p>
          <p className="text-meta text-muted">
            {`${recordDetails(c)} Collected ${timeAgo(c.asOf)}.`}
            {s.collection.lastRun?.status === "running" ? <span className="ml-2 text-faint">Reading new commits…</span> : null}
          </p>
          {c.shallow ? <p className="text-meta text-signal">This is a shallow clone: older history isn't on this computer, so the story starts where the clone does.</p> : null}
          {s.collection.limits.length > 0 ? (
            <details className="text-meta text-muted">
              <summary className="cursor-pointer hover:text-fg">{`What this history can't show (${s.collection.limits.length})`}</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {s.collection.limits.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
        {activity.isError ? (
          <p role="alert" className="text-ui text-danger">
            Couldn't load the commit activity.
          </p>
        ) : !activity.data ? (
          <div className="space-y-2">
            <LoadingNote>Loading the commit activity…</LoadingNote>
            <Skeleton aria-label="Loading the commit activity" className="h-40 w-full" />
          </div>
        ) : (
          <ActivityChart activity={activity.data} milestones={list} asOf={c.asOf} selected={selected} onSelect={toggle} />
        )}
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_30rem]">
        <section aria-labelledby="developed-heading" className="rounded-panel border border-line bg-surface p-5 shadow-panel sm:p-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 id="developed-heading" className="text-section font-semibold">
              How it developed
            </h2>
            <span className="rounded-full border border-dashed border-edge px-2 text-micro leading-5 text-muted">Candidates, not confirmed</span>
          </div>
          <p className="mt-1 text-meta text-muted">Stretches of the main branch, cut by rules at tags, version changes and long pauses: candidates for milestones, not confirmed ones.</p>
          <div className="mt-4">
            {milestones.isError ? (
              <p role="alert" className="text-ui text-danger">
                Couldn't load the milestones.
              </p>
            ) : !milestones.data ? (
              <div className="space-y-2">
                <LoadingNote>Loading milestones…</LoadingNote>
                <Skeleton aria-label="Loading milestones" className="h-24 w-full" />
              </div>
            ) : (
              <>
                {list.length === 0 ? <p className="mb-4 text-ui text-muted">No milestone candidates: there is no main branch with history to cut.</p> : null}
                <Timeline projectId={projectId} milestones={list} branches={branches.data} mainBranch={c.defaultBranch?.replace(/^refs\/heads\//, "") ?? null} selected={selected} onSelect={toggle} citedBy={citedBy} />
              </>
            )}
          </div>
        </section>
        <div className="xl:sticky xl:top-6 xl:max-h-[calc(100vh-3rem)] xl:overflow-y-auto xl:rounded-panel">
          <ModelPanel
            projectId={projectId}
            milestones={list}
            selectedMilestone={selected}
            onMilestone={(id) => setSelected(id)}
            tab={tab}
            onTab={setTab}
          />
        </div>
      </div>
    </div>
  );
}

/** "2 branches, no tags, 6 fixes and 12 docs read." */
function recordDetails(c: CollectionCoverage): string {
  const count = (n: number, one: string, many = `${one}s`) => (n === 0 ? `no ${many}` : plural(n, one, many));
  const parts = [count(c.branches + c.remoteBranches, "branch", "branches"), count(c.tags, "tag")];
  if (c.merges > 0) parts.push(plural(c.merges, "merge"));
  parts.push(count(c.fixes, "fix", "fixes"));
  return `${parts.join(", ")} and ${plural(c.docs, "doc")} read.`;
}
