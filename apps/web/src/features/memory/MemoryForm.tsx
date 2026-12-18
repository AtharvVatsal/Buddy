import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { MEMORY_CONTENT_MAX, MEMORY_REASON_MAX, MEMORY_TITLE_MAX, type Memory, type MemoryCategory } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { useDebounced } from "@/hooks/useDebounced";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { CATEGORY_META, CATEGORY_ORDER, parseRelatedFiles } from "./meta";
import { useCreateMemory, useSimilarMemories, useUpdateMemory } from "./queries";

const FIELD =
  "w-full rounded-control border border-line-strong bg-canvas px-3 text-sm text-fg placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

export interface MemoryFormTarget {
  /** Present when editing. */
  memory?: Memory;
  /** Preselected category when creating. */
  category?: MemoryCategory;
}

interface Props {
  projectId: string;
  /** null = closed. */
  target: MemoryFormTarget | null;
  onClose: () => void;
  /** Called with the saved memory, and with an existing one when the user picks a duplicate to open instead. */
  onSaved: (memory: Memory) => void;
  onOpenExisting: (memoryId: string) => void;
}

export function MemoryFormDialog({ projectId, target, onClose, onSaved, onOpenExisting }: Props) {
  const editing = target?.memory;
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        wide
        title={editing ? "Edit memory" : "New memory"}
        description={editing ? undefined : "Write down what future sessions should know. Be specific; mention why."}
      >
        {/* Re-mounted per open so fields and errors start fresh. */}
        {target ? <Form key={editing?.id ?? "new"} {...{ projectId, target, onSaved, onOpenExisting }} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Form({ projectId, target, onSaved, onOpenExisting }: Omit<Props, "target" | "onClose"> & { target: MemoryFormTarget }) {
  const editing = target.memory;
  const [category, setCategory] = useState<MemoryCategory>(editing?.category ?? target.category ?? "decision");
  const [title, setTitle] = useState(editing?.title ?? "");
  const [content, setContent] = useState(editing?.content ?? "");
  const [reason, setReason] = useState(editing?.reason ?? "");
  const [files, setFiles] = useState(editing?.relatedFiles.join("\n") ?? "");
  const [pinned, setPinned] = useState(false);

  const create = useCreateMemory(projectId);
  const update = useUpdateMemory(projectId);
  const mutation = editing ? update : create;
  const meta = CATEGORY_META[category];

  const debouncedTitle = useDebounced(title, 400);
  const similar = useSimilarMemories(projectId, debouncedTitle, editing?.id);
  const matches = similar.data?.matches ?? [];
  const exact = matches.find((m) => m.exact);

  const error = mutation.error ? (mutation.error instanceof ApiClientError ? mutation.error.message : "Couldn't save the memory.") : null;
  const canSave = title.trim() !== "" && content.trim() !== "" && !mutation.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    const body = { category, title, content, reason, relatedFiles: parseRelatedFiles(files) };
    if (editing) update.mutate({ id: editing.id, patch: body }, { onSuccess: onSaved });
    else create.mutate({ ...body, ...(pinned ? { pinned: true } : {}) }, { onSuccess: onSaved });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="mem-category" className="text-[13px] font-medium">
          Kind
        </label>
        <select id="mem-category" value={category} onChange={(e) => setCategory(e.target.value as MemoryCategory)} className={cn(FIELD, "h-9")}>
          {CATEGORY_ORDER.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_META[c].label}
            </option>
          ))}
        </select>
        <p className="text-xs text-faint">{meta.hint}</p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="mem-title" className="text-[13px] font-medium">
          Title
        </label>
        <input
          id="mem-title"
          autoFocus
          value={title}
          maxLength={MEMORY_TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={meta.titlePlaceholder}
          className={cn(FIELD, "h-9")}
        />
        {!editing || matches.length > 0 ? <DuplicateHint matches={matches} exactId={exact?.memory.id} onOpen={onOpenExisting} /> : null}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="mem-content" className="text-[13px] font-medium">
          What should be remembered
        </label>
        <textarea
          id="mem-content"
          rows={5}
          value={content}
          maxLength={MEMORY_CONTENT_MAX}
          onChange={(e) => setContent(e.target.value)}
          placeholder={meta.contentPlaceholder}
          className={cn(FIELD, "resize-y py-2 leading-relaxed")}
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="mem-reason" className="text-[13px] font-medium">
          Why <span className="font-normal text-faint">(optional)</span>
        </label>
        <textarea
          id="mem-reason"
          rows={2}
          value={reason}
          maxLength={MEMORY_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
          placeholder="The reason this is true, or why it was decided."
          className={cn(FIELD, "resize-y py-2 leading-relaxed")}
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="mem-files" className="text-[13px] font-medium">
          Related files <span className="font-normal text-faint">(optional)</span>
        </label>
        <textarea
          id="mem-files"
          rows={2}
          spellCheck={false}
          value={files}
          onChange={(e) => setFiles(e.target.value)}
          placeholder={"src/auth/jwt.ts\nsrc/middleware/session.ts"}
          className={cn(FIELD, "resize-y py-2 font-mono text-[13px] leading-relaxed")}
        />
        <p className="text-xs text-faint">One path per line, relative to the project folder.</p>
      </div>

      {!editing ? (
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
          Pin this memory to the top
        </label>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2 pt-1">
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={!canSave}>
          {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
          {editing ? (mutation.isPending ? "Saving…" : "Save changes") : mutation.isPending ? "Saving…" : "Save memory"}
        </Button>
      </div>
    </form>
  );
}

function DuplicateHint({
  matches,
  exactId,
  onOpen,
}: {
  matches: { memory: Memory; exact: boolean }[];
  exactId: string | undefined;
  onOpen: (id: string) => void;
}) {
  if (matches.length === 0) return null;
  return (
    <div role="status" className="rounded-control border border-signal/30 bg-signal-soft px-3 py-2.5 text-[13px]">
      <p className="font-medium text-signal">{exactId ? "You already have a memory with this title" : "Similar memories exist"}</p>
      <ul className="mt-1.5 space-y-1">
        {matches.map(({ memory, exact }) => (
          <li key={memory.id} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-fg/90">
              {memory.title}
              {memory.status !== "active" ? <span className="text-faint"> ({memory.status})</span> : null}
              {exact ? null : <span className="text-faint"> — related</span>}
            </span>
            <button type="button" onClick={() => onOpen(memory.id)} className="shrink-0 font-medium text-fg underline decoration-faint hover:decoration-fg underline-offset-2">
              Open it
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-muted">Update the existing memory instead of saving a duplicate, or carry on if this is different.</p>
    </div>
  );
}
