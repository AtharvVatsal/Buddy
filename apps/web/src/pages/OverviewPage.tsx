import { AlertTriangle, FolderX, GitBranch, GitFork, Loader2, ServerCrash } from "lucide-react";
import { Link } from "react-router-dom";
import type { Project } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { CommitRail, describeChanges, NoCommitsYet } from "@/features/git/CommitRail";
import { AttentionSection } from "@/features/attention/AttentionSection";
import { CodebaseSection } from "@/features/indexing/CodebaseSection";
import { useIndex } from "@/features/indexing/useIndex";
import { MemorySection } from "@/features/memory/MemorySection";
import { AgentSection } from "@/features/sessions/AgentSection";
import { AboutSection } from "@/features/projects/AboutSection";
import { RemoveProjectButton } from "@/features/projects/RemoveProjectDialog";
import { useCurrentProject, useProjectGit } from "@/features/projects/queries";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";

/**
 * The project at a glance: who it is, what needs you, what happened lately, and what Buddy knows. An open page rather
 * than a stack of boxes: the identity is a header, the working column (attention, then the commits) takes two thirds,
 * and what Buddy knows sits in a quieter column beside it, divided by hairlines.
 */
export function OverviewPage() {
  const { project } = useCurrentProject();
  if (!project) return null;

  return (
    <div className="w-full max-w-[1560px] px-4 pb-24 pt-6 sm:px-6 sm:pt-8 lg:px-10 2xl:px-12">
      <ProjectIdentity project={project} />
      {project.pathStatus === "missing" ? <MissingFolderBanner /> : null}

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] items-start gap-x-12 gap-y-12 xl:grid-cols-12">
        <div className="min-w-0 space-y-12 xl:col-span-8">
          <AttentionSection project={project} />
          <RepositorySection project={project} />
        </div>
        <div className="min-w-0 divide-y divide-line xl:col-span-4 xl:border-l xl:border-line xl:pl-10 [&>*]:py-7 [&>*:first-child]:pt-0">
          <CodebaseSection project={project} />
          <MemorySection project={project} />
          <AgentSection project={project} />
        </div>
      </div>
    </div>
  );
}

function ProjectIdentity({ project }: { project: Project }) {
  return (
    <header className="border-b border-line pb-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-display font-bold">{project.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-meta text-muted">
            <span className="min-w-0 truncate font-mono text-faint" title={project.rootPath}>
              {project.rootPath}
            </span>
            <GitFacts project={project} />
            <IndexFact project={project} />
          </div>
        </div>
        <RemoveProjectButton project={project} />
      </div>
      <div className="mt-6">
        <AboutSection project={project} />
      </div>
    </header>
  );
}

/** Branch and working tree, in words. */
function GitFacts({ project }: { project: Project }) {
  const { data } = useProjectGit(project.id);
  if (!data || data.state !== "ok") return null;
  const changes = describeChanges(data.changes);
  return (
    <>
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <GitBranch aria-hidden className="size-3.5 shrink-0 text-faint" />
        <span className="truncate font-mono text-fg">{data.branch ?? "Detached HEAD"}</span>
      </span>
      <span className={cn("inline-flex items-center gap-1.5", changes ? "text-signal" : "text-ok")}>
        <span aria-hidden className={cn("size-1.5 rounded-full", changes ? "bg-signal" : "bg-ok")} />
        {changes ?? "Working tree clean"}
      </span>
    </>
  );
}

/** Whether the code index is current. */
function IndexFact({ project }: { project: Project }) {
  const { run, summary, isRunning } = useIndex(project.id);
  if (isRunning) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Loader2 aria-hidden className="size-3.5 animate-spin text-accent" />
        Indexing
      </span>
    );
  }
  if (run?.status === "failed") return <span className="text-danger">Indexing failed</span>;
  if (summary?.indexedAt) return <span>Indexed {timeAgo(summary.indexedAt)}</span>;
  return run ? null : <span>Not indexed yet</span>;
}

function MissingFolderBanner() {
  return (
    <div role="alert" className="mt-6 flex items-start gap-3 rounded-r-panel border-l-2 border-signal bg-signal-soft px-5 py-3 text-ui">
      <FolderX aria-hidden className="mt-0.5 size-4 shrink-0 text-signal" />
      <p className="text-signal">
        This folder can no longer be found. It may have been moved or deleted. Restore it, or remove this project and add it again from its new location.
      </p>
    </div>
  );
}

/** What happened lately in the repository: its newest commits, as a rail. */
function RepositorySection({ project }: { project: Project }) {
  const { data: git, isPending, isError, refetch, isFetching } = useProjectGit(project.id);

  return (
    <section aria-labelledby="repo-heading" className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-3">
        <h2 id="repo-heading" className="text-section font-semibold">
          Recent development
        </h2>
        {git?.state === "ok" && git.recentCommits.length > 0 ? (
          <span className="flex items-baseline gap-4 text-meta text-faint">
            Newest commits on {git.branch ?? "this checkout"}
            <Link to="/history" className="font-medium text-accent underline-offset-2 hover:underline">
              The whole history
            </Link>
          </span>
        ) : null}
      </div>

      <div className="mt-4">
        {isPending ? (
          <div aria-busy="true" aria-label="Reading repository" className="space-y-4">
            <LoadingNote>Reading the repository…</LoadingNote>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : isError ? (
          <State
            tone="danger"
            icon={ServerCrash}
            title="Couldn't read this repository"
            action={
              <Button size="sm" onClick={() => void refetch()} disabled={isFetching}>
                Try again
              </Button>
            }
          >
            The Buddy service didn't return Git details. Check that it's still running.
          </State>
        ) : git.state === "ok" ? (
          git.recentCommits.length > 0 ? (
            <CommitRail commits={git.recentCommits} />
          ) : (
            <NoCommitsYet />
          )
        ) : git.state === "not_a_repo" ? (
          <State icon={GitFork} title="This folder isn't a Git repository">
            Buddy can still keep notes and, later, index the files here. Commit history and change tracking need Git; run <code className="font-mono text-fg">git init</code> in the folder to turn it on.
          </State>
        ) : git.state === "git_unavailable" ? (
          <State icon={AlertTriangle} title="Buddy couldn't read Git for this folder">
            Git may not be installed, or it declined to open this repository (for example, because another user owns the folder). Run <code className="font-mono text-fg">git status</code> in the folder to see the reason.
          </State>
        ) : (
          <State icon={FolderX} title="Folder not found">
            There's no Git information to show until the folder is back.
          </State>
        )}
      </div>
    </section>
  );
}
