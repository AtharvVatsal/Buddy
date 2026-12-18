import { ArrowLeft, Brain, Eye, FileText, Inbox, Plus, Search, SearchX, ServerCrash, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { Memory, MemoryCategory, MemoryStatus, MemorySummary } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Lead } from "@/components/ui/lead";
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
      <PageHeader
        title="Memory"
        description="What this project should remember, so every session starts informed."
        actions={noMemoriesAtAll ? null : actions}
        className="max-w-[1680px]"
      />

      <div className="max-w-[1680px] px-4 pb-16 pt-1 sm:px-6 lg:px-10 2xl:px-12">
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
          <div className="space-y-4">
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

            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] xl:grid-cols-[12rem_minmax(0,25rem)_minmax(0,1fr)] xl:gap-8">
              <KindRail byCategory={summary.data!.byCategory} category={category} onCategory={setCategory} />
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

              <div className={cn("min-w-0 lg:sticky lg:top-6 lg:border-l lg:border-line lg:pl-8 xl:pl-10", !selectedId && "hidden lg:block")}>
                <DetailPane
                  projectId={projectId}
                  selectedId={selectedId}
                  hasMemories={(list.data?.length ?? 0) > 0}
                  onBack={() => select(null)}
                  onEdit={(memory) => setForm({ memory })}
                  shelf={
                    <Shelf
                      summary={summary.data!}
                      review={review}
                      neverGiven={neverGiven}
                      onReview={() => setReview(true)}
                      onNeverGiven={() => setNeverGiven(true)}
                      onPreview={() => setPreviewOpen(true)}
                    />
                  }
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

