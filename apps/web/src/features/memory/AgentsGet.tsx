import { useRef, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { BriefingPreview } from "@/features/projects/BriefingPreview";
import { cn } from "@/lib/cn";
import { TaskPreview } from "./ContextPreview";

export type Channel = "start" | "task";
export interface AgentsGetTarget {
  channel: Channel;
  /** A note's files, to start the task preview from them. */
  files?: string[];
}

const TABS: { id: Channel; label: string }[] = [
  { id: "start", label: "At session start" },
  { id: "task", label: "For a task" },
];

/**
 * The two real ways notes reach an agent, side by side: the briefing the hook prints when a session starts, and what
 * Buddy's tools return for a task. Both come from the server's own composition; nothing here is a sample.
 */
export function AgentsGetDialog({ projectId, target, onTarget }: { projectId: string; target: AgentsGetTarget | null; onTarget: (t: AgentsGetTarget | null) => void }) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const channel = target?.channel ?? "start";
  const keys = (e: KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = TABS[(TABS.findIndex((t) => t.id === channel) + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]!;
    onTarget({ channel: next.id });
    tabs.current[TABS.indexOf(next)]?.focus();
  };
  return (
    <Dialog open={target !== null} onOpenChange={(open) => (open ? null : onTarget(null))}>
      <DialogContent
        wide
        title="What agents get"
        description="Notes reach an agent two ways: the briefing Buddy's hook hands it when a session starts, and what Buddy's tools return for a task. Only notes you have reviewed are used, and archived ones never are."
      >
        <div role="tablist" aria-label="How notes reach an agent" onKeyDown={keys} className="mb-4 inline-flex rounded-control bg-surface p-0.5">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`agents-get-${t.id}`}
              aria-selected={channel === t.id}
              aria-controls={`agents-get-panel-${t.id}`}
              tabIndex={channel === t.id ? 0 : -1}
              onClick={() => onTarget({ channel: t.id })}
              className={cn(
                "h-8 rounded-[5px] px-3 text-meta font-semibold transition-colors duration-[120ms]",
                channel === t.id ? "bg-raised text-fg shadow-panel" : "text-muted hover:text-fg",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`agents-get-panel-${channel}`} aria-labelledby={`agents-get-${channel}`}>
          {target === null ? null : channel === "start" ? (
            <BriefingPreview projectId={projectId} />
          ) : (
            <TaskPreview key={(target.files ?? []).join("\n")} projectId={projectId} initialFiles={target.files} />
          )}
        </div>
        <div className="mt-5 flex justify-end">
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
