import { ArrowLeft, Brain, Eye, FileText, Inbox, Plus, Search, SearchX, ServerCrash, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Memory, MemoryCategory, MemoryStatus } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { ContextPreviewDialog } from "@/features/memory/ContextPreview";
import { DocSuggestionsDialog } from "@/features/memory/DocSuggestions";
import { MemoryDetail } from "@/features/memory/MemoryDetail";
import { MemoryFormDialog, type MemoryFormTarget } from "@/features/memory/MemoryForm";
import { MemoryList } from "@/features/memory/MemoryList";
import { CATEGORY_META, CATEGORY_ORDER, STARTERS, STATUS_LABEL } from "@/features/memory/meta";
import { useMemories, useMemory, useMemorySummary } from "@/features/memory/queries";
import { useCurrentProject } from "@/features/projects/queries";
import { useDebounced } from "@/hooks/useDebounced";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { PageHeader } from "@/layout/PageHeader";

type StatusFilter = MemoryStatus | "all";
const STATUS_TABS: StatusFilter[] = ["active", "outdated", "archived", "all"];

export function MemoryPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <MemoryContent key={project.id} projectId={project.id} />;
}

function MemoryContent({ projectId }: { projectId: string }) {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("m");

  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 250);
  const [status, setStatus] = useState<StatusFilter>("active");
  const [category, setCategory] = useState<MemoryCategory | "">("");
  // Notes Buddy has never handed to an agent: candidates for better titles, linked files, or pinning.
  const [neverGiven, setNeverGiven] = useState(() => params.get("given") === "never");
  const [form, setForm] = useState<MemoryFormTarget | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  // `?suggest=docs` opens the docs dialog (linked from the Overview when memory is empty)
  const [suggestOpen, setSuggestOpen] = useState(() => params.get("suggest") === "docs");
  // Review mode lists only the notes agents have suggested and the developer hasn't approved yet.
  const review = params.get("review") === "1";

  const summary = useMemorySummary(projectId);
  const list = useMemories(projectId, {
    ...(q ? { q } : {}),
    ...(review ? { verified: false } : status !== "all" ? { status } : {}),
    ...(category ? { category } : {}),
    ...(neverGiven && !review ? { given: "never" as const } : {}),
  });

  const setReview = (on: boolean) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (on) next.set("review", "1");
      else next.delete("review");
      next.delete("m");
      next.delete("suggest");
      return next;
    });

  const select = (id: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set("m", id);
      else next.delete("m");
      return next;
    });

  // `/memory?new=1` (from the Overview) opens the form once, then cleans the URL.
  useEffect(() => {
    if (params.get("new") === "1") {
      setForm({});
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete("new");
        return next;
      });
    }
  }, [params, setParams]);

  const total = summary.data?.total ?? 0;
  const filtering = q !== "" || category !== "" || neverGiven || (!review && status !== "active");
  const noMemoriesAtAll = summary.isSuccess && total === 0 && q === "";

  const clearFilters = () => {
    setText("");
    setCategory("");
    setStatus("active");
    setNeverGiven(false);
  };

  const actions = (
    <>
      <Button size="sm" onClick={() => setSuggestOpen(true)}>
        <FileText className="size-4" /> Suggest from docs
      </Button>
      <Button size="sm" onClick={() => setPreviewOpen(true)}>
        <Eye className="size-4" /> Preview context
      </Button>
      <Button variant="primary" size="sm" onClick={() => setForm({})}>
        <Plus className="size-4" /> New memory
      </Button>
    </>
  );

  return (
    <>
      <PageHeader title="Memory" description="What this project should remember, so every session starts informed." actions={noMemoriesAtAll ? null : actions} />

      <div className="px-6 py-6 lg:px-10">
        {summary.isError || (list.isError && !list.data) ? (
          <State
            tone="danger"
            icon={ServerCrash}
            title="Couldn't load memories"
            action={
              <Button size="sm" onClick={() => void (summary.isError ? summary.refetch() : list.refetch())}>
                Try again
              </Button>
            }
          >
            The Buddy service didn't return this project's memories.
          </State>
        ) : summary.isPending ? (
          <div aria-busy="true" aria-label="Loading memories" className="max-w-xl space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
        ) : noMemoriesAtAll ? (
          <FirstMemory onStart={(category) => setForm({ category })} onSuggest={() => setSuggestOpen(true)} />
        ) : (
          <div className="space-y-5">
            {summary.data!.unreviewed > 0 && !review ? <ReviewBanner count={summary.data!.unreviewed} onReview={() => setReview(true)} /> : null}
            <Toolbar
              review={review}
              onExitReview={() => setReview(false)}
              unreviewed={summary.data!.unreviewed}
              text={text}
              onText={setText}
              status={status}
              onStatus={setStatus}
              category={category}
              onCategory={setCategory}
              counts={summary.data!.byStatus}
              total={total}
              neverGiven={neverGiven}
              onNeverGiven={setNeverGiven}
              neverGivenCount={summary.data!.neverGiven}
            />

            <div className="grid gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
              <div className={cn("min-w-0", selectedId && "hidden lg:block")}>
                {list.isPending ? (
                  <div aria-busy="true" aria-label="Loading memories" className="space-y-3">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-20 w-full" />
                    ))}
                  </div>
                ) : list.data && list.data.length > 0 ? (
                  <MemoryList memories={list.data} selectedId={selectedId} onSelect={select} />
                ) : (
                  <NoResults query={q} status={status} filtering={filtering} review={review} neverGiven={neverGiven} onClear={clearFilters} onExitReview={() => setReview(false)} />
                )}
              </div>

              <div className={cn("min-w-0", !selectedId && "hidden lg:block")}>
                <DetailPane
                  projectId={projectId}
                  selectedId={selectedId}
                  hasMemories={(list.data?.length ?? 0) > 0}
                  onBack={() => select(null)}
                  onEdit={(memory) => setForm({ memory })}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      <ContextPreviewDialog projectId={projectId} open={previewOpen} onOpenChange={setPreviewOpen} />
      <DocSuggestionsDialog projectId={projectId} open={suggestOpen} onOpenChange={setSuggestOpen} onAdded={() => setReview(true)} />

      <MemoryFormDialog
        projectId={projectId}
        target={form}
        onClose={() => setForm(null)}
        onSaved={(memory: Memory) => {
          setForm(null);
          select(memory.id);
        }}
        onOpenExisting={(id) => {
          setForm(null);
          // Make sure the memory we are jumping to is not hidden by the current filters.
          clearFilters();
          select(id);
        }}
      />
    </>
  );
}

