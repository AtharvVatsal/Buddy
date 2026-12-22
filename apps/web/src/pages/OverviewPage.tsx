import { Fragment, useEffect, useState } from "react";
import { Check, Copy, FolderX, GitBranch, Loader2 } from "lucide-react";
import type { Project } from "@buddy/shared";
import { describeChanges } from "@/features/git/CommitRail";
import { useArchitecture } from "@/features/architecture/queries";
import { AttentionSection } from "@/features/attention/AttentionSection";
import { CodebaseSection } from "@/features/indexing/CodebaseSection";
import { useIndex } from "@/features/indexing/useIndex";
import { Figures, LatestSession } from "@/features/overview/Figures";
import { ProjectMap } from "@/features/overview/ProjectMap";
import { ProjectTimeline } from "@/features/overview/ProjectTimeline";
import { AboutSection } from "@/features/projects/AboutSection";
import { RemoveProjectButton } from "@/features/projects/RemoveProjectDialog";
import { useCurrentProject, useProjectGit } from "@/features/projects/queries";
import { cn } from "@/lib/cn";
import { formatNumber, timeAgo } from "@/lib/format";

/**
 * The project's command centre. On the left, who the project is, what needs the developer and three figures; on the
 * right, the architecture as a small map (or, until one is drawn, what Buddy is doing for the project) and the code
 * index; across the bottom, what happened over time.
 */
export function OverviewPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Overview project={project} />;
}

function Overview({ project }: { project: Project }) {
  // Without a diagram the right column lists the setup steps, which offer to index and follow the run themselves.
  const arch = useArchitecture(project.id, null);
  const steps = arch.isError || (arch.isSuccess && arch.data.diagram === null);
  return (
    <div className="mx-auto grid w-full max-w-[1680px] grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 px-4 pb-24 pt-6 sm:px-7 sm:pt-8 tabs:grid-cols-[minmax(340px,440px)_minmax(0,1fr)] roomy:grid-cols-[minmax(380px,520px)_minmax(0,1fr)] roomy:px-10 roomy:pt-10">
      <div className="min-w-0 space-y-[22px]">
        <ProjectIdentity project={project} />
        {project.pathStatus === "missing" ? <MissingFolderBanner /> : null}
        <AttentionSection project={project} />
        <Figures project={project} />
      </div>
      <div className="min-w-0 space-y-8 tabs:col-start-2 tabs:row-start-1 tabs:pt-14">
        <ProjectMap project={project} />
        <CodebaseSection project={project} quietUntilIndexed={steps} />
        <LatestSession project={project} />
      </div>
      <div className="min-w-0 tabs:col-span-2">
        <ProjectTimeline project={project} />
      </div>
    </div>
  );
}

function ProjectIdentity({ project }: { project: Project }) {
  return (
    <header className="min-w-0">
      <div className="flex items-start justify-between gap-4">
        <FolderPath path={project.rootPath} />
        <div className="-mr-2 -mt-1 shrink-0">
          <RemoveProjectButton project={project} />
        </div>
      </div>
      <h1 className="mt-1.5 break-words text-display font-extrabold md:text-hero">{project.name}</h1>
      <div className="mt-3.5">
        <AboutSection project={project} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-ui text-muted">
        <GitFacts project={project} />
        <IndexFact project={project} />
      </div>
    </header>
  );
}

