import { Loader2, Route, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { TRACE_LIMITS, type ArchitectureTrace, type TraceState } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { useDeleteTrace, useTraceFlow } from "./queries";

const errorText = (err: unknown) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : "The Buddy service didn't answer. Try again.");

interface Props {
  projectId: string;
  viewId: string;
  /** The diagram's flows, or undefined while they load. */
  state: TraceState | undefined;
  loadError: unknown;
  chosen: string | null;
  onChoose: (traceId: string | null) => void;
}

/** Under the diagram: ask how something happens across its components, and the flows already traced on it. */
export function Traces({ projectId, viewId, state, loadError, chosen, onChoose }: Props) {
  const trace = useTraceFlow(projectId, viewId);
  const [question, setQuestion] = useState("");
  const blocked = state?.blocked ?? null;
  const running = state?.generating ?? null;
  const ask = () => {
    const q = question.trim();
    if (!q) return;
    trace.mutate(q, { onSuccess: () => setQuestion("") });
  };
  return (
    <section aria-labelledby="trace-a-flow" className="space-y-3 rounded-panel border border-line bg-surface p-4">
      <div>
        <h3 id="trace-a-flow" className="flex items-center gap-2 text-sm font-semibold">
          <Route aria-hidden className="size-4 text-accent-strong" />
          Trace a flow
        </h3>
        <p className="mt-0.5 text-[13px] text-muted">The model names the steps between this diagram's components; Buddy checks each one against the imports.</p>
      </div>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <input
          aria-label="Question about a flow"
          value={question}
          maxLength={TRACE_LIMITS.question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="How does an order get saved?"
          className="h-8 min-w-0 flex-1 rounded-control border border-line-strong bg-raised px-2.5 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
        />
        <Button type="submit" size="sm" disabled={blocked !== null || running !== null || trace.isPending || question.trim() === ""}>
          {trace.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
          Trace
        </Button>
      </form>
      {blocked ? <p className="text-[13px] text-muted">{blocked}</p> : null}
      {trace.isError ? (
        <p role="alert" className="text-[13px] text-danger">
          {errorText(trace.error)}
        </p>
      ) : null}
      {running ? (
        <p role="status" className="flex items-start gap-2 text-[13px] text-muted">
          <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-accent-strong" />
          <span>
            Tracing "{running.question}", started {timeAgo(running.startedAt)}. A model on this computer can take a few minutes.
          </span>
        </p>
      ) : null}
      {state?.failure && !running ? (
        <p role="alert" className="flex items-start gap-2 text-[13px] text-danger">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>The last attempt to trace a flow failed: {state.failure.message}</span>
        </p>
      ) : null}
      {loadError ? (
        <p role="alert" className="text-[13px] text-danger">
          Couldn't load the traced flows: {errorText(loadError)}
        </p>
      ) : null}
      {state && state.traces.length > 0 ? (
        <ul aria-label="Traced flows" className="divide-y divide-line">
          {state.traces.map((t) => (
            <TraceRow key={t.id} projectId={projectId} viewId={viewId} trace={t} chosen={chosen === t.id} onChoose={onChoose} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function TraceRow({ projectId, viewId, trace: t, chosen, onChoose }: { projectId: string; viewId: string; trace: ArchitectureTrace; chosen: boolean; onChoose: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteTrace(projectId, viewId);
  return (
    <li className="flex items-center gap-2 py-1.5">
      <button
        type="button"
        aria-pressed={chosen}
        onClick={() => onChoose(chosen ? null : t.id)}
        className={cn("min-w-0 flex-1 truncate rounded-control px-2 py-1 text-left text-[13px] hover:bg-raised", chosen ? "bg-accent-soft text-fg" : "text-muted")}
      >
        {t.question}
      </button>
      <span className="shrink-0 text-[12px] text-faint">{timeAgo(t.createdAt)}</span>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) remove.reset();
        }}
      >
        <button
          type="button"
          aria-label={`Delete the flow "${t.question}"`}
          onClick={() => setOpen(true)}
          className="grid size-7 shrink-0 place-items-center rounded-control text-faint hover:bg-raised hover:text-danger"
        >
          <Trash2 className="size-3.5" />
        </button>
        <DialogContent title="Delete this traced flow?" description="The question and its steps are deleted for good. This can't be undone.">
          {remove.isError ? (
            <p role="alert" className="mb-3 text-[13px] text-danger">
              {errorText(remove.error)}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button
              variant="danger"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(t.id, {
                  onSuccess: () => {
                    setOpen(false);
                    if (chosen) onChoose(null);
                  },
                })
              }
            >
              {remove.isPending ? "Deleting…" : "Delete flow"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </li>
  );
}
