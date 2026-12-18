import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

interface LeadProps {
  /** The heading's id; the section is named by it. */
  id: string;
  /** The small coloured line above the title, in the screen's existing wording ("Needs your attention"). */
  label: string;
  title: ReactNode;
  tone?: "signal" | "danger";
  /** The muted explanation and any rows. */
  children?: ReactNode;
  actions?: ReactNode;
}

/** The lead's type: the largest line in the app, used once per screen. */
export const LEAD_TITLE = "max-w-[16em] text-[clamp(36px,4.6vw,60px)] font-extrabold leading-none tracking-[-0.03em] text-fg [overflow-wrap:anywhere]";

/**
 * The one thing on a screen that needs the developer, set large. Only for a signal the screen already computes;
 * a screen with nothing waiting shows no lead at all.
 */
export function Lead({ id, label, title, tone = "signal", children, actions }: LeadProps) {
  return (
    <section aria-labelledby={id} className="pb-10 pt-2">
      <p className={cn("text-[14px] font-bold", tone === "danger" ? "text-danger" : "text-signal")}>{label}</p>
      <h2 id={id} className={cn("mt-2.5", LEAD_TITLE)}>
        {title}
      </h2>
      {children ? <div className="mt-4 max-w-[64ch] text-[15px] text-muted">{children}</div> : null}
      {actions ? <div className="mt-6 flex flex-wrap items-center gap-2">{actions}</div> : null}
    </section>
  );
}
