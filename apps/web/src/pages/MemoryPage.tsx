import { Eye, FileText, Inbox, Plus, Search, SearchX, ServerCrash, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { Memory, MemoryCategory } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { useIndex } from "@/features/indexing/useIndex";
import { AgentsGetDialog, type AgentsGetTarget } from "@/features/memory/AgentsGet";
import { DocSuggestionsDialog } from "@/features/memory/DocSuggestions";
import { arrange, CHAPTER_ORDER, homeView, kindCounts, nextAfter, type Section } from "@/features/memory/handbook";
import { MemoryFormDialog, type MemoryFormTarget } from "@/features/memory/MemoryForm";
import { CATEGORY_META, STARTERS } from "@/features/memory/meta";
import { NoteEntry } from "@/features/memory/NoteEntry";
import { MEMORY_LIST_LIMIT, useBriefingPinnedCount, useMemories, useMemory, useMemorySummary } from "@/features/memory/queries";
import { VIEW_ORDER, VIEWS, viewFrom, withView, type ViewCounts, type ViewId } from "@/features/memory/views";
import { useCurrentProject } from "@/features/projects/queries";
import { useDebounced } from "@/hooks/useDebounced";
import { ApiClientError } from "@/lib/api";
import { arrowList } from "@/lib/arrowList";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";

/** The most the list API returns; a view that reaches it says so instead of implying it is complete. */
const LIST_LIMIT = MEMORY_LIST_LIMIT;

export function MemoryPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <MemoryContent key={project.id} projectId={project.id} />;
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

function MemoryContent({ projectId }: { projectId: string }) {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("m");
  const view = viewFrom(params);

  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 250);
  const [kind, setKind] = useState<MemoryCategory | "">("");
  const [form, setForm] = useState<MemoryFormTarget | null>(null);
  const [agentsGet, setAgentsGet] = useState<AgentsGetTarget | null>(null);
  // `?suggest=docs` opens the docs dialog (linked from the Overview while memory is empty)
  const [suggestOpen, setSuggestOpen] = useState(() => params.get("suggest") === "docs");
  const search = useRef<HTMLInputElement>(null);
  const book = useRef<HTMLDivElement>(null);

  const summary = useMemorySummary(projectId);
  const list = useMemories(projectId, { ...VIEWS[view].filters, ...(q ? { q } : {}), limit: LIST_LIMIT });
  const { hasData: indexed } = useIndex(projectId);
  const activePinned = useBriefingPinnedCount(projectId);

  const select = (id: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set("m", id);
      else next.delete("m");
      return next;
    });
  const showView = (v: ViewId) => {
    setKind("");
    setParams((prev) => withView(prev, v));
  };
  const clearFilters = () => {
    setText("");
    setKind("");
  };

  // `/memory?new=1` (from the Overview) opens the form once, then cleans the address.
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

  // `/` finds, from anywhere on the page but a field or a dialog.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector("[role=dialog]")) return;
      if (!search.current) return;
      e.preventDefault();
      search.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const fetched = list.data;
  const notes = useMemo(() => {
    const keep = VIEWS[view].keep;
    return keep ? (fetched ?? []).filter(keep) : (fetched ?? []);
  }, [fetched, view]);
  const shown = useMemo(() => (kind ? notes.filter((m) => m.category === kind) : notes), [notes, kind]);
  const sections = useMemo(() => arrange(shown, { view, searching: q !== "" }), [shown, view, q]);
  const counts = useMemo(() => kindCounts(notes), [notes]);
  const listed = shown.some((m) => m.id === selectedId);

  /** After an approval or rejection: open the next note of the same section, else close. */
  const decided = (id: string) => {
    const section = sections.find((s) => s.notes.some((m) => m.id === id));
    select(section ? nextAfter(section.notes.map((m) => m.id), id) : null);
  };

  const onBookKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape" && selectedId && !typing(e.target)) {
      const row = book.current?.querySelector<HTMLButtonElement>(`button[data-row="${CSS.escape(selectedId)}"]`);
      select(null);
      row?.focus();
      return;
    }
    arrowList((id) => select(id))(e);
  };

  if (summary.isError) {
    return (
      <Page>
        <State
          tone="danger"
          icon={ServerCrash}
          title="Couldn't load this project's notes"
          action={
            <Button size="sm" onClick={() => void summary.refetch()}>
              Try again
            </Button>
          }
        >
          The Buddy service didn't answer. The notes are stored on this computer; nothing was lost.
        </State>
      </Page>
    );
  }
  if (summary.isPending) {
    return (
      <Page>
        <div aria-busy="true" aria-label="Loading notes" className="grid gap-10 md:grid-cols-[13.5rem_minmax(0,1fr)]">
          <Skeleton className="hidden h-80 md:block" />
          <div className="max-w-[44rem] space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        </div>
      </Page>
    );
  }

  const s: ViewCounts = { ...summary.data, activePinned };
  const dialogs = (
    <>
      <AgentsGetDialog projectId={projectId} target={agentsGet} onTarget={setAgentsGet} />
      <DocSuggestionsDialog projectId={projectId} open={suggestOpen} onOpenChange={setSuggestOpen} onAdded={() => showView("review")} />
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
          clearFilters();
          select(id);
        }}
      />
    </>
  );

  if (s.total === 0) {
    return (
      <Page>
        <EmptyHandbook onStart={(category) => setForm({ category })} onSuggest={() => setSuggestOpen(true)} />
        {dialogs}
      </Page>
    );
  }

  const entry = (m: Memory, showKind: boolean) => (
    <NoteEntry
      key={m.id}
      projectId={projectId}
      memory={m}
      open={m.id === selectedId}
      showKind={showKind}
      indexed={indexed}
      onToggle={(id) => select(id === selectedId ? null : id)}
      onOpen={(id) => {
        clearFilters();
        select(id);
      }}
      onEdit={(memory) => setForm({ memory })}
      onDecided={decided}
      onDeleted={() => select(null)}
      onCheckFiles={(files) => setAgentsGet({ channel: "task", files })}
    />
  );

  return (
    <Page>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-6 md:grid-cols-[13.5rem_minmax(0,1fr)]">
        <Contents
          summary={s}
          view={view}
          onView={showView}
          kind={kind}
          onKind={setKind}
          counts={counts}
          onNew={() => setForm({})}
          onAgentsGet={() => setAgentsGet({ channel: "start" })}
          onSuggest={() => setSuggestOpen(true)}
        />

        <div className="min-w-0">
          <header className="max-w-[44rem]">
            <div className="min-w-0">
              <h1 className="text-title font-bold">
                <span className="sr-only">Memory: </span>
                {VIEWS[view].label}
              </h1>
              <p className="mt-1.5 text-ui leading-relaxed text-muted">{VIEWS[view].about}</p>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <div className="relative min-w-0 max-w-md flex-1 basis-56">
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
                <input
                  ref={search}
                  type="search"
                  aria-label="Search notes"
                  aria-keyshortcuts="/"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && text) {
                      e.preventDefault();
                      e.stopPropagation();
                      setText("");
                    }
                  }}
                  placeholder={countLabel(VIEWS[view].count(s)) ? `Find in ${plural(VIEWS[view].count(s) ?? 0, "note")}` : "Search notes"}
                  className="h-9 w-full rounded-control border border-edge bg-canvas pl-9 pr-9 text-ui placeholder:text-faint transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 [&::-webkit-search-cancel-button]:hidden"
                />
                {text ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setText("")}
                    className="absolute right-1.5 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-control text-faint hover:bg-raised hover:text-fg"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : (
                  <kbd aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-meta text-faint">
                    /
                  </kbd>
                )}
              </div>
              <select
                aria-label="Filter by kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as MemoryCategory | "")}
                className="h-9 rounded-control border border-edge bg-canvas px-2.5 text-meta text-fg transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 md:hidden"
              >
                <option value="">All kinds</option>
                {CHAPTER_ORDER.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_META[c].chapter} ({counts[c]})
                  </option>
                ))}
              </select>
            </div>
          </header>

          <div className="mt-8">
            {selectedId && list.isSuccess && !listed ? <Stray projectId={projectId} id={selectedId} view={view} render={(m) => entry(m, true)} onView={showView} onBack={() => select(null)} /> : null}

            {list.isError && !list.data ? (
              <State
                tone="danger"
                icon={ServerCrash}
                title="Couldn't load these notes"
                action={
                  <Button size="sm" onClick={() => void list.refetch()}>
                    Try again
                  </Button>
                }
              >
                The Buddy service didn't return the list. The counts beside it are still current.
              </State>
            ) : list.isPending ? (
              <div aria-busy="true" aria-label="Loading notes" className="max-w-[44rem] space-y-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            ) : (
              <>
                {q && shown.length > 0 ? (
                  <p role="status" className="mb-4 px-1 text-ui text-muted">
                    {plural(shown.length, "note")} {shown.length === 1 ? "matches" : "match"} “{q}”
                  </p>
                ) : null}
                {sections.length > 0 ? (
                  <div ref={book} role="region" aria-label="Notes" onKeyDown={onBookKeys} className="space-y-10">
                    {sections.map((section) => (
                      <Chapter key={section.key} section={section} render={(m) => entry(m, section.kind === null)} />
                    ))}
                  </div>
                ) : (
                  <Nothing view={view} query={q} kind={kind} onClear={clearFilters} onView={showView} />
                )}
                {(fetched?.length ?? 0) >= LIST_LIMIT ? <p className="mt-6 text-meta text-faint">Showing the first {LIST_LIMIT} notes of this view. Search to find the rest.</p> : null}
                {sections.length > 0 ? (
                  <p className="mt-12 hidden flex-wrap gap-x-5 gap-y-1 px-1 text-meta text-faint md:flex">
                    <span>
                      <Kbd>↑</Kbd> <Kbd>↓</Kbd> move between notes and open each
                    </span>
                    <span>
                      <Kbd>/</Kbd> search
                    </span>
                    <span>
                      <Kbd>Esc</Kbd> closes the open note
                    </span>
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
      {dialogs}
    </Page>
  );
}

/** A count as shown: nothing while unknown, "500+" at the list limit (only list-derived counts can reach it). */
function countLabel(n: number | undefined): string {
  if (n === undefined) return "";
  return n >= LIST_LIMIT ? `${LIST_LIMIT}+` : String(n);
}

function Page({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-[1600px] px-4 pb-24 pt-6 sm:px-7 sm:pt-8 roomy:px-10 roomy:pt-10">{children}</div>;
}

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-[4px] bg-raised px-1.5 py-px font-mono text-meta text-muted">{children}</kbd>;
}

function Chapter({ section, render }: { section: Section; render: (m: Memory) => ReactNode }) {
  const id = `chapter-${section.key}`;
  const list = (
    <ul aria-label={section.title ?? "Notes"} className="space-y-1">
      {section.notes.map(render)}
    </ul>
  );
  if (section.title === null) return list;
  return (
    <section aria-labelledby={id}>
      <div className="mb-2 max-w-[44rem] px-4 sm:px-5">
        <h2 id={id} className={cn("text-ui font-bold", section.kind ? undefined : "text-signal")} style={section.kind ? { color: CATEGORY_META[section.kind].color } : undefined}>
          {section.title}
        </h2>
        {section.about ? <p className="mt-0.5 text-meta text-muted">{section.about}</p> : null}
      </div>
      {list}
    </section>
  );
}

/**
 * The contents: what to do, the views with the counts the summary keeps, and the kinds in the current view. On
 * phones the same element is a row of actions and a scrolling row of views; the kinds become the menu by the search.
 */
function Contents({
  summary,
  view,
  onView,
  kind,
  onKind,
  counts,
  onNew,
  onAgentsGet,
  onSuggest,
}: {
  summary: ViewCounts;
  view: ViewId;
  onView: (v: ViewId) => void;
  kind: MemoryCategory | "";
  onKind: (k: MemoryCategory | "") => void;
  counts: Record<MemoryCategory, number>;
  onNew: () => void;
  onAgentsGet: () => void;
  onSuggest: () => void;
}) {
  const item = (selected: boolean) =>
    cn(
      "flex shrink-0 items-center gap-2.5 rounded-control px-3 py-1.5 text-left text-ui transition-colors duration-[120ms] md:w-full md:px-2.5",
      selected ? "bg-selected font-semibold text-fg" : "text-muted hover:bg-hover hover:text-fg max-md:bg-surface",
    );
  return (
    <nav aria-label="Memory" className="min-w-0 md:sticky md:top-[4.5rem] md:max-h-[calc(100dvh-5.5rem)] md:self-start md:overflow-y-auto md:pb-6">
      <div className="flex flex-wrap gap-2 md:grid">
        <Button variant="primary" onClick={onNew}>
          <Plus className="size-4" /> New note
        </Button>
        <Button onClick={onAgentsGet}>
          <Eye className="size-4" /> What agents get
        </Button>
        <Button variant="ghost" onClick={onSuggest}>
          <FileText className="size-4" /> Suggest from docs
        </Button>
      </div>

      <p aria-hidden className="mb-1.5 mt-7 hidden px-2.5 text-meta font-semibold text-faint md:block">
        Views
      </p>
      {/* phones: every view stays in sight, wrapping onto a second line rather than scrolling out of view */}
      <div role="group" aria-label="Views" className="mt-4 flex flex-wrap gap-1.5 md:mt-0 md:block md:space-y-0.5">
        {VIEW_ORDER.map((v) => {
          const n = VIEWS[v].count(summary);
          const signal = v === "review" && (n ?? 0) > 0;
          return (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)} className={item(view === v)}>
              <span className="whitespace-nowrap md:min-w-0 md:flex-1 md:truncate">{VIEWS[v].label}</span>
              <span className={cn("tabular-nums text-meta", signal ? "font-semibold text-signal" : "text-faint")}>{countLabel(n)}</span>
            </button>
          );
        })}
      </div>

      <p aria-hidden className="mb-1.5 mt-7 hidden px-2.5 text-meta font-semibold text-faint md:block">
        Kinds
      </p>
      <div role="group" aria-label="Kinds" className="hidden space-y-0.5 md:block">
        <button type="button" aria-pressed={kind === ""} onClick={() => onKind("")} className={item(kind === "")}>
          <span aria-hidden className="size-2 rounded-full border border-faint" />
          <span className="flex-1">All kinds</span>
        </button>
        {CHAPTER_ORDER.map((c) => (
          <button key={c} type="button" aria-pressed={kind === c} onClick={() => onKind(kind === c ? "" : c)} className={item(kind === c)}>
            <span aria-hidden className="size-2 rounded-full" style={{ background: CATEGORY_META[c].color }} />
            <span className="min-w-0 flex-1 truncate">{CATEGORY_META[c].chapter}</span>
            <span className="tabular-nums text-meta text-faint">{counts[c]}</span>
          </button>
        ))}
        <p className="px-2.5 pt-1.5 text-meta leading-relaxed text-faint">Counted in the view you're in.</p>
      </div>

      <p className="mt-7 hidden px-2.5 text-meta leading-relaxed text-faint md:block">Notes live only on this computer. Agents get them through the session briefing and Buddy's MCP tools.</p>
    </nav>
  );
}

