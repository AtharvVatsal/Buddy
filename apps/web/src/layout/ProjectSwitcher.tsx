import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronsUpDown, FolderGit2, Plus } from "lucide-react";
import { useSelection } from "@/store/selection";
import { useUi } from "@/store/ui";
import { useCurrentProject } from "@/features/projects/queries";

export function ProjectSwitcher() {
  const { project, projects } = useCurrentProject();
  const select = useSelection((s) => s.selectProject);
  const openAdd = useUi((s) => s.setAddProjectOpen);

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Project: ${project?.name ?? "none"}. Switch project`}
        className="group flex h-11 w-full items-center gap-2.5 rounded-control border border-line bg-surface px-2.5 text-left transition-colors hover:border-line-strong hover:bg-raised data-[state=open]:border-line-strong"
      >
        <FolderGit2 className="size-4 shrink-0 text-accent" strokeWidth={1.7} />
        <span className="hidden min-w-0 flex-1 lg:block">
          <span className="block truncate text-[13px] font-medium leading-tight">{project?.name}</span>
          <span className="block truncate text-[11px] leading-tight text-faint">
            {projects.length === 1 ? "1 project" : `${projects.length} projects`}
          </span>
        </span>
        <ChevronsUpDown className="hidden size-3.5 shrink-0 text-faint group-hover:text-muted lg:block" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          side="bottom"
          align="start"
          sideOffset={6}
          className="z-50 min-w-60 max-w-80 rounded-panel border border-line-strong bg-surface p-1.5 shadow-2xl shadow-black/50"
        >
          {projects.map((p) => (
            <Menu.Item
              key={p.id}
              onSelect={() => select(p.id)}
              className="flex cursor-default items-center gap-2 rounded-control px-2.5 py-2 text-[13px] outline-none data-[highlighted]:bg-raised"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{p.name}</span>
                <span className="block truncate font-mono text-[11px] text-faint">{p.rootPath}</span>
              </span>
              {p.id === project?.id ? <Check className="size-4 shrink-0 text-accent" /> : null}
            </Menu.Item>
          ))}
          <Menu.Separator className="my-1.5 h-px bg-line" />
          <Menu.Item
            onSelect={() => openAdd(true)}
            className="flex cursor-default items-center gap-2 rounded-control px-2.5 py-2 text-[13px] text-muted outline-none data-[highlighted]:bg-raised data-[highlighted]:text-fg"
          >
            <Plus className="size-4" />
            Add project
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
