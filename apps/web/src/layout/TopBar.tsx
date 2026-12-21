import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import type { IntegrationStatus } from "@buddy/shared";
import { api } from "@/lib/api";
import { integrationKeys } from "@/features/integrations/queries";
import { useCurrentProject, useHealth } from "@/features/projects/queries";
import { cn } from "@/lib/cn";
import { LogoMark } from "./Logo";
import { APPLICATION_GROUP, PROJECT_GROUPS, type NavItem } from "./nav";
import { ProjectSwitcher } from "./ProjectSwitcher";

const PROJECT_ITEMS = PROJECT_GROUPS.flatMap((g) => g.items);

/**
 * Whether the agents are connected, from the last check Integrations or Sessions made. The check runs each agent's
 * command line, so the top bar only reads a result that is already known and never starts one itself.
 */
function useKnownConnection(projectId: string | undefined): { tone: "ok" | "signal" | "faint"; label: string } | null {
  const key = projectId ?? "";
  // read what the Integrations screen already fetched, never fetching here; the query function is the same one, so a
  // query shared with that screen keeps one that works
  const claude = useQuery<IntegrationStatus>({ queryKey: integrationKeys.status(key, "claude"), queryFn: () => api.integrationStatus("claude", key), enabled: false }).data;
  const codex = useQuery<IntegrationStatus>({ queryKey: integrationKeys.status(key, "codex"), queryFn: () => api.integrationStatus("codex", key), enabled: false }).data;
  if (!claude || !codex) return null;
  const states = [claude.overall, codex.overall];
  if (states.includes("connected")) return { tone: "ok", label: "An agent is connected" };
  if (states.includes("partial")) return { tone: "signal", label: "An agent is partly connected" };
  return { tone: "faint", label: "No agent is connected" };
}

/** Whether Buddy's own service answers. */
function ServiceStatus() {
  const { data, isError, isPending } = useHealth();
  const state = isPending ? "checking" : isError || data?.database !== "ok" ? "down" : "up";
  const label = { checking: "Checking service", up: "Buddy service running", down: "Service not reachable" }[state];
  return (
    <span role="status" title={label} className="grid size-8 place-items-center">
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          state === "up" && "bg-ok shadow-[0_0_0_3px_var(--color-ok-soft)]",
          state === "down" && "bg-danger shadow-[0_0_0_3px_var(--color-danger-soft)]",
          state === "checking" && "bg-faint",
        )}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function Tab({ item }: { item: NavItem }) {
  return (
    <NavLink
      to={item.to}
      className={({ isActive }) =>
        cn(
          "whitespace-nowrap rounded-control px-3 py-1.5 text-ui font-[550] transition-colors duration-[140ms]",
          isActive ? "bg-raised text-fg shadow-[inset_0_-2px_0_var(--color-accent)]" : "text-muted hover:bg-hover hover:text-fg",
        )
      }
    >
      {item.label}
    </NavLink>
  );
}

function UtilityLink({ item, dot }: { item: NavItem; dot?: { tone: string; label: string } | null }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      title={dot ? `${item.label}: ${dot.label}` : item.label}
      className={({ isActive }) =>
        cn(
          "flex h-8 items-center gap-2 rounded-control px-2.5 text-ui font-[550] transition-colors duration-[140ms]",
          isActive ? "bg-raised text-fg" : "text-muted hover:bg-surface hover:text-fg",
        )
      }
    >
      {dot ? <span aria-hidden className={cn("size-[7px] rounded-full", { ok: "bg-ok", signal: "bg-signal", faint: "bg-faint" }[dot.tone])} /> : null}
      <Icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
      <span className="sr-only roomy:not-sr-only">{item.label}</span>
      {dot ? <span className="sr-only">({dot.label})</span> : null}
    </NavLink>
  );
}

/** Below 920px the tabs don't fit: a menu button opens every destination as a sheet. */
function NavSheet() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  // following a link in the sheet closes it
  useEffect(() => setOpen(false), [location.pathname, location.search]);
  const items = [...PROJECT_ITEMS, ...APPLICATION_GROUP.items];
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger className="ml-auto grid size-9 place-items-center rounded-control text-muted transition-colors hover:bg-surface hover:text-fg tabs:hidden" aria-label="Open navigation">
        <Menu aria-hidden className="size-5" />
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-scrim/60 data-[state=open]:animate-[fade-in_140ms_ease-out]" />
        <DialogPrimitive.Content className="fixed inset-x-0 bottom-0 z-[60] max-h-[86vh] overflow-y-auto rounded-t-sheet bg-panel px-3.5 pb-6 pt-2.5 shadow-pop outline-none data-[state=open]:animate-[sheet-up_320ms_var(--ease-move)] sm:inset-x-auto sm:right-3 sm:top-3 sm:bottom-auto sm:w-[360px] sm:rounded-sheet">
          <span aria-hidden className="mx-auto mb-3 mt-1 block h-1 w-10 rounded-full bg-line-strong sm:hidden" />
          <div className="mb-2 flex items-center gap-2">
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">Every screen of Buddy, and the project switcher.</DialogPrimitive.Description>
            <div className="min-w-0 flex-1">
              <ProjectSwitcher variant="full" />
            </div>
            <DialogPrimitive.Close className="grid size-9 shrink-0 place-items-center rounded-control text-faint transition-colors hover:bg-raised hover:text-fg" aria-label="Close navigation">
              <X aria-hidden className="size-4" />
            </DialogPrimitive.Close>
          </div>
          <span aria-hidden className="my-2 block h-px bg-line" />
          <nav aria-label="Pages">
            <ul>
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      className={({ isActive }) =>
                        cn(
                          "flex items-center gap-3 rounded-[10px] px-2.5 py-3 text-[16px] font-semibold",
                          isActive ? "bg-selected shadow-[inset_2px_0_0_var(--color-accent)]" : "text-fg hover:bg-raised",
                        )
                      }
                    >
                      <Icon aria-hidden className="size-[18px] text-muted" strokeWidth={1.75} />
                      {item.label}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </nav>
          <span aria-hidden className="my-2 block h-px bg-line" />
          <div className="flex items-center gap-1 text-meta text-muted">
            <ServiceStatus />
            <span aria-hidden>Buddy's service</span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * The frame's top: Buddy, the project you're in, the six project screens as tabs in the middle, and the two
 * application screens at the right with the service's status. Below 920px the tabs fold into a sheet.
 */
export function TopBar() {
  const { project } = useCurrentProject();
  const connection = useKnownConnection(project?.id);
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-4 border-b border-line bg-bar px-4 tabs:grid tabs:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <div className="flex min-w-0 items-center gap-2.5">
        <LogoMark className="size-6 shrink-0" />
        <span className="hidden text-section font-extrabold tracking-[-0.02em] sm:inline">Buddy</span>
        <div className="min-w-0">
          <ProjectSwitcher variant="bar" />
        </div>
      </div>
      <nav aria-label="Project" className="hidden tabs:block">
        <ul className="flex gap-0.5 rounded-[10px] bg-surface p-[3px] shadow-panel">
          {PROJECT_ITEMS.map((item) => (
            <li key={item.to}>
              <Tab item={item} />
            </li>
          ))}
        </ul>
      </nav>
      <div className="hidden items-center justify-end gap-1 tabs:flex">
        <ServiceStatus />
        <nav aria-label="Application">
          <ul className="flex items-center gap-1">
            {APPLICATION_GROUP.items.map((item) => (
              <li key={item.to}>
                <UtilityLink item={item} dot={item.to === "/integrations" ? connection : undefined} />
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <NavSheet />
    </header>
  );
}
