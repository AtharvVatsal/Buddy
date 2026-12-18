import { Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { DocSuggestionPreview } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiClientError } from "@/lib/api";
import { CategoryBadge } from "./CategoryBadge";
import { useApplyDocSuggestions, useDocSuggestions } from "./queries";

interface Props {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after suggestions were added, so the page can show the review queue. */
  onAdded: () => void;
}

type Suggestion = DocSuggestionPreview["suggestions"][number];

/** Offers sections of CLAUDE.md, AGENTS.md, ADRs… as notes. Chosen ones join the review queue; nothing is trusted unseen. */
export function DocSuggestionsDialog({ projectId, open, onOpenChange, onAdded }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        wide
        title="Suggest notes from your docs"
        description="Buddy reads your instruction files and decision records (it never changes them) and offers their sections as notes. The ones you add wait for review like an agent's suggestion: agents only see them once you mark them as verified."
      >
        {open ? <Body projectId={projectId} onDone={() => { onOpenChange(false); onAdded(); }} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const q = useDocSuggestions(projectId, true);
  const apply = useApplyDocSuggestions(projectId);
  const [chosen, setChosen] = useState<Set<string> | null>(null);

  const suggestions = q.data?.suggestions ?? [];
  // by default: everything that isn't already in memory
  const selected = chosen ?? new Set(suggestions.filter((s) => s.existing === null).map((s) => s.key));
  const groups = useMemo(() => {
    const m = new Map<string, Suggestion[]>();
    for (const s of suggestions) m.set(s.source, [...(m.get(s.source) ?? []), s]);
    return [...m.entries()];
  }, [suggestions]);

  if (q.isPending) {
    return (
      <div aria-busy="true" aria-label="Reading your docs" className="space-y-2">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }
  if (q.isError) {
    return (
      <div className="flex items-center gap-3 text-sm text-muted">
        <p>Couldn't read the project's docs.</p>
        <Button size="sm" onClick={() => void q.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const looked = q.data.sources.map((s) => s.path).join(", ");
  const notes = q.data.sources.filter((s) => s.note);
  const toggle = (key: string) => {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setChosen(next);
  };
  const error = apply.error ? (apply.error instanceof ApiClientError ? apply.error.message : "Couldn't add the suggestions.") : null;

  return (
    <div className="space-y-4">
      <p className="text-[12px] text-faint">Looked in {looked}.</p>
      {notes.map((s) => (
        <p key={s.path} className="text-[12px] text-signal">
          {s.path}: skipped — {s.note}.
        </p>
      ))}

      {suggestions.length === 0 ? (
        <p className="text-sm text-muted">Buddy found nothing to suggest. It reads only the files above; sections shorter than a sentence, licence and contents sections, and a README's setup and usage sections are left out.</p>
      ) : (
        <>
          <div className="space-y-4">
            {groups.map(([source, items]) => (
              <fieldset key={source} aria-label={source} className="space-y-1">
                <legend className="font-mono text-[12px] text-faint">{source}</legend>
                {items.map((s) => (
                  <label key={s.key} className="flex cursor-pointer gap-3 rounded-control px-2 py-2 hover:bg-raised">
                    <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[var(--color-accent)]" checked={selected.has(s.key)} onChange={() => toggle(s.key)} aria-label={s.title} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-3">
                        <span className="text-sm font-medium">{s.title}</span>
                        <CategoryBadge category={s.category} />
                        {s.existing ? <span className="text-[12px] text-faint">already in memory</span> : null}
                      </span>
                      <span className="mt-0.5 line-clamp-2 block whitespace-pre-line text-[13px] text-muted">{s.content}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          <p className="text-[12px] text-faint">The kind of each note is a guess from its heading; you can change it while reviewing.</p>
        </>
      )}

      {error ? (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      ) : null}

      <div className="sticky bottom-0 -mx-6 -mb-6 flex justify-end gap-2 border-t border-line bg-surface px-6 py-3">
        <DialogClose asChild>
          <Button size="sm">{suggestions.length === 0 ? "Close" : "Cancel"}</Button>
        </DialogClose>
        {suggestions.length > 0 ? (
          <Button variant="primary" size="sm" disabled={selected.size === 0 || apply.isPending} onClick={() => apply.mutate([...selected], { onSuccess: onDone })}>
            {apply.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Add {selected.size} for review
          </Button>
        ) : null}
      </div>
    </div>
  );
}
