import { AlertTriangle, Brain, FolderX, GitFork, PlugZap, ServerCrash } from "lucide-react";
import type { Project } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { CommitRail, NoCommitsYet, RepositoryHeader } from "@/features/git/CommitRail";
import { CodebaseSection } from "@/features/indexing/CodebaseSection";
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

      <div className="grid gap-12 px-6 py-8 lg:px-10 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-12">
          <CodebaseSection project={project} />
          <RepositorySection project={project} />
        </div>
        <NextSteps />
      </div>
    </>
  );
}

function MissingFolderBanner() {
  return (
    <div role="alert" className="flex items-start gap-3 border-b border-warn/25 bg-warn-soft px-6 py-3 text-sm lg:px-10">
      <FolderX className="mt-0.5 size-4 shrink-0 text-warn" />
      <p className="text-warn">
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
            <Skeleton className="h-8 w-72" />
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

/** Honest placeholders: these capabilities do not exist yet, so no numbers are shown. */
function NextSteps() {
  const steps = [
    { icon: Brain, title: "Save a first memory", text: "Record a decision or convention so the next session starts with it." },
    { icon: PlugZap, title: "Connect Claude Code", text: "Let Claude retrieve project context and see what it did." },
  ];

  return (
    <aside aria-labelledby="next-heading" className="xl:border-l xl:border-line xl:pl-10">
      <h2 id="next-heading" className="text-[15px] font-semibold tracking-tight">
        Getting this project ready
      </h2>
      <p className="mt-1 text-sm text-muted">The project is registered and indexed, and its Git state is live. These steps aren't available in this version yet.</p>
      <ul className="mt-5 space-y-5">
        {steps.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-3">
            <Icon className="mt-0.5 size-[18px] shrink-0 text-faint" strokeWidth={1.6} />
            <div>
              <p className="text-sm font-medium text-fg/80">{title}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-faint">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}
