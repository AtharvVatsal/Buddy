import { NavLink } from "react-router-dom";
import { cn } from "@/lib/cn";
import { useHealth } from "@/features/projects/queries";
import { LogoMark } from "./Logo";
import { PROJECT_NAV, SYSTEM_NAV, type NavItem } from "./nav";
import { ProjectSwitcher } from "./ProjectSwitcher";

function Item({ to, label, icon: Icon }: NavItem) {
  return (
    <NavLink
      to={to}
      title={label}
      className={({ isActive }) =>
        cn(
          "relative flex h-9 items-center gap-3 rounded-control px-2.5 text-[13.5px] font-medium transition-colors",
          isActive ? "bg-raised text-fg" : "text-muted hover:bg-surface hover:text-fg",
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive ? <span className="absolute -left-2 top-2 h-5 w-0.5 rounded-full bg-accent" /> : null}
          <Icon className={cn("size-[18px] shrink-0", isActive && "text-accent-strong")} strokeWidth={1.7} />
          <span className="sr-only lg:not-sr-only">{label}</span>
        </>
      )}
    </NavLink>
  );
}

function ServiceStatus() {
  const { data, isError, isPending } = useHealth();
  const state = isPending ? "checking" : isError || data?.database !== "ok" ? "down" : "up";
  const label = { checking: "Checking service", up: "Buddy service running", down: "Service not reachable" }[state];
  return (
    <div className="flex items-center gap-2.5 px-2.5 text-xs text-faint" title={label} role="status">
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          state === "up" && "bg-teal shadow-[0_0_0_3px_var(--color-teal-soft)]",
          state === "down" && "bg-danger shadow-[0_0_0_3px_var(--color-danger-soft)]",
          state === "checking" && "bg-faint",
        )}
      />
      {/* One element: visually hidden on the icon rail, still announced. */}
      <span className="sr-only lg:not-sr-only">{label}</span>
    </div>
  );
}

export function Sidebar() {
  return (
    <aside className="sticky top-0 flex h-screen flex-col gap-5 border-r border-line bg-canvas px-2.5 py-4 lg:px-3">
      <div className="flex items-center gap-2.5 px-1">
        <LogoMark />
        <span className="hidden text-[15px] font-semibold tracking-tight lg:inline">Buddy</span>
      </div>

      <ProjectSwitcher />

      <nav aria-label="Project" className="flex flex-col gap-0.5">
        {PROJECT_NAV.map((item) => (
          <Item key={item.to} {...item} />
        ))}
      </nav>

      <nav aria-label="Application" className="mt-auto flex flex-col gap-0.5 border-t border-line pt-3">
        {SYSTEM_NAV.map((item) => (
          <Item key={item.to} {...item} />
        ))}
        <div className="mt-2">
          <ServiceStatus />
        </div>
      </nav>
    </aside>
  );
}
