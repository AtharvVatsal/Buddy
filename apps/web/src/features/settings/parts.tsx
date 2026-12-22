import type { ReactNode } from "react";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/cn";
import { OutcomeUnknownError, saveErrorText } from "@/lib/outcome";

/** What a setting covers, said beside it: every project, or only the open one. */
export function Scope({ project }: { project?: string | undefined }) {
  return <span className="shrink-0 rounded-[5px] border border-line-strong px-1.5 text-micro text-muted [overflow-wrap:anywhere]">{project === undefined ? "All projects" : `Only ${project}`}</span>;
}

interface SectionProps {
  /** The heading's id, which is also the section's address. */
  id: string;
  title: string;
  /** The project it covers, or null for every project. Left out when the section mixes both. */
  project?: string | null;
  intro?: ReactNode;
  children: ReactNode;
}

/** One section of the Settings document. It scrolls clear of the top bar, and of the section strip below 920px. */
export function Section({ id, title, project, intro, children }: SectionProps) {
  return (
    <section aria-labelledby={id} className="scroll-mt-32 border-t border-line pt-9 [overflow-wrap:anywhere] first:border-t-0 first:pt-0 tabs:scroll-mt-20">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={id} tabIndex={-1} className="rounded-[4px] text-lead font-bold">
          {title}
        </h2>
        {project === undefined ? null : <Scope project={project ?? undefined} />}
      </div>
      {intro ? <p className="mt-1.5 max-w-[72ch] text-ui leading-relaxed text-muted">{intro}</p> : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}

export function SaveError({ children = "That didn't save. Try again.", className }: { children?: ReactNode; className?: string }) {
  return (
    <p role="alert" className={cn("text-meta text-danger", className)}>
      {children}
    </p>
  );
}

/** What went wrong with a control that shows what is saved. */
export const shownText = (err: Error) => `${saveErrorText(err)}${err instanceof OutcomeUnknownError ? " This shows the last value it confirmed." : ""}`;

/** A setting: what it is and does on the left, its control on the right, and what went wrong with it underneath. */
export function SettingRow({ title, help, scope, control, children }: { title: ReactNode; help: ReactNode; scope?: ReactNode; control?: ReactNode; children?: ReactNode }) {
  return (
    <div className="border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 sm:flex-nowrap">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-ui font-semibold">
            {title}
            {scope}
          </div>
          <div className="mt-1 max-w-[62ch] text-meta leading-relaxed text-muted">{help}</div>
        </div>
        {control}
      </div>
      {children}
    </div>
  );
}

interface SwitchRowProps {
  /** Ties the switch to its name and explanation. */
  id: string;
  title: string;
  help: ReactNode;
  scope?: ReactNode;
  on: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  /** Why the last change isn't saved. The switch shows the last value the server gave, never the one attempted. */
  error?: Error | null;
}

export function SwitchRow({ id, title, help, scope, on, disabled, onChange, error }: SwitchRowProps) {
  return (
    <SettingRow
      title={<span id={`${id}-label`}>{title}</span>}
      scope={scope}
      help={<span id={`${id}-help`}>{help}</span>}
      control={<Toggle on={on} labelledBy={`${id}-label`} describedBy={`${id}-help`} disabled={disabled} onChange={onChange} />}
    >
      {error ? <SaveError className="mt-2">{shownText(error)}</SaveError> : null}
    </SettingRow>
  );
}
