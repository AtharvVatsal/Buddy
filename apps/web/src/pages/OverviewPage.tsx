import { AlertTriangle, FolderX, GitFork, ServerCrash } from "lucide-react";
import type { Project } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { CommitRail, NoCommitsYet, RepositoryHeader } from "@/features/git/CommitRail";
import { AttentionSection } from "@/features/attention/AttentionSection";
import { CodebaseSection } from "@/features/indexing/CodebaseSection";
import { MemorySection } from "@/features/memory/MemorySection";
import { AgentSection } from "@/features/sessions/AgentSection";
import { AboutSection } from "@/features/projects/AboutSection";
import { RemoveProjectButton } from "@/features/projects/RemoveProjectDialog";
import { useCurrentProject, useProjectGit } from "@/features/projects/queries";
import { PageHeader } from "@/layout/PageHeader";

export function OverviewPage() {
  const { project } = useCurrentProject();
  if (!project) return null;

  return (
    <>
      <PageHeader
        title={project.name}
        description={<span className="font-mono text-[13px] text-faint">{project.rootPath}</span>}
        actions={<RemoveProjectButton project={project} />}
      />

      {project.pathStatus === "missing" ? <MissingFolderBanner /> : null}

      <div className="max-w-[1200px] space-y-12 px-6 pb-24 pt-6 lg:px-10">
        <AttentionSection project={project} />
        <AboutSection project={project} />
        {/* The rest stays quiet: columns under one rule, four across from 1240px, two from 760px. */}
        <div className="grid gap-x-10 gap-y-12 border-t border-line pt-9 min-[760px]:grid-cols-2 min-[1240px]:grid-cols-4">
          <CodebaseSection project={project} />
          <MemorySection project={project} />
          <RepositorySection project={project} />
          <AgentSection project={project} />
        </div>
      </div>
    </>
  );
}

function MissingFolderBanner() {
  return (
    <div role="alert" className="flex items-start gap-3 border-b border-signal/25 bg-signal-soft px-6 py-3 text-sm lg:px-10">
      <FolderX className="mt-0.5 size-4 shrink-0 text-signal" />
      <p className="text-signal">
        This folder can no longer be found. It may have been moved or deleted. Restore it, or remove this project and add it again from its new location.
      </p>
    </div>
  );
}

function RepositorySection({ project }: { project: Project }) {
  const { data: git, isPending, isError, refetch, isFetching } = useProjectGit(project.id);

  return (
    <section aria-labelledby="repo-heading" className="min-w-0">
      <h2 id="repo-heading" className="text-[15px] font-semibold tracking-tight">
        Repository
      </h2>

      <div className="mt-4">
        {isPending ? (
          <div aria-busy="true" aria-label="Reading repository" className="space-y-4">
            <LoadingNote>Reading the repository…</LoadingNote>
            <Skeleton className="h-8 w-full max-w-72" />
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
          <div className="space-y-6">
            <RepositoryHeader git={git} />
            {git.recentCommits.length > 0 ? (
              <div>
                <h3 className="mb-1 text-[13px] font-medium text-muted">Recent commits</h3>
                <CommitRail commits={git.recentCommits} />
              </div>
            ) : (
              <NoCommitsYet />
            )}
          </div>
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
