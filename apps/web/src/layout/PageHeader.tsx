import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** The page's content width, so the actions line up with what they act on. */
  className?: string;
}

export function PageHeader({ title, description, actions, className = "max-w-[1200px]" }: PageHeaderProps) {
  return (
    <header className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 pb-6 pt-6 sm:px-6 sm:pt-8 lg:px-10 2xl:px-12", className)}>
      <div className="min-w-0">
        <h1 className="truncate text-title font-[750]">{title}</h1>
        {description ? <div className="mt-1.5 max-w-[72ch] text-body text-muted">{description}</div> : null}
      </div>
      {actions ? <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
