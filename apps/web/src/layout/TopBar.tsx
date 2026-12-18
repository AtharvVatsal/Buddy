import { NavLink } from "react-router-dom";
import { cn } from "@/lib/cn";
import { useHealth } from "@/features/projects/queries";
import { LogoMark } from "./Logo";
import { PROJECT_NAV, SYSTEM_NAV, type NavItem } from "./nav";
import { ProjectSwitcher } from "./ProjectSwitcher";

/** `compact`: icon only from 1000 to 1239px wide, where the single row is tightest; the name stays as the tooltip and for screen readers. */
function Item({ to, label, icon: Icon, compact = false }: NavItem & { compact?: boolean }) {
  return (
    <NavLink
      to={to}
      title={label}
      className={({ isActive }) =>
        cn(
          "relative flex h-[52px] shrink-0 items-center gap-1.5 px-2 text-[14px] transition-colors max-[999px]:h-11",
          isActive ? "font-semibold text-fg" : "text-muted hover:text-fg",
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon aria-hidden className="size-4 shrink-0" strokeWidth={1.7} />
          <span className={cn(compact && "min-[1000px]:max-[1239px]:sr-only")}>{label}</span>
          {isActive ? <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 bg-signal" /> : null}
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
    <div className="flex shrink-0 items-center gap-2 text-[13px] text-faint" title={label} role="status">
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          state === "up" && "bg-ok shadow-[0_0_0_3px_var(--color-ok-soft)]",
          state === "down" && "bg-danger shadow-[0_0_0_3px_var(--color-danger-soft)]",
          state === "checking" && "bg-faint",
        )}
      />
      {/* One element: visually hidden where the bar is narrow, still announced. */}
      <span className="sr-only min-[1400px]:not-sr-only min-[1400px]:whitespace-nowrap">{label}</span>
    </div>
  );
}

/**
 * The app's one bar. From 1000px wide everything sits in a single 52px row; below that the two navs move to a
 * second row that scrolls sideways, so no screen is ever hidden behind a menu.
 */
export function TopBar() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bar">
      <div className="flex flex-wrap items-center gap-x-4 px-4 min-[1000px]:h-[52px] min-[1000px]:flex-nowrap min-[1000px]:px-6">
        <div className="flex h-[52px] shrink-0 items-center gap-2">
          <LogoMark className="size-6" />
          <span className="text-[16px] font-extrabold tracking-tight">Buddy</span>
        </div>

        <ProjectSwitcher />

        <div className="order-last -mx-4 flex w-[calc(100%+2rem)] scroll-px-4 items-center overflow-x-auto border-t border-line px-2 min-[1000px]:order-none min-[1000px]:mx-0 min-[1000px]:w-auto min-[1000px]:flex-1 min-[1000px]:overflow-visible min-[1000px]:border-0 min-[1000px]:px-0">
          <nav aria-label="Project" className="flex shrink-0 items-center">
            {PROJECT_NAV.map((item) => (
              <Item key={item.to} {...item} />
            ))}
          </nav>
          <span aria-hidden className="w-4 shrink-0 min-[1000px]:flex-1" />
          <nav aria-label="Application" className="flex shrink-0 items-center">
            {SYSTEM_NAV.map((item) => (
              <Item key={item.to} {...item} compact />
            ))}
          </nav>
        </div>

        <div className="ml-auto flex h-[52px] items-center min-[1000px]:ml-0">
          <ServiceStatus />
        </div>
      </div>
    </header>
  );
}
