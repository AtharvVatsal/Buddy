import { AlertTriangle, Archive, ArchiveRestore, Check, CheckCircle2, FileCode2, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Memory, MemoryStatus } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { stateWords, type Word } from "./handbook";
import { Highlighted } from "./Highlighted";
import { CATEGORY_META } from "./meta";
import { origin } from "./provenance";
import { Provenance } from "./ProvenanceMargin";
import { useDeleteMemory, useSimilarMemories, useUpdateMemory } from "./queries";

export interface EntryProps {
  projectId: string;
  memory: Memory;
  open: boolean;
  /** Plain lists (search results, the review queue) name each note's kind; chapters already do. */
  showKind: boolean;
  indexed: boolean;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onEdit: (m: Memory) => void;
  /** After an approval or a rejection: the page opens the next note waiting. */
  onDecided: (id: string) => void;
  /** After a deletion: the page closes the note. */
  onDeleted: () => void;
  onCheckFiles: (files: string[]) => void;
}

const TONE: Record<Word["tone"], string> = { accent: "text-accent", signal: "text-signal", quiet: "text-faint" };

function Words({ words }: { words: Word[] }) {
  return words.map((w) => (
    <span key={w.text} className={cn("text-meta font-medium", TONE[w.tone])}>
      {w.text}
    </span>
  ));
}

/**
 * One note of the handbook. Closed, it is a line in its chapter: title, state in words and the first line of text.
 * Open, it unfolds in place into the note set for reading, with its provenance in the margin. The heading button
 * stays the same element either way, so focus and the arrow keys survive opening and closing.
 */
