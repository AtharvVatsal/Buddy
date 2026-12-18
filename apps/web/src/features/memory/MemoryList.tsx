import { AlertTriangle, Pin } from "lucide-react";
import type { Memory } from "@buddy/shared";
import type { KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { CategoryBadge } from "./CategoryBadge";
import { Highlighted } from "./Highlighted";

interface Props {
  memories: Memory[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

/** "1 file missing", "2 files renamed", "1 file missing, 1 renamed": a rename isn't counted as a missing file. */
function missingLabel(gone: number, renamed: number): string {
  const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);
  if (renamed === 0) return `${files(gone)} missing`;
  if (gone === 0) return `${files(renamed)} renamed`;
  return `${files(gone)} missing, ${renamed} renamed`;
}

/**
 * The index of notes. Up and Down move through it and open the note they land on, so a reader can go note by note
 * from the keyboard without reaching for the pointer; the selection is the `?m=` in the address, as before.
 */
export function MemoryList({ memories, selectedId, onSelect }: Props) {
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-memory]"));
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    e.preventDefault();
    const next = buttons[Math.min(buttons.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]!;
    next.focus();
    onSelect(next.dataset.memory!);
  };
  return (
    <ul aria-label="Memories" onKeyDown={onKeyDown} className="divide-y divide-line overflow-hidden rounded-panel bg-surface">
      {memories.map((m) => {
        const selected = m.id === selectedId;
        return (
          <li key={m.id}>
            <button
              type="button"
              data-memory={m.id}
              aria-current={selected ? "true" : undefined}
              onClick={() => onSelect(m.id)}
              className={cn(
                "relative block w-full px-4 py-3.5 text-left transition-colors duration-[120ms]",
                selected ? "bg-accent-soft" : "hover:bg-raised focus-visible:bg-raised",
              )}
            >
              {selected ? <span aria-hidden className="absolute inset-y-0 left-0 w-[2px] bg-accent" /> : null}
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0 break-words text-ui font-semibold leading-snug">{m.title}</span>
                {m.pinned ? <Pin aria-label="Pinned" className="mt-0.5 size-3.5 shrink-0 text-accent" /> : null}
              </span>
              <span className="mt-1 line-clamp-2 break-words text-meta leading-relaxed text-muted">
                {m.snippet ? <Highlighted text={m.snippet} /> : m.content}
              </span>
              <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <CategoryBadge category={m.category} />
                {m.status !== "active" ? (
                  <span className={cn("text-micro font-medium", m.status === "outdated" ? "text-signal" : "text-faint")}>
                    {m.status === "outdated" ? "Outdated" : "Archived"}
                  </span>
                ) : null}
                {!m.verified ? <span className="text-micro font-medium text-signal">Needs review</span> : null}
                {m.missingFiles.length > 0 ? (
                  <span className="inline-flex items-center gap-1 text-micro text-signal">
                    <AlertTriangle className="size-3" aria-hidden />
                    {missingLabel(m.missingFiles.length - m.movedFiles.length, m.movedFiles.length)}
                  </span>
                ) : null}
                <span className="text-micro text-faint">{timeAgo(m.updatedAt)}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
