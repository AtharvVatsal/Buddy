import type { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <header className="flex max-w-[1200px] flex-wrap items-start justify-between gap-4 px-6 pb-4 pt-8 lg:px-10">
      <div className="min-w-0">
        <h1 className="truncate text-[26px] font-[750] leading-tight tracking-[-0.01em]">{title}</h1>
        {description ? <div className="mt-1 max-w-[72ch] text-[15px] text-muted">{description}</div> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
