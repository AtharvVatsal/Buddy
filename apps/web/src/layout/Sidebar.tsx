import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useId } from "react";
import { NavLink } from "react-router-dom";
import { cn } from "@/lib/cn";
import { useHealth } from "@/features/projects/queries";
import { LogoMark } from "./Logo";
import { APPLICATION_GROUP, PROJECT_GROUPS, type NavGroup, type NavItem } from "./nav";
import { ProjectSwitcher } from "./ProjectSwitcher";

/**
 * A label shown beside a collapsed control while the pointer or focus is on it. Visual only, drawn from `data-tip` by
 * CSS so it adds no second copy of the text: the control keeps its own name.
 */
const TIP =
  "pointer-events-none absolute after:content-[attr(data-tip)] left-full top-1/2 z-[70] ml-3 -translate-y-1/2 whitespace-nowrap rounded-control border border-line-strong bg-raised px-2.5 py-1 text-meta font-medium text-fg opacity-0 shadow-pop transition-opacity duration-[120ms]";

function Item({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const Icon = item.icon;
  return (
    <li className="relative">
      <NavLink
        to={item.to}
        className={({ isActive }) =>
          cn(
            "peer relative flex h-8 items-center gap-2.5 rounded-control text-ui transition-colors duration-[120ms]",
            collapsed ? "mx-auto w-9 justify-center" : "px-2.5",
            isActive ? "bg-raised font-medium text-fg" : "text-muted hover:bg-surface hover:text-fg",
          )
        }
      >
        {({ isActive }) => (
          <>
            {isActive ? <span aria-hidden className={cn("absolute top-1/2 h-3.5 w-[2px] -translate-y-1/2 rounded-full bg-accent", collapsed ? "-left-[12px]" : "-left-3")} /> : null}
            <Icon aria-hidden className={cn("size-4 shrink-0", isActive ? "text-fg" : "text-faint")} strokeWidth={1.75} />
            <span className={cn(collapsed && "sr-only")}>{item.label}</span>
          </>
        )}
      </NavLink>
      {collapsed ? (
        <span aria-hidden data-tip={item.label} className={cn(TIP, "peer-hover:opacity-100 peer-focus-visible:opacity-100")} />
      ) : null}
    </li>
  );
}

function Group({ group, collapsed, first }: { group: NavGroup; collapsed: boolean; first: boolean }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={first ? "" : "mt-6"}>
      <p id={id} className={cn("mb-1 px-2.5 text-micro font-medium text-faint", collapsed && "sr-only")}>
        {group.label}
      </p>
      {collapsed && !first ? <span aria-hidden className="mx-auto mb-2 -mt-2 block h-px w-6 bg-line" /> : null}
      <ul className="space-y-0.5">
        {group.items.map((item) => (
          <Item key={item.to} item={item} collapsed={collapsed} />
        ))}
      </ul>
    </div>
  );
}

function ServiceStatus({ collapsed }: { collapsed: boolean }) {
  const { data, isError, isPending } = useHealth();
  const state = isPending ? "checking" : isError || data?.database !== "ok" ? "down" : "up";
  const label = { checking: "Checking service", up: "Buddy service running", down: "Service not reachable" }[state];
  return (
    <div className={cn("relative flex min-w-0 items-center", collapsed && "justify-center")}>
      <div tabIndex={collapsed ? 0 : undefined} className="peer flex min-w-0 items-center gap-2.5 rounded-control px-2.5 py-1.5 text-meta text-muted" title={label} role="status">
        <span
          aria-hidden
          className={cn(
            "size-2 shrink-0 rounded-full",
            state === "up" && "bg-ok shadow-[0_0_0_3px_var(--color-ok-soft)]",
            state === "down" && "bg-danger shadow-[0_0_0_3px_var(--color-danger-soft)]",
            state === "checking" && "bg-faint",
          )}
        />
        <span className={cn("truncate", collapsed && "sr-only")}>{label}</span>
      </div>
      {collapsed ? (
        <span aria-hidden data-tip={label} className={cn(TIP, "peer-hover:opacity-100 peer-focus-visible:opacity-100")} />
      ) : null}
    </div>
  );
}

interface SidebarProps {
  collapsed: boolean;
  /** Absent in the drawer, which is always full width and closes instead. */
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Extra controls for the brand row (the drawer's close button). */
  brandAside?: React.ReactNode;
}

/**
 * The frame's left side: the project you're in, every screen, and whether Buddy's service is up. 232px wide, or
 * 64px collapsed. It stays a step quieter than the page (muted labels, faint icons) so it orients without competing; with each screen's name on hover and focus.
 */
export function Sidebar({ collapsed, onCollapsedChange, brandAside }: SidebarProps) {
  // Expanded, the control sits in the brand row so the service status keeps its whole line; collapsed, below it.
  const toggle = onCollapsedChange ? (
    <button
      type="button"
      onClick={() => onCollapsedChange(!collapsed)}
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-expanded={!collapsed}
      title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      className="grid size-8 shrink-0 place-items-center rounded-control text-faint transition-colors hover:bg-surface hover:text-fg"
    >
      {collapsed ? <PanelLeftOpen aria-hidden className="size-4" /> : <PanelLeftClose aria-hidden className="size-4" />}
    </button>
  ) : null;
  return (
    <div className={cn("flex h-full flex-col border-r border-line bg-bar transition-[width] duration-[200ms] ease-(--ease-out)", collapsed ? "w-[64px]" : "w-[232px]")}>
      <div className={cn("flex h-14 shrink-0 items-center gap-2.5", collapsed ? "justify-center" : "pl-5 pr-3")}>
        <LogoMark className="size-6 shrink-0" />
        {collapsed ? null : <span className="text-section font-bold tracking-[-0.02em]">Buddy</span>}
        {brandAside ? <div className="ml-auto">{brandAside}</div> : null}
        {!collapsed && toggle ? <div className="-mr-2 ml-auto">{toggle}</div> : null}
      </div>

      <div className="shrink-0 px-3 pb-3">
        <ProjectSwitcher collapsed={collapsed} />
      </div>

      {/* Collapsed, the list is short enough not to scroll, and must not clip the names shown beside it. */}
      <div className={cn("min-h-0 flex-1 px-3 pb-4 pt-3", collapsed ? "overflow-visible" : "overflow-y-auto")}>
        <nav aria-label="Project">
          {PROJECT_GROUPS.map((g, i) => (
            <Group key={g.label} group={g} collapsed={collapsed} first={i === 0} />
          ))}
        </nav>
        <nav aria-label="Application" className="mt-6">
          {collapsed ? <span aria-hidden className="mx-auto mb-3 block h-px w-6 bg-line" /> : null}
          <Group group={APPLICATION_GROUP} collapsed={collapsed} first />
        </nav>
      </div>

      <div className={cn("flex shrink-0 items-center gap-1 border-t border-line px-3 py-2.5", collapsed && "flex-col")}>
        <div className="min-w-0 flex-1">
          <ServiceStatus collapsed={collapsed} />
        </div>
        {collapsed ? toggle : null}
      </div>
    </div>
  );
}
