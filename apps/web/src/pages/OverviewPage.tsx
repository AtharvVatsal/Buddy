import { AlertTriangle, FolderX, GitBranch, GitFork, Loader2, ServerCrash } from "lucide-react";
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
 * The project at a glance: who it is, what needs you, what happened lately, and what Buddy knows. The order is the
 * order of importance; the one atmospheric touch is behind the project's name.
 */
export function OverviewPage() {
  const { project } = useCurrentProject();
  if (!project) return null;

  return (
    <div className="w-full max-w-[1280px] px-4 pb-24 pt-5 sm:px-6 sm:pt-6 lg:px-10 lg:pt-8">
      <ProjectIdentity project={project} />
      {project.pathStatus === "missing" ? <MissingFolderBanner /> : null}

      <div className="mt-6">
        <AttentionSection project={project} />
      </div>

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-6 min-[1180px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <RepositorySection project={project} />
        <div className="divide-y divide-line rounded-panel border border-line bg-surface shadow-panel">
          <div className="p-5 lg:p-6">
            <CodebaseSection project={project} />
          </div>
          <div className="p-5 lg:p-6">
            <MemorySection project={project} />
          </div>
          <div className="p-5 lg:p-6">
            <AgentSection project={project} />
          </div>
        </div>
      </div>
    </div>
  );
}

function ProjectIdentity({ project }: { project: Project }) {
  return (
    <header className="aurora-glow rounded-panel border border-line px-5 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-display font-bold">{project.name}</h1>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-meta text-muted">
            <span className="min-w-0 truncate font-mono text-faint" title={project.rootPath}>
              {project.rootPath}
            </span>
            <GitFacts project={project} />
            <IndexFact project={project} />
          </div>
        </div>
        <RemoveProjectButton project={project} />
      </div>
      <div className="mt-6 border-t border-line/70 pt-5">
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
    <div role="alert" className="mt-4 flex items-start gap-3 rounded-panel border border-signal/25 bg-signal-soft px-5 py-3 text-ui">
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
    <section aria-labelledby="repo-heading" className="min-w-0 rounded-panel border border-line bg-surface p-5 shadow-panel lg:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="repo-heading" className="text-section font-semibold">
          Recent development
        </h2>
        {git?.state === "ok" && git.recentCommits.length > 0 ? <span className="text-meta text-faint">Newest commits on {git.branch ?? "this checkout"}</span> : null}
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