function ReviewBanner({ count, onReview }: { count: number; onReview: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-signal/30 bg-signal-soft px-4 py-3">
      <div className="flex items-start gap-3 text-[13px]">
        <Inbox className="mt-0.5 size-4 shrink-0 text-signal" aria-hidden />
        <p>
          <span className="font-medium text-signal">
            {count === 1 ? "1 suggested note is" : `${count} suggested notes are`} waiting for your review.
          </span>{" "}
          <span className="text-muted">Agents can't see {count === 1 ? "it" : "them"} until you approve.</span>
        </p>
      </div>
      <Button size="sm" onClick={onReview}>
        Review {count === 1 ? "it" : "them"}
      </Button>
    </div>
  );
}

function Toolbar(props: {
  review: boolean;
  onExitReview: () => void;
  unreviewed: number;
  text: string;
  onText: (v: string) => void;
  status: StatusFilter;
  onStatus: (s: StatusFilter) => void;
  category: MemoryCategory | "";
  onCategory: (c: MemoryCategory | "") => void;
  counts: { active: number; outdated: number; archived: number };
  total: number;
  neverGiven: boolean;
  onNeverGiven: (on: boolean) => void;
  neverGivenCount: number;
}) {
  const countOf = (s: StatusFilter) => (s === "all" ? props.total : props.counts[s]);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="relative w-full max-w-sm">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <input
          type="search"
          aria-label="Search memories"
          value={props.text}
          onChange={(e) => props.onText(e.target.value)}
          placeholder="Search memories"
          className="h-9 w-full rounded-control border border-line-strong bg-canvas pl-9 pr-8 text-sm placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 [&::-webkit-search-cancel-button]:hidden"
        />
        {props.text ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => props.onText("")}
            className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-faint hover:bg-raised hover:text-fg"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>

      {props.review ? (
        <div className="inline-flex items-center gap-2 rounded-control border border-signal/30 bg-signal-soft px-3 py-1.5 text-[13px]">
          <span className="font-medium text-signal">Reviewing suggestions ({props.unreviewed})</span>
          <button type="button" onClick={props.onExitReview} className="font-medium text-fg underline decoration-faint hover:decoration-fg underline-offset-2">
            Exit review
          </button>
        </div>
      ) : (
      <div role="group" aria-label="Filter by status" className="inline-flex rounded-control border border-line-strong bg-surface p-0.5">
        {STATUS_TABS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={props.status === s}
            onClick={() => props.onStatus(s)}
            className={cn(
              "h-8 rounded-[6px] px-3 text-[13px] font-medium transition-colors",
              props.status === s ? "bg-raised text-fg" : "text-muted hover:text-fg",
            )}
          >
            {s === "all" ? "All" : STATUS_LABEL[s]} <span className="tabular-nums text-faint">{countOf(s)}</span>
          </button>
        ))}
      </div>
      )}

      <select
        aria-label="Filter by kind"
        value={props.category}
        onChange={(e) => props.onCategory(e.target.value as MemoryCategory | "")}
        className="h-9 rounded-control border border-line-strong bg-canvas px-2.5 text-[13px] text-fg focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <option value="">All kinds</option>
        {CATEGORY_ORDER.map((c) => (
          <option key={c} value={c}>
            {CATEGORY_META[c].label}
          </option>
        ))}
      </select>

      {props.review ? null : (
        <button
          type="button"
          aria-pressed={props.neverGiven}
          onClick={() => props.onNeverGiven(!props.neverGiven)}
          title="Reviewed, active notes Buddy has never handed to an agent"
          className={cn(
            "h-9 rounded-control border px-3 text-[13px] font-medium transition-colors",
            props.neverGiven ? "border-accent/60 bg-accent/15 text-fg" : "border-line-strong bg-canvas text-muted hover:text-fg",
          )}
        >
          Not given to agents yet <span className="tabular-nums text-faint">{props.neverGivenCount}</span>
        </button>
      )}
    </div>
  );
}

