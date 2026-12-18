import { AlertTriangle, CircleAlert } from "lucide-react";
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

/**
 * The type of the one thing on a screen that needs the developer: clearly the first thing to read, sized to the
 * finding rather than to the screen.
 */
export const LEAD_TITLE = "max-w-[40ch] text-lead font-semibold text-fg [overflow-wrap:anywhere]";

const TONE = {
  signal: { box: "border-signal bg-signal-soft", text: "text-signal", icon: AlertTriangle },
  danger: { box: "border-danger bg-danger-soft", text: "text-danger", icon: CircleAlert },
} as const;

/**
 * The one thing on a screen that needs the developer: a tinted band ruled in its tone on the left, not another box. Only for a signal the screen already
 * computes; a screen with nothing waiting shows no lead at all.
 */
export function Lead({ id, label, title, tone = "signal", children, actions }: LeadProps) {
  const t = TONE[tone];
  const Icon = t.icon;
  return (
    <section aria-labelledby={id} className={cn("mb-8 rounded-r-panel border-l-2 py-4 pl-5 pr-5 sm:py-5 sm:pl-6", t.box)}>
      <p className={cn("flex items-center gap-2 text-meta font-semibold", t.text)}>
        <Icon aria-hidden className="size-4 shrink-0" strokeWidth={2} />
        {label}
      </p>
      <h2 id={id} className={cn("mt-2", LEAD_TITLE)}>
        {title}
      </h2>
      {children ? <div className="mt-2 max-w-[70ch] text-ui leading-relaxed text-muted">{children}</div> : null}
      {actions ? <div className="mt-4 flex flex-wrap items-center gap-2">{actions}</div> : null}
    </section>
  );
}
