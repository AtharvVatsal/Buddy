import { AlertTriangle, Archive, ArchiveRestore, CheckCircle2, Clock, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useState } from "react";
import { DOC_SUGGESTION_SOURCE, type Memory, type MemoryStatus } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { ApiClientError } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { CategoryBadge } from "./CategoryBadge";
import { STATUS_LABEL } from "./meta";
import { useDeleteMemory, useUpdateMemory } from "./queries";

interface Props {
  projectId: string;
  memory: Memory;
  onEdit: (memory: Memory) => void;
  onDeleted: () => void;
}

function sourceLabel(m: Memory): string {
  if (m.sourceAgent === null) return "Added by you";
  if (m.sourceAgent === DOC_SUGGESTION_SOURCE) return "Suggested from your docs";
  const name = m.sourceAgent === "claude-code" ? "Claude Code" : m.sourceAgent === "codex" ? "Codex" : m.sourceAgent;
  return `Recorded by ${name}`;
}

/** What Buddy handed to agents — not whether they acted on it, which Buddy can't see. */
function GivenLine({ m }: { m: Memory }) {
  const { count, lastAt } = m.givenToAgents;
  if (count > 0 && lastAt) {
    return (
      <p className="text-[13px] text-muted">
        Given to agents {count === 1 ? "once" : `${count} times`}, most recently {timeAgo(lastAt)}.
      </p>
    );
  }
  if (m.status === "archived") return null;
  return (
    <p className="text-[13px] text-muted">
      Not given to an agent yet.{" "}
      {m.pinned || m.category === "restriction"
        ? "Restrictions and pinned notes go into the session briefing while briefings are on, so the next agent session should receive it."
        : "Pinned notes go into the session briefing; otherwise an agent gets a note when it asks Buddy and its task or files match."}
    </p>
  );
}