export function NoteEntry(props: EntryProps) {
  const { memory: m, open, showKind } = props;
  const titleId = `note-${m.id}`;
  const words = stateWords(m);
  const kind = CATEGORY_META[m.category];
  return (
    <li>
      <div
        role={open ? "article" : undefined}
        aria-labelledby={open ? titleId : undefined}
        className={cn(open && "roomy:grid roomy:grid-cols-[minmax(0,44rem)_15rem] roomy:items-start roomy:gap-x-10")}
      >
        <div
          className={cn(
            "relative min-w-0",
            open
              ? "rounded-panel bg-panel px-5 py-5 shadow-panel sm:px-7 sm:py-6"
              : "max-w-[44rem] rounded-row px-4 py-3 transition-colors duration-[120ms] hover:bg-surface has-[button[data-row]:focus-visible]:bg-surface has-[button[data-row]:focus-visible]:outline has-[button[data-row]:focus-visible]:outline-2 has-[button[data-row]:focus-visible]:outline-accent sm:px-5",
          )}
        >
          {open || showKind ? (
            <p className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-meta font-semibold">
              <span className="inline-flex items-center gap-1.5 text-muted">
                <span aria-hidden className="size-2 rounded-full" style={{ background: kind.color }} />
                {kind.label}
              </span>
              {open ? <Words words={words} /> : null}
            </p>
          ) : null}
          <h3 id={titleId} className={cn("min-w-0 break-words", open ? "text-title font-bold" : "text-section font-semibold leading-snug")}>
            <button
              type="button"
              data-row={m.id}
              aria-expanded={open}
              aria-controls={open ? `${titleId}-body` : undefined}
              onClick={() => props.onToggle(m.id)}
              className={cn("text-left focus-visible:outline-none", !open && "after:absolute after:inset-0 after:content-['']")}
            >
              {m.title}
              {!open && words.length > 0 ? (
                <span className="ml-2.5 inline-flex flex-wrap gap-x-2.5 align-baseline">
                  <span className="sr-only">, </span>
                  <Words words={words} />
                </span>
              ) : null}
            </button>
          </h3>
          {open ? (
            <Reading {...props} bodyId={`${titleId}-body`} />
          ) : (
            <p className="mt-0.5 truncate text-ui text-muted">{m.snippet ? <Highlighted text={m.snippet} /> : m.content}</p>
          )}
        </div>
        {open ? (
          <div className="mb-8 mt-5 px-4 sm:px-7 roomy:mb-0 roomy:mt-2 roomy:px-0">
            <Provenance projectId={props.projectId} memory={m} indexed={props.indexed} onCheckFiles={props.onCheckFiles} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

function Reading({ projectId, memory: m, onEdit, onDecided, onDeleted, onOpen, bodyId }: EntryProps & { bodyId: string }) {
  const update = useUpdateMemory(projectId);
  // mutateAsync, not mutate's callbacks: approving moves the note to another section, which can unmount this entry
  // before the update settles, and TanStack Query drops mutate() callbacks of an unmounted component. A failure is
  // shown from update.isError.
  const patch = (changes: Parameters<typeof update.mutate>[0]["patch"], after?: () => void) =>
    void update.mutateAsync({ id: m.id, patch: changes }).then(
      () => after?.(),
      () => undefined,
    );
  const setStatus = (status: MemoryStatus) => patch({ status });

  return (
    <div id={bodyId}>
      {!m.verified && m.status === "archived" ? (
        <div role="status" className="mt-4 rounded-r-row border-l-2 border-line-strong bg-surface px-4 py-3 text-meta">
          <p className="font-semibold text-fg">Archived before it was reviewed</p>
          <p className="mt-0.5 leading-relaxed text-muted">{origin(m).title}. Restore it to put it back in the review queue; no agent sees it either way.</p>
        </div>
      ) : null}
      {!m.verified && m.status !== "archived" ? <ReviewBlock projectId={projectId} memory={m} busy={update.isPending} onApprove={() => patch({ verified: true }, () => onDecided(m.id))} onEdit={() => onEdit(m)} onRejected={() => onDecided(m.id)} onOpen={onOpen} /> : null}

      {m.missingFiles.length > 0 && m.status === "active" ? (
        <div role="status" className="mt-4 flex flex-wrap items-start gap-3 rounded-r-row border-l-2 border-signal bg-signal-soft px-4 py-3 text-meta">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-signal" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-signal">This note may be out of date</p>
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

      <p className="mt-4 max-w-[62ch] whitespace-pre-wrap break-words text-lead font-normal leading-[1.6] tracking-normal text-fg">{m.content}</p>

      {m.reason ? (
        <section aria-labelledby={`${bodyId}-why`} className="mt-5 max-w-[62ch] border-l-2 border-line-strong pl-4">
          <h4 id={`${bodyId}-why`} className="text-meta font-semibold text-faint">
            Why
          </h4>
          <p className="mt-1 whitespace-pre-wrap break-words text-body leading-relaxed text-fg/90">{m.reason}</p>
        </section>
      ) : null}

      {m.relatedFiles.length > 0 ? (
        <section aria-labelledby={`${bodyId}-files`} className="mt-5">
          <h4 id={`${bodyId}-files`} className="text-meta font-semibold text-faint">
            Related files
          </h4>
          <ul className="mt-1.5 space-y-1">
            {m.relatedFiles.map((f) => {
              const missing = m.missingFiles.includes(f);
              const moved = m.movedFiles.find((x) => x.from === f);
              return (
                <li key={f} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 font-mono text-meta">
                  <FileCode2 aria-hidden className={cn("size-3.5 shrink-0 self-center", missing ? "text-signal" : "text-faint")} />
                  <span className={missing ? "break-all text-signal line-through decoration-signal/50" : "break-all text-fg/90"}>{f}</span>
                  {moved ? <span className="font-sans text-meta text-signal">renamed to {moved.to}</span> : missing ? <span className="font-sans text-meta text-signal">not in the index</span> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {m.verified ? (
          <>
            <Button variant="primary" size="sm" onClick={() => onEdit(m)}>
              <Pencil className="size-3.5" /> Edit
            </Button>
            <Button size="sm" onClick={() => patch({ pinned: !m.pinned })} disabled={update.isPending}>
              {m.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
              {m.pinned ? "Unpin" : "Pin"}
            </Button>
            {m.status === "outdated" ? (
              <Button size="sm" onClick={() => setStatus("active")} disabled={update.isPending}>
                <CheckCircle2 className="size-3.5" /> Still accurate
              </Button>
            ) : m.status === "active" ? (
              <Button size="sm" onClick={() => setStatus("outdated")} disabled={update.isPending}>
                Mark outdated
              </Button>
            ) : null}
          </>
        ) : null}
        {m.status === "archived" ? (
          <Button size="sm" onClick={() => setStatus("active")} disabled={update.isPending}>
            <ArchiveRestore className="size-3.5" /> Restore
          </Button>
        ) : (
          <Button size="sm" onClick={() => setStatus("archived")} disabled={update.isPending}>
            <Archive className="size-3.5" /> Archive
          </Button>
        )}
        {m.verified || m.status === "archived" ? (
          <ConfirmDelete
            projectId={projectId}
            memory={m}
            label="Delete"
            title="Delete this note?"
            description={`"${m.title}" will be removed for good, including from search. This can't be undone. Archive it instead if you only want it out of the way.`}
            keep="Keep note"
            confirm="Delete note"
            onDone={onDeleted}
          />
        ) : null}
      </div>

      {update.isError ? (
        <p role="alert" className="mt-3 text-meta text-danger">
          {update.error instanceof ApiClientError ? update.error.message : "Couldn't update the note."}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A suggestion's review, where the decision is made: who suggested it, whether the project already has a note with
 * a similar title (the server's duplicate check), and the three decisions. Approving makes it visible to agents.
 */
function ReviewBlock({
  projectId,
  memory: m,
  busy,
  onApprove,
  onEdit,
  onRejected,
  onOpen,
}: {
  projectId: string;
  memory: Memory;
  busy: boolean;
  onApprove: () => void;
  onEdit: () => void;
  onRejected: () => void;
  onOpen: (id: string) => void;
}) {
  const similar = useSimilarMemories(projectId, m.title, m.id);
  const matches = similar.data?.matches ?? [];
  const exact = matches.some((x) => x.exact);
  return (
    <div role="group" aria-label="Review" className="mt-4 rounded-r-row border-l-2 border-signal bg-signal-soft px-4 py-3.5">
      <p className="text-ui font-semibold text-signal">Waiting for your review</p>
      <p className="mt-0.5 text-meta leading-relaxed text-muted">{origin(m).title}. No agent sees it until you approve it, so check that it is true for this project.</p>
      <div className="mt-2.5 text-meta">
        {similar.isPending ? (
          <p className="text-faint">Checking for similar notes…</p>
        ) : similar.isError ? (
          <p className="text-faint">Couldn't check for similar notes.</p>
        ) : matches.length === 0 ? (
          <p className="text-muted">No note in this project has a similar title.</p>
        ) : (
          <>
            <p className="font-medium text-fg">{exact ? "You already have a note with this title" : "Notes with similar titles"}</p>
            <ul className="mt-1 space-y-0.5">
              {matches.map(({ memory }) => (
                <li key={memory.id}>
                  <button type="button" onClick={() => onOpen(memory.id)} aria-label={`Open “${memory.title}”`} className="text-left font-medium text-accent underline-offset-2 hover:underline">
                    {memory.title}
                  </button>
                  {memory.status !== "active" ? <span className="text-faint"> ({memory.status})</span> : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="signal" size="sm" onClick={onApprove} disabled={busy}>
          <Check className="size-3.5" /> Approve
        </Button>
        <Button size="sm" onClick={onEdit}>
          <Pencil className="size-3.5" /> Edit first
        </Button>
        <ConfirmDelete
          projectId={projectId}
          memory={m}
          label="Reject"
          title="Reject this suggestion?"
          description={`"${m.title}" will be deleted for good. This can't be undone. Archive it instead to keep it out of the way without deleting it.`}
          keep="Keep it"
          confirm="Reject and delete"
          onDone={onRejected}
        />
      </div>
    </div>
  );
}

function ConfirmDelete({
  projectId,
  memory,
  label,
  title,
  description,
  keep,
  confirm,
  onDone,
}: {
  projectId: string;
  memory: Memory;
  label: string;
  title: string;
  description: string;
  keep: string;
  confirm: string;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteMemory(projectId);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="ghost" size="sm" className="text-danger hover:text-danger sm:ml-auto" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" /> {label}
      </Button>
      <DialogContent title={title} description={description}>
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">{keep}</Button>
          </DialogClose>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              // a promise, not mutate's callbacks: the refreshed list can unmount this entry before they would run
              void remove.mutateAsync(memory.id).then(
                () => {
                  setOpen(false);
                  onDone();
                },
                () => undefined,
              )
            }
          >
            {remove.isPending ? "Deleting…" : confirm}
          </Button>
        </div>
        {remove.isError ? (
          <p role="alert" className="mt-3 text-meta text-danger">
            Couldn't delete the note. Try again.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