/** The whole folder path, wrapped rather than cut, with a button that copies it. */
function FolderPath({ path }: { path: string }) {
  const [said, setSaid] = useState<"" | "Copied" | "Couldn't copy">("");
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(""), 1800);
    return () => clearTimeout(t);
  }, [said]);
  const copy = () => {
    // clipboard access can be refused (permissions, an insecure origin): say so instead of failing silently
    if (!navigator.clipboard) return setSaid("Couldn't copy");
    navigator.clipboard.writeText(path).then(
      () => setSaid("Copied"),
      () => setSaid("Couldn't copy"),
    );
  };
  return (
    <div className="flex min-w-0 items-start gap-1.5">
      {/* breaks only after a separator, so no folder name is split; one too long for the line still wraps */}
      <p className="min-w-0 py-0.5 font-mono text-meta text-faint [overflow-wrap:anywhere]">
        {path.split(/(?<=[\\/])/).map((part, i) => (
          <Fragment key={i}>
            {i > 0 ? <wbr /> : null}
            {part}
          </Fragment>
        ))}
      </p>
      <button
        type="button"
        onClick={copy}
        aria-label="Copy the folder path"
        title="Copy the folder path"
        className="-my-0.5 grid size-6 shrink-0 place-items-center rounded-control text-faint transition-colors duration-[120ms] hover:bg-raised hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
      >
        {said === "Copied" ? <Check aria-hidden className="size-3.5 text-ok" /> : <Copy aria-hidden className="size-3.5" />}
      </button>
      <span role="status" className={cn("shrink-0 py-0.5 text-meta", said === "Copied" ? "text-ok" : "text-danger")}>
        {said}
      </span>
    </div>
  );
}

/** Branch and working tree, in words; or that there is no Git, or that Git couldn't be read. */
function GitFacts({ project }: { project: Project }) {
  const { data, isError } = useProjectGit(project.id);
  if (isError || data?.state === "git_unavailable") return <span className="text-faint">Git couldn't be read</span>;
  if (data?.state === "not_a_repo") return <span className="text-faint">Not a Git repository</span>;
  if (!data || data.state !== "ok") return null;
  const changes = describeChanges(data.changes);
  return (
    <>
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <GitBranch aria-hidden className="size-3.5 shrink-0 text-faint" />
        <span className="truncate font-mono text-fg">{data.branch ?? "Detached HEAD"}</span>
      </span>
      <span className={cn("inline-flex items-center gap-1.5 font-medium", changes ? "text-signal" : "text-ok")}>
        <span aria-hidden className={cn("size-1.5 rounded-full", changes ? "bg-signal" : "bg-ok")} />
        {changes ?? "Working tree clean"}
      </span>
    </>
  );
}

/** Whether the code index is current; while a run reads the files, how far it has got. */
function IndexFact({ project }: { project: Project }) {
  const { run, summary, isRunning } = useIndex(project.id);
  if (isRunning && run) {
    const counted = run.phase === "scanning" && run.filesTotal !== null && run.filesTotal > 0;
    return (
      <span role="status" className="inline-flex items-center gap-2.5 text-signal">
        <Loader2 aria-hidden className="size-3.5 animate-spin" />
        {counted ? (
          <>
            <span>
              Reading the files: <b className="font-semibold tabular-nums">{formatNumber(run.filesProcessed)}</b> of <span className="tabular-nums">{formatNumber(run.filesTotal!)}</span>
            </span>
            <span aria-hidden className="h-1 w-24 overflow-hidden rounded-full bg-raised">
              <span className="block h-full rounded-full bg-signal" style={{ width: `${Math.min(100, (run.filesProcessed / run.filesTotal!) * 100)}%` }} />
            </span>
          </>
        ) : (
          "Finding the project's files"
        )}
      </span>
    );
  }
  if (run?.status === "failed") return <span className="text-danger">Indexing failed</span>;
  if (summary?.indexedAt) return <span>Indexed {timeAgo(summary.indexedAt)}</span>;
  return run ? null : <span>Not indexed yet</span>;
}

function MissingFolderBanner() {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-r-row border-l-2 border-signal bg-signal-soft px-4 py-3 text-ui">
      <FolderX aria-hidden className="mt-0.5 size-4 shrink-0 text-signal" />
      <p className="text-fg">
        This folder can no longer be found. It may have been moved or deleted. Restore it, or remove this project and add it again from its new location.
      </p>
    </div>
  );
}
