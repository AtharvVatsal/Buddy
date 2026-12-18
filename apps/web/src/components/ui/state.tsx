import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

interface StateProps {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  tone?: "neutral" | "danger";
  className?: string;
}

/** Shared layout for empty, error and "not available yet" states: what happened, then what to do. */
export function State({ icon: Icon, title, children, action, tone = "neutral", className }: StateProps) {
  return (
    <div role={tone === "danger" ? "alert" : undefined} className={cn("flex max-w-md flex-col items-start gap-3", className)}>
      <span
        aria-hidden
        className={cn(
          "grid size-10 place-items-center rounded-panel border",
          tone === "danger" ? "border-danger/30 bg-danger-soft text-danger" : "border-line bg-surface text-muted",
        )}
      >
        <Icon className="size-[18px]" strokeWidth={1.7} />
      </span>
      <div>
        <h2 className="text-section font-semibold tracking-[-0.005em]">{title}</h2>
        {children ? <div className="mt-1 text-ui leading-relaxed text-muted">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}
