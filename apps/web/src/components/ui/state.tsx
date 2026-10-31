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

/** Shared layout for empty, error and "not available yet" states. */
export function State({ icon: Icon, title, children, action, tone = "neutral", className }: StateProps) {
  return (
    <div role={tone === "danger" ? "alert" : undefined} className={cn("flex max-w-md flex-col items-start gap-3", className)}>
      <span
        className={cn(
          "grid size-10 place-items-center rounded-panel border",
          tone === "danger" ? "border-danger/30 bg-danger-soft text-danger" : "border-line-strong bg-raised text-accent-strong",
        )}
      >
        <Icon className="size-5" strokeWidth={1.6} />
      </span>
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
        {children ? <div className="mt-1 text-sm leading-relaxed text-muted">{children}</div> : null}
      </div>
      {action}
    </div>
  );
}
