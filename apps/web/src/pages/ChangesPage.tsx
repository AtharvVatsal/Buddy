import type { ReactNode } from "react";
import { GitBranch, GitCompareArrows, ServerCrash } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import type { ChangeAnalysis } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { AttentionBand } from "@/features/changes/AttentionBand";
import { ChangesRail } from "@/features/changes/ChangesRail";
import { Evidence } from "@/features/changes/Evidence";
import { AnalysisBands, FileView, WholeChange } from "@/features/changes/ChangeInvestigation";
import { useChanges } from "@/features/codebase/queries";
import { useCurrentProject, useProjectGit } from "@/features/projects/queries";

export function ChangesPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Content key={project.id} projectId={project.id} />;
}

function Content({ projectId }: { projectId: string }) {
  const q = useChanges(projectId);
  const c = q.data;

  if (q.isError)
    return (
      <Frame>
        <State
          tone="danger"
          icon={ServerCrash}
          title="Couldn't analyse the changes"
          action={
            <Button size="sm" onClick={() => void q.refetch()}>
              Try again
            </Button>
          }
        >
          The Buddy service didn't answer.
        </State>
      </Frame>
    );
  if (!c)
    return (
      <Frame>
        <div aria-busy="true" aria-label="Analysing changes" className="max-w-2xl space-y-4">
          <LoadingNote>Assessing your uncommitted changes…</LoadingNote>
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-5 w-80" />
        </div>
      </Frame>
    );
  if (!c.isGitRepo)
    return (
      <Frame>
        <State icon={GitBranch} title="This project isn't a git repository">
          Buddy finds changes by asking Git what is uncommitted, so there is nothing to show here. Buddy never runs Git commands that change a folder: initialise a repository yourself, or ask an agent to name the files it changed.
        </State>
      </Frame>
    );
  if (c.changed.length === 0)
    return (
      <Frame>
        <State
          icon={GitCompareArrows}
          title="No uncommitted changes"
          action={
            <Button size="sm" variant="ghost" onClick={() => void q.refetch()} disabled={q.isFetching}>
              Refresh
            </Button>
          }
        >
          The working tree matches the last commit. When an agent or you change files, Buddy shows what they could affect, the tests worth running and why the change deserves a look.
        </State>
      </Frame>
    );
  return <Workspace projectId={projectId} c={c} refreshing={q.isFetching} onRefresh={() => void q.refetch()} />;
}

/** The plain page for the states without a change: the heading, then the state. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[1600px] px-4 pb-24 pt-6 sm:px-7 sm:pt-8 roomy:px-10 roomy:pt-10">
      <h1 className="mb-6 text-title font-bold">Uncommitted changes</h1>
      {children}
    </div>
  );
}

function Workspace({ projectId, c, refreshing, onRefresh }: { projectId: string; c: ChangeAnalysis; refreshing: boolean; onRefresh: () => void }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get("f") ?? "";
  // a file committed or reverted since it was opened falls back to the whole change, and says so
  const gone = asked !== "" && !c.changed.some((f) => f.path === asked);
  const selected = gone ? "" : asked;
  const git = useProjectGit(projectId);
  const select = (path: string) => setParams(path ? { f: path } : {}, { replace: true });

  return (
    <div className="grid min-h-0 flex-1 tabs:h-[calc(100dvh-3.5rem)] tabs:flex-none tabs:grid-cols-[19rem_minmax(0,1fr)] tabs:grid-rows-[minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)]">
      <ChangesRail c={c} branch={git.data?.state === "ok" ? git.data.branch : null} selected={selected} onSelect={select} refreshing={refreshing} onRefresh={onRefresh} />

      <div className="relative min-h-0 min-w-0 max-tabs:border-t max-tabs:border-line tabs:overflow-y-auto roomy:overflow-hidden">
        <div className="roomy:grid roomy:h-full roomy:grid-cols-[minmax(0,1fr)_22rem] roomy:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[minmax(0,1fr)_25rem]">
          <section aria-label="Investigation" className="relative min-w-0 space-y-6 px-4 pb-12 pt-6 sm:px-7 roomy:overflow-y-auto roomy:px-10 roomy:pb-16">
            {c.risk ? <AttentionBand risk={c.risk} /> : null}
            <AnalysisBands projectId={projectId} c={c} />
            {gone ? (
              <p role="status" className="text-meta text-muted">
                <span className="font-mono text-fg">{asked}</span> has no uncommitted changes anymore, so the whole change is shown.
              </p>
            ) : null}
            <div className="pt-2">{selected ? <FileView key={selected} projectId={projectId} c={c} path={selected} /> : <WholeChange c={c} />}</div>
          </section>

          <aside aria-label="Evidence" className="relative min-w-0 border-t border-line px-4 pb-16 pt-7 sm:px-7 roomy:overflow-y-auto roomy:border-l roomy:border-t-0 roomy:bg-surface/40 roomy:px-6 roomy:pt-6">
            <Evidence c={c} />
          </aside>
        </div>
      </div>
    </div>
  );
}