function NoResults({
  query,
  status,
  filtering,
  review,
  neverGiven,
  onClear,
  onExitReview,
}: {
  query: string;
  status: StatusFilter;
  filtering: boolean;
  review: boolean;
  neverGiven: boolean;
  onClear: () => void;
  onExitReview: () => void;
}) {
  if (review && !query) {
    return (
      <State
        icon={Inbox}
        title="Nothing waiting for review"
        action={
          <Button size="sm" onClick={onExitReview}>
            Back to all memories
          </Button>
        }
      >
        When an agent suggests a note, it appears here and stays hidden from agents until you approve it.
      </State>
    );
  }
  const title = query ? `No memories match “${query}”` : neverGiven ? "Every note here has reached an agent" : status === "archived" ? "No archived memories" : status === "outdated" ? "Nothing is marked outdated" : "No memories here";
  return (
    <State
      icon={SearchX}
      title={title}
      action={
        filtering ? (
          <Button size="sm" onClick={onClear}>
            Clear filters
          </Button>
        ) : undefined
      }
    >
      {query ? "Try fewer or different words. Search looks at titles, text and reasons." : neverGiven ? "Each note in this view has been handed to an agent at least once." : "Nothing in this view yet."}
    </State>
  );
}

function DetailPane({
  projectId,
  selectedId,
  hasMemories,
  onBack,
  onEdit,
}: {
  projectId: string;
  selectedId: string | null;
  hasMemories: boolean;
  onBack: () => void;
  onEdit: (m: Memory) => void;
}) {
  const one = useMemory(projectId, selectedId);

  if (!selectedId) {
    return hasMemories ? <p className="pt-3 text-sm text-faint">Select a memory to read it.</p> : null;
  }
  return (
    <div>
      <Button variant="ghost" size="sm" className="-ml-2 mb-3 lg:hidden" onClick={onBack}>
        <ArrowLeft className="size-4" /> All memories
      </Button>
      {one.isPending ? (
        <div aria-busy="true" aria-label="Loading memory" className="space-y-3">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : one.isError ? (
        <State
          icon={one.error instanceof ApiClientError && one.error.code === "not_found" ? SearchX : ServerCrash}
          title={one.error instanceof ApiClientError && one.error.code === "not_found" ? "This memory no longer exists" : "Couldn't load this memory"}
          action={
            <Button size="sm" onClick={onBack}>
              Back to the list
            </Button>
          }
        />
      ) : (
        <MemoryDetail projectId={projectId} memory={one.data} onEdit={onEdit} onDeleted={onBack} />
      )}
    </div>
  );
}

function FirstMemory({ onStart, onSuggest }: { onStart: (category: MemoryCategory) => void; onSuggest: () => void }) {
  const items = useMemo(() => STARTERS, []);
  return (
    <div className="max-w-2xl">
      <State
        icon={Brain}
        title="Nothing remembered yet"
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => onStart("decision")}>
              <Plus className="size-4" /> Write the first memory
            </Button>
            <Button onClick={onSuggest}>
              <FileText className="size-4" /> Suggest notes from your docs
            </Button>
          </div>
        }
      >
        Memories are the things you'd otherwise explain again at the start of every session: why a choice was made, the rules to follow, what must not be touched.
        Buddy keeps them for this project and finds them again when they matter.
      </State>

      <h3 className="mb-3 mt-10 text-[13px] font-medium text-muted">Good places to start</h3>
      <ul className="divide-y divide-line/70 border-y border-line/70">
        {items.map((s) => (
          <li key={s.category}>
            <button
              type="button"
              onClick={() => onStart(s.category)}
              className="group flex w-full items-start justify-between gap-6 px-1 py-3.5 text-left transition-colors hover:bg-surface"
            >
              <span>
                <span className="block text-sm font-medium">{s.title}</span>
                <span className="mt-0.5 block text-[13px] text-muted">{s.text}</span>
              </span>
              <span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-[13px] text-fg opacity-80 group-hover:opacity-100">
                <Plus className="size-3.5" /> Add
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
