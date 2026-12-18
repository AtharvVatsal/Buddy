import { AlertTriangle, Pin } from "lucide-react";
import type { Memory } from "@buddy/shared";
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

export function MemoryList({ memories, selectedId, onSelect }: Props) {
  return (
    <ul aria-label="Memories" className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface shadow-panel">
      {memories.map((m) => {
        const selected = m.id === selectedId;
        return (
          <li key={m.id}>
            <button
              type="button"
              aria-current={selected ? "true" : undefined}
              onClick={() => onSelect(m.id)}
              className={cn(
                "relative block w-full px-4 py-3.5 text-left transition-colors duration-[120ms]",
                selected ? "bg-accent-soft" : "hover:bg-raised",
              )}
            >
              {selected ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-accent" /> : null}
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