/** A note opened from a link that the current view doesn't list: shown anyway, with the view it lives in. */
function Stray({
  projectId,
  id,
  view,
  render,
  onView,
  onBack,
}: {
  projectId: string;
  id: string;
  view: ViewId;
  render: (m: Memory) => ReactNode;
  onView: (v: ViewId) => void;
  onBack: () => void;
}) {
  const one = useMemory(projectId, id);
  if (one.isPending)
    return (
      <div aria-busy="true" aria-label="Loading the note" className="mb-10 max-w-[44rem] space-y-3">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-28 w-full" />
      </div>
    );
  if (one.isError) {
    const gone = one.error instanceof ApiClientError && one.error.code === "not_found";
    return (
      <div className="mb-10 max-w-[44rem]">
        <State
          icon={gone ? SearchX : ServerCrash}
          title={gone ? "This note no longer exists" : "Couldn't load this note"}
          action={
            <Button size="sm" onClick={onBack}>
              Close it
            </Button>
          }
        >
          {gone ? "It was deleted, or the link came from another project." : "The Buddy service didn't return it."}
        </State>
      </div>
    );
  }
  const m = one.data;
  const home = homeView(m);
  const why = home === "archived" ? ": it's archived" : home === "outdated" ? ": it's outdated" : home === "review" ? ": it's waiting for review" : "";
  return (
    <section aria-label="Opened note" className="mb-10">
      <p className="mb-2 flex max-w-[44rem] flex-wrap items-center gap-x-3 gap-y-1 px-1 text-meta text-muted">
        <span>
          This note isn't in {VIEWS[view].label}
          {home !== view ? why : ": your search or kind filter hides it"}.
        </span>
        {home !== view ? (
          <button type="button" onClick={() => onView(home)} className="font-medium text-accent underline-offset-2 hover:underline">
            Show {VIEWS[home].label}
          </button>
        ) : null}
      </p>
      <ul>{render(m)}</ul>
    </section>
  );
}

