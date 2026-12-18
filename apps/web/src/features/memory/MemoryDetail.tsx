import { AlertTriangle, Archive, ArchiveRestore, CheckCircle2, Clock, FileCode2, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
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
      <p className="text-meta text-muted">
        Given to agents {count === 1 ? "once" : `${count} times`}, most recently {timeAgo(lastAt)}.
      </p>
    );
  }
  if (m.status === "archived") return null;
  return (
    <p className="text-meta text-muted">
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
      <header className="border-b border-line pb-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <CategoryBadge category={m.category} />
          {m.status !== "active" ? (
            <span className={m.status === "outdated" ? "text-micro font-medium text-signal" : "text-micro font-medium text-faint"}>{STATUS_LABEL[m.status]}</span>
          ) : null}
          {m.pinned ? (
            <span className="inline-flex items-center gap-1 text-micro font-medium text-accent">
              <Pin className="size-3" aria-hidden /> Pinned
            </span>
          ) : null}
        </div>
        <h2 id="memory-title" className="mt-2.5 max-w-[40ch] break-words text-title font-semibold">
          {m.title}
        </h2>
      </header>

      {!m.verified ? (
        <div role="status" className="flex flex-wrap items-start gap-3 rounded-r-panel border-l-2 border-signal bg-signal-soft px-4 py-3 text-meta">
          <Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-signal" />
          <div className="flex-1">
            <p className="font-medium text-signal">Needs your review</p>
            <p className="mt-0.5 text-muted">An agent suggested this. Check it before you rely on it.</p>
          </div>
          <Button variant="signal" size="sm" onClick={() => patch({ verified: true })} disabled={update.isPending}>
            <CheckCircle2 className="size-3.5" /> Mark as verified
          </Button>
        </div>
      ) : null}

      {m.missingFiles.length > 0 && m.status === "active" ? (
        <div role="status" className="flex flex-wrap items-start gap-3 rounded-r-panel border-l-2 border-signal bg-signal-soft px-4 py-3 text-meta">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-signal" />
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

      <div className="grid items-start gap-x-12 gap-y-8 2xl:grid-cols-[minmax(0,68ch)_minmax(15rem,1fr)]">
        <div className="min-w-0 space-y-6">
          <p className="max-w-[68ch] whitespace-pre-wrap break-words text-body leading-[1.7] text-fg">{m.content}</p>

          {m.reason ? (
            <section aria-labelledby="memory-why" className="max-w-[68ch] border-l-2 border-accent/50 pl-4">
              <h3 id="memory-why" className="text-meta font-semibold text-muted">
                Why
              </h3>
              <p className="mt-1 whitespace-pre-wrap break-words text-ui leading-relaxed text-fg/90">{m.reason}</p>
            </section>
          ) : null}
        </div>
        <div className="min-w-0 space-y-6 2xl:sticky 2xl:top-6">
          {m.relatedFiles.length > 0 ? (
            <section aria-labelledby="memory-files">
              <h3 id="memory-files" className="text-meta font-semibold text-muted">
                Related files
              </h3>
              <ul className="mt-2 divide-y divide-line border-y border-line">
                {m.relatedFiles.map((f) => {
                  const missing = m.missingFiles.includes(f);
                  const moved = m.movedFiles.find((x) => x.from === f);
                  return (
                    <li key={f} className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 py-2 font-mono text-micro">
                      <FileCode2 aria-hidden className={missing ? "size-3.5 shrink-0 text-signal" : "size-3.5 shrink-0 text-faint"} />
                      <span className={missing ? "break-all text-signal line-through decoration-signal/50" : "break-all text-fg/90"}>{f}</span>
                      {moved ? <span className="font-sans text-micro text-signal">renamed to {moved.to}</span> : missing ? <span className="font-sans text-micro text-signal">not in the index</span> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="memory-source" className="space-y-1">
            <h3 id="memory-source" className="text-meta font-semibold text-muted">
              Where it came from
            </h3>
            <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-meta text-faint">
              <span className="text-muted">{sourceLabel(m)}</span>
              <span>Created {timeAgo(m.createdAt)}</span>
              {m.updatedAt !== m.createdAt ? <span>Updated {timeAgo(m.updatedAt)}</span> : null}
            </p>
            {m.verified ? <GivenLine m={m} /> : null}
          </section>
        </div>
      </div>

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
        <p role="alert" className="text-meta text-danger">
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
          <p role="alert" className="mt-3 text-meta text-danger">
            Couldn't delete the memory. Try again.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
