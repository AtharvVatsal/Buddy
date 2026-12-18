import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronsUpDown, Plus } from "lucide-react";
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
        className="group flex h-9 min-w-[5rem] max-w-[24rem] shrink items-center gap-2 rounded-control px-2 text-left transition-colors hover:bg-raised data-[state=open]:bg-raised"
      >
        {/* When room runs short the path gives way long before the name does. */}
        <span className="min-w-[2.5rem] max-w-[12rem] truncate text-[14px] font-semibold">{project?.name}</span>
        <span className="hidden min-w-0 shrink-[1000] truncate font-mono text-[12px] text-faint min-[1240px]:block">{project?.rootPath}</span>
        <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-faint group-hover:text-muted" />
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
              {p.id === project?.id ? <Check className="size-4 shrink-0 text-fg" /> : null}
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