function Nothing({ view, query, kind, onClear, onView }: { view: ViewId; query: string; kind: MemoryCategory | ""; onClear: () => void; onView: (v: ViewId) => void }) {
  if (query || kind) {
    return (
      <div className="max-w-[44rem]">
        <State
          icon={SearchX}
          title={query ? `No notes match “${query}”` : `No ${CATEGORY_META[kind as MemoryCategory].chapter.toLowerCase()} in ${VIEWS[view].label}`}
          action={
            <Button size="sm" onClick={onClear}>
              Clear filters
            </Button>
          }
        >
          {query ? "Try fewer or different words. Search looks at titles, text and reasons." : "Other kinds in this view are hidden by the kind filter."}
        </State>
      </div>
    );
  }
  const empty: Record<ViewId, { title: string; body: string }> = {
    active: { title: "No active notes", body: "Every note is outdated or archived. Write one, or restore one from Archived." },
    review: { title: "Nothing waiting for review", body: "When an agent suggests a note, or you add suggestions from your docs, it waits here, hidden from agents, until you decide." },
    never: { title: "Every reviewed, active note has reached an agent", body: "Each one has been handed to an agent at least once." },
    pinned: { title: "Nothing is pinned", body: "Pin a note to put it in the session briefing, so every agent starts with it." },
    outdated: { title: "Nothing is marked outdated", body: "Mark a note outdated when it stops being true; agents then get it labelled as outdated." },
    archived: { title: "Nothing is archived", body: "Archive a note to keep it without giving it to agents." },
  };
  return (
    <div className="max-w-[44rem]">
      <State
        icon={Inbox}
        title={empty[view].title}
        action={
          view !== "active" ? (
            <Button size="sm" onClick={() => onView("active")}>
              Back to All active
            </Button>
          ) : undefined
        }
      >
        {empty[view].body}
      </State>
    </div>
  );
}

