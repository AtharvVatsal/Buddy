import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronsUpDown, GitBranch, Plus } from "lucide-react";
import { useSelection } from "@/store/selection";
import { useUi } from "@/store/ui";
import { describeChanges } from "@/features/git/CommitRail";
import { useCurrentProject, useProjectGit } from "@/features/projects/queries";
import { cn } from "@/lib/cn";

/** The project's first letter, as a small mark that tells projects apart in the switcher. */
function Monogram({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-[7px] border border-line-strong bg-raised font-bold text-fg", className)}>
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** Branch and working tree, when the folder is a Git repository Buddy can read. */
function GitLine({ projectId }: { projectId: string }) {
  const { data } = useProjectGit(projectId);
  if (!data || data.state !== "ok") return null;
  const changes = describeChanges(data.changes);
  return (
    <span className="mt-1.5 flex min-w-0 items-center gap-1.5 text-micro text-faint">
      <GitBranch aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0 truncate font-mono">{data.branch ?? "Detached HEAD"}</span>
      <span aria-hidden className={cn("ml-auto size-1.5 shrink-0 rounded-full", changes ? "bg-signal" : "bg-ok")} />
      <span className="shrink-0">{changes ? "changed" : "clean"}</span>
    </span>
  );
}

/** Branch name only, for the top bar; the working-tree state is in the full form and on Overview. */
function BranchName({ projectId }: { projectId: string }) {
  const { data } = useProjectGit(projectId);
  if (!data || data.state !== "ok") return null;
  return (
    <span className="flex min-w-0 items-center gap-1 font-mono text-micro text-faint">
      <GitBranch aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{data.branch ?? "Detached HEAD"}</span>
    </span>
  );
}

/**
 * The project you're in, and the way to another. `bar`: the name and branch in the top bar. `full`: name, path and
 * working-tree state, in the navigation sheet.
 */
export function ProjectSwitcher({ variant = "bar" }: { variant?: "bar" | "full" }) {
  const { project, projects } = useCurrentProject();
  const select = useSelection((s) => s.selectProject);
  const openAdd = useUi((s) => s.setAddProjectOpen);

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Project: ${project?.name ?? "none"}. Switch project`}
        title={variant === "bar" ? project?.rootPath : undefined}
        className={cn(
          "group min-w-0 rounded-control text-left transition-colors duration-[140ms] hover:bg-surface data-[state=open]:bg-surface",
          variant === "bar" ? "flex h-[34px] max-w-full items-center gap-2 px-2.5" : "block w-full rounded-row px-2.5 py-2",
        )}
      >
        {variant === "bar" ? (
          <>
            <span className="min-w-0 truncate text-ui font-[650]">{project?.name}</span>
            <span className="hidden min-w-0 max-w-[14ch] roomy:block">{project ? <BranchName projectId={project.id} /> : null}</span>
            <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-faint group-hover:text-muted" />
          </>
        ) : (
          <>
            <span className="flex items-center gap-2.5">
              <Monogram name={project?.name ?? "?"} className="size-7 text-ui" />
              <span className="min-w-0 flex-1 truncate text-section font-semibold">{project?.name}</span>
              <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-faint group-hover:text-muted" />
            </span>
            <span className="mt-1.5 block truncate font-mono text-micro text-faint" title={project?.rootPath}>
              {project?.rootPath}
            </span>
            {project ? <GitLine projectId={project.id} /> : null}
          </>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          side="bottom"
          align="start"
          sideOffset={6}
          className="z-[70] min-w-64 max-w-80 rounded-panel bg-panel p-1.5 shadow-pop data-[state=open]:animate-[fade-in_120ms_ease-out]"
        >
          <p className="px-2.5 pb-1 pt-1.5 text-micro font-semibold text-faint">Projects</p>
          {projects.map((p) => (
            <Menu.Item
              key={p.id}
              onSelect={() => select(p.id)}
              className="flex cursor-default items-center gap-2.5 rounded-control px-2.5 py-2 text-meta outline-none data-[highlighted]:bg-raised"
            >
              <Monogram name={p.name} className="size-6 text-micro" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-fg">{p.name}</span>
                <span className="block truncate font-mono text-micro text-faint">{p.rootPath}</span>
              </span>
              {p.id === project?.id ? <Check aria-hidden className="size-4 shrink-0 text-accent" /> : null}
            </Menu.Item>
          ))}
          <Menu.Separator className="my-1.5 h-px bg-line" />
          <Menu.Item
            onSelect={() => openAdd(true)}
            className="flex cursor-default items-center gap-2.5 rounded-control px-2.5 py-2 text-meta text-muted outline-none data-[highlighted]:bg-raised data-[highlighted]:text-fg"
          >
            <Plus aria-hidden className="size-4" />
            Add project
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