export function MemoryDetail({ projectId, memory: m, onEdit, onDeleted }: Props) {
  const update = useUpdateMemory(projectId);
  const patch = (changes: Parameters<typeof update.mutate>[0]["patch"]) => update.mutate({ id: m.id, patch: changes });
  const setStatus = (status: MemoryStatus) => patch({ status });

  return (
    <article aria-labelledby="memory-title" className="space-y-6">
      <header>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <CategoryBadge category={m.category} />
          {m.status !== "active" ? (
            <span className={m.status === "outdated" ? "text-[12px] font-medium text-signal" : "text-[12px] font-medium text-faint"}>{STATUS_LABEL[m.status]}</span>
          ) : null}
          {m.pinned ? (
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-fg">
              <Pin className="size-3" aria-hidden /> Pinned
            </span>
          ) : null}
        </div>
        <h2 id="memory-title" className="mt-2 break-words text-xl font-semibold leading-snug tracking-tight">
          {m.title}
        </h2>
      </header>

      {!m.verified ? (
        <div role="status" className="flex items-start gap-3 rounded-control border border-signal/30 bg-signal-soft px-3.5 py-3 text-[13px]">
          <Clock className="mt-0.5 size-4 shrink-0 text-signal" />
          <div className="flex-1">
            <p className="font-medium text-signal">Needs your review</p>
            <p className="mt-0.5 text-muted">An agent suggested this. Check it before you rely on it.</p>
          </div>
          <Button size="sm" onClick={() => patch({ verified: true })} disabled={update.isPending}>
            <CheckCircle2 className="size-3.5" /> Mark as verified
          </Button>
        </div>
      ) : null}

      {m.missingFiles.length > 0 && m.status === "active" ? (
        <div role="status" className="flex items-start gap-3 rounded-control border border-signal/30 bg-signal-soft px-3.5 py-3 text-[13px]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-signal" />
          <div className="flex-1">
            <p className="font-medium text-signal">This memory may be out of date</p>
            <p className="mt-0.5 text-muted">
              {m.movedFiles.length === m.missingFiles.length
                ? m.movedFiles.length === 1
                  ? "A file it refers to was renamed."
                  : `${m.movedFiles.length} files it refers to were renamed.`
                : `${m.missingFiles.length === 1 ? "A file it refers to is" : `${m.missingFiles.length} files it refers to are`} not in the latest index.`}
            </p>
          </div>
          <Button size="sm" onClick={() => setStatus("outdated")} disabled={update.isPending}>
            Mark as outdated
          </Button>
        </div>
      ) : null}

      <p className="max-w-[64ch] whitespace-pre-wrap break-words text-[15px] leading-relaxed">{m.content}</p>

      {m.reason ? (
        <section aria-labelledby="memory-why">
          <h3 id="memory-why" className="text-[13px] font-medium text-muted">
            Why
          </h3>
          <p className="mt-1 max-w-prose whitespace-pre-wrap break-words text-sm leading-relaxed text-fg/90">{m.reason}</p>
        </section>
      ) : null}

      {m.relatedFiles.length > 0 ? (
        <section aria-labelledby="memory-files">
          <h3 id="memory-files" className="text-[13px] font-medium text-muted">
            Related files
          </h3>
          <ul className="mt-1.5 space-y-1">
            {m.relatedFiles.map((f) => {
              const missing = m.missingFiles.includes(f);
              const moved = m.movedFiles.find((x) => x.from === f);
              return (
                <li key={f} className="flex items-center gap-2 font-mono text-[13px]">
                  <span className={missing ? "text-signal line-through decoration-signal/50" : "text-fg/90"}>{f}</span>
                  {moved ? <span className="font-sans text-xs text-signal">renamed to {moved.to}</span> : missing ? <span className="font-sans text-xs text-signal">not in the index</span> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <p className="text-[13px] text-faint">
        {sourceLabel(m)} <span aria-hidden>·</span> created {timeAgo(m.createdAt)}
        {m.updatedAt !== m.createdAt ? <> <span aria-hidden>·</span> updated {timeAgo(m.updatedAt)}</> : null}
      </p>
      {m.verified ? <GivenLine m={m} /> : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-5">
        <Button variant="primary" size="sm" onClick={() => onEdit(m)}>
          <Pencil className="size-3.5" /> Edit
        </Button>
        <Button size="sm" onClick={() => patch({ pinned: !m.pinned })} disabled={update.isPending}>
          {m.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          {m.pinned ? "Unpin" : "Pin"}
        </Button>
        {m.status === "archived" ? (
          <Button size="sm" onClick={() => setStatus("active")} disabled={update.isPending}>
            <ArchiveRestore className="size-3.5" /> Restore
          </Button>
        ) : (
          <Button size="sm" onClick={() => setStatus("archived")} disabled={update.isPending}>
            <Archive className="size-3.5" /> Archive
          </Button>
        )}
        {m.status === "outdated" ? (
          <Button size="sm" onClick={() => setStatus("active")} disabled={update.isPending}>
            <CheckCircle2 className="size-3.5" /> Still accurate
          </Button>
        ) : m.status === "active" ? (
          <Button size="sm" onClick={() => setStatus("outdated")} disabled={update.isPending}>
            Mark outdated
          </Button>
        ) : null}
        <DeleteButton projectId={projectId} memory={m} onDeleted={onDeleted} />
      </div>

      {update.isError ? (
        <p role="alert" className="text-[13px] text-danger">
          {update.error instanceof ApiClientError ? update.error.message : "Couldn't update the memory."}
        </p>
      ) : null}
    </article>
  );
}

function DeleteButton({ projectId, memory, onDeleted }: { projectId: string; memory: Memory; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteMemory(projectId);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="ghost" size="sm" className="ml-auto text-danger hover:text-danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" /> Delete
      </Button>
      <DialogContent
        title="Delete this memory?"
        description={`"${memory.title}" will be removed for good, including from search. This can't be undone. Archive it instead if you only want it out of the way.`}
      >
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Keep memory</Button>
          </DialogClose>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(memory.id, {
                onSuccess: () => {
                  setOpen(false);
                  onDeleted();
                },
              })
            }
          >
            {remove.isPending ? "Deleting…" : "Delete memory"}
          </Button>
        </div>
        {remove.isError ? (
          <p role="alert" className="mt-3 text-[13px] text-danger">
            Couldn't delete the memory. Try again.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