function EmptyHandbook({ onStart, onSuggest }: { onStart: (category: MemoryCategory) => void; onSuggest: () => void }) {
  return (
    <div className="max-w-[44rem] pt-2 roomy:pt-6">
      <h1 className="text-title font-bold">This project's handbook is empty</h1>
      <p className="mt-3 text-body leading-relaxed text-muted">
        Notes are what you'd otherwise explain at the start of every session: a restriction an agent must respect, a decision and why it was made, a convention, a known issue, a lesson
        from debugging. Restrictions and pinned notes reach agents when a session starts; the rest when an agent asks or opens a related file. Notes stay on this computer.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => onStart("decision")}>
          <Plus className="size-4" /> Write the first note
        </Button>
        <Button onClick={onSuggest}>
          <FileText className="size-4" /> Suggest notes from your docs
        </Button>
      </div>

      <h2 className="mb-2 mt-12 text-ui font-semibold text-muted">Good places to start</h2>
      <ul className="divide-y divide-line border-y border-line">
        {STARTERS.map((st) => (
          <li key={st.category}>
            <button type="button" onClick={() => onStart(st.category)} className="group flex w-full items-start justify-between gap-6 px-2 py-3.5 text-left transition-colors hover:bg-surface">
              <span>
                <span className="block text-ui font-semibold">{st.title}</span>
                <span className="mt-0.5 block text-meta text-muted">{st.text}</span>
              </span>
              <span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-meta font-medium text-accent">
                <Plus className="size-3.5" /> Add
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