/** The screen's lead while suggested notes wait: the count in large type, and the button that opens review. */
function ReviewBanner({ count, onReview }: { count: number; onReview: () => void }) {
  return (
    <div role="status">
      <Lead
        id="review-lead"
        label="Needs your attention"
        title={`${count === 1 ? "1 suggested note is" : `${count} suggested notes are`} waiting for your review.`}
        actions={
          <Button variant="signal" onClick={onReview}>
            Review {count === 1 ? "it" : "them"}
          </Button>
        }
      >
        <p>Agents can't see {count === 1 ? "it" : "them"} until you approve.</p>
      </Lead>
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
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="relative w-full max-w-sm">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <input
          type="search"
          aria-label="Search memories"
          value={props.text}
          onChange={(e) => props.onText(e.target.value)}
          placeholder="Search memories"
          className="h-9 w-full rounded-control border border-edge bg-canvas pl-9 pr-8 text-ui placeholder:text-faint transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 [&::-webkit-search-cancel-button]:hidden"
        />
        {props.text ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => props.onText("")}
            className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-control text-faint hover:bg-raised hover:text-fg"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>

      {props.review ? (
        <div className="inline-flex h-9 items-center gap-3 rounded-control border border-signal/30 bg-signal-soft px-3 text-meta">
          <span className="font-medium text-signal">Reviewing suggestions ({props.unreviewed})</span>
          <button type="button" onClick={props.onExitReview} className="font-medium text-fg underline decoration-faint hover:decoration-fg underline-offset-2">
            Exit review
          </button>
        </div>
      ) : (
      <div role="group" aria-label="Filter by status" className="inline-flex h-9 items-center rounded-control border border-line bg-surface p-0.5">
        {STATUS_TABS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={props.status === s}
            onClick={() => props.onStatus(s)}
            className={cn(
              "h-full rounded-[4px] px-3 text-meta font-medium transition-colors duration-[120ms]",
              props.status === s ? "bg-raised text-fg shadow-panel" : "text-muted hover:text-fg",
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
        className="h-9 rounded-control border border-edge bg-canvas px-2.5 text-meta text-fg transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 xl:hidden"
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
            "h-9 rounded-control border px-3 text-meta font-medium transition-colors duration-[120ms]",
            props.neverGiven ? "border-accent/60 bg-accent-soft text-fg" : "border-edge bg-canvas text-muted hover:border-faint hover:text-fg",
          )}
        >
          Not given to agents yet <span className="tabular-nums text-faint">{props.neverGivenCount}</span>
        </button>
      )}
    </div>
  );
}

/**
 * The kinds of note with how many of each, as the library's index; choosing one filters the list like the kind menu
 * does on narrower screens. Counts leave out archived notes, as the summary does.
 */
function KindRail({
  byCategory,
  category,
  onCategory,
}: {
  byCategory: Record<MemoryCategory, number>;
  category: MemoryCategory | "";
  onCategory: (c: MemoryCategory | "") => void;
}) {
  const item = (selected: boolean) =>
    cn(
      "flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-meta transition-colors duration-[120ms]",
      selected ? "bg-accent-soft font-semibold text-fg" : "text-muted hover:bg-raised hover:text-fg",
    );
  return (
    <nav aria-label="Kinds of note" className="hidden xl:block">
      <ul className="space-y-0.5">
        <li>
          <button type="button" aria-pressed={category === ""} onClick={() => onCategory("")} className={item(category === "")}>
            <span aria-hidden className="size-2 rounded-full border border-faint" />
            <span className="flex-1">All kinds</span>
          </button>
        </li>
        {CATEGORY_ORDER.map((c) => (
          <li key={c}>
            <button type="button" aria-pressed={category === c} onClick={() => onCategory(category === c ? "" : c)} className={item(category === c)}>
              <span aria-hidden className="size-2 rounded-full" style={{ background: CATEGORY_META[c].color }} />
              <span className="min-w-0 flex-1 truncate">{CATEGORY_META[c].label}</span>
              <span className="tabular-nums text-faint">{byCategory[c] ?? 0}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 px-2.5 text-micro leading-relaxed text-faint">Counts leave out archived notes.</p>
    </nav>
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
  shelf,
}: {
  projectId: string;
  selectedId: string | null;
  hasMemories: boolean;
  onBack: () => void;
  onEdit: (m: Memory) => void;
  /** What the reading pane shows before a note is chosen. */
  shelf: ReactNode;
}) {
  const one = useMemory(projectId, selectedId);

  if (!selectedId) return hasMemories ? shelf : null;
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

      <h3 className="mb-3 mt-10 text-meta font-semibold text-muted">Good places to start</h3>
      <ul className="divide-y divide-line border-y border-line">
        {items.map((s) => (
          <li key={s.category}>
            <button
              type="button"
              onClick={() => onStart(s.category)}
              className="group flex w-full items-start justify-between gap-6 px-2 py-3.5 text-left transition-colors hover:bg-surface"
            >
              <span>
                <span className="block text-ui font-medium">{s.title}</span>
                <span className="mt-0.5 block text-meta text-muted">{s.text}</span>
              </span>
              <span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-meta font-medium text-accent opacity-80 group-hover:opacity-100">
                <Plus className="size-3.5" /> Add
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The reading pane before a note is chosen: what this project's memory holds and how it reaches agents, from the
 * summary Buddy already keeps, with the actions that act on it. Nothing here is a sample: every number is a count.
 */
function Shelf({
  summary,
  review,
  neverGiven,
  onReview,
  onNeverGiven,
  onPreview,
}: {
  summary: MemorySummary;
  review: boolean;
  neverGiven: boolean;
  onReview: () => void;
  onNeverGiven: () => void;
  onPreview: () => void;
}) {
  const { active, outdated, archived } = summary.byStatus;
  return (
    <section aria-labelledby="shelf-heading" className="max-w-[60ch] py-1">
      <h2 id="shelf-heading" className="text-title font-semibold">
        {summary.total === 1 ? "1 note" : `${summary.total} notes`} in this project's memory
      </h2>
      <p className="mt-2 text-body leading-relaxed text-muted">
        {active} active, {outdated} outdated and {archived} archived{summary.pinned > 0 ? `; ${summary.pinned} pinned` : ""}.
      </p>

      <dl className="mt-6 divide-y divide-line border-y border-line">
        {summary.unreviewed > 0 && !review ? (
          <ShelfRow term="Waiting for your review" value={summary.unreviewed} tone="signal">
            <button type="button" onClick={onReview} className="font-medium text-signal underline-offset-2 hover:underline">
              Review
            </button>
          </ShelfRow>
        ) : null}
        <ShelfRow term="Never given to an agent" value={summary.neverGiven}>
          {summary.neverGiven > 0 && !neverGiven ? (
            <button type="button" onClick={onNeverGiven} className="font-medium text-accent underline-offset-2 hover:underline">
              Show them
            </button>
          ) : null}
        </ShelfRow>
        <ShelfRow term="Pinned" value={summary.pinned} />
      </dl>

      <p className="mt-6 text-ui leading-relaxed text-muted">
        Agents search these notes themselves through Buddy's tools, and restrictions and pinned notes go into the briefing at session start
        when briefings are on.{" "}
        <button type="button" onClick={onPreview} className="font-medium text-accent underline-offset-2 hover:underline">
          Preview what they get
        </button>
      </p>
      <p className="mt-8 text-meta text-faint">
        <span>Select a memory to read it.</span> <kbd className="font-mono text-micro text-muted">↑</kbd>{" "}
        <kbd className="font-mono text-micro text-muted">↓</kbd> move through the list.
      </p>
    </section>
  );
}

function ShelfRow({ term, value, tone, children }: { term: string; value: number; tone?: "signal"; children?: ReactNode }) {
  return (
    <div className="flex items-baseline gap-4 py-3 text-ui">
      <dt className="flex-1 text-muted">{term}</dt>
      <dd className={cn("font-semibold tabular-nums", tone === "signal" ? "text-signal" : "text-fg")}>{value}</dd>
      <dd className="w-24 text-right text-meta">{children}</dd>
    </div>
  );
}
