import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { Link } from "react-router-dom";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AttentionDismissReason, AttentionItem, AttentionKind, DismissedAttention, Memory, Project } from "@buddy/shared";
import { Button, buttonStyles } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { CATEGORY_META } from "@/features/memory/meta";
import { useMemories, useUpdateMemory } from "@/features/memory/queries";
import { useProjectGit } from "@/features/projects/queries";
import { whatWasChecked } from "./checked";

/** Sessions, notes and the working tree change on their own; the Changes page polls every 8 s, this list less often. */
const POLL_MS = 20_000;

export function useAttention(projectId: string) {
  return useQuery({ queryKey: ["projects", projectId, "attention"], queryFn: () => api.attention(projectId), refetchInterval: POLL_MS, placeholderData: (previous) => previous });
}

const TONE = {
  danger: { label: "Failed", className: "text-danger", dot: "bg-danger", ring: "shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-danger)_25%,transparent)]" },
  warn: { label: "Worth a look", className: "text-signal", dot: "bg-signal", ring: "shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-signal)_25%,transparent)]" },
} as const;

/** Dismissing asks why: the reasons are kept as feedback on the list. */
const DISMISS_CHOICES: { reason: AttentionDismissReason; label: string }[] = [
  { reason: "handled", label: "I've dealt with it" },
  { reason: "not_useful", label: "Not useful" },
  { reason: "wrong", label: "This is wrong" },
];
const REASON_LABEL: Record<AttentionDismissReason, string> = { handled: "Dealt with", not_useful: "Not useful", wrong: "Marked wrong" };

/**
 * Overview: what needs the developer, gathered from the other pages. Each finding is a card: the first reads first
 * (larger, with its explanation, evidence and the way to deal with it); the others are shorter, their evidence one
 * click away. Nothing waiting is one quiet band that says what was checked.
 */
export function AttentionSection({ project }: { project: Project }) {
  const q = useAttention(project.id);
  const git = useProjectGit(project.id);
  const said = whatWasChecked(git.isError ? "failed" : git.data);
  const items = q.data?.items ?? [];
  const unavailable = q.data?.unavailable ?? [];
  const dismissed = q.data?.dismissed ?? [];
  const [showDismissed, setShowDismissed] = useState(false);

  return (
    <section aria-labelledby="attention-heading" className="min-w-0">
      <div className="flex items-baseline gap-2.5">
        <h2 id="attention-heading" className="text-section font-bold">
          Needs you
        </h2>
        {items.length > 0 ? <span className="text-meta text-faint">{plural(items.length, "finding")}</span> : null}
        {dismissed.length > 0 ? (
          <button type="button" className={cn(QUIET_BUTTON, "ml-auto font-medium text-accent hover:text-accent-strong")} aria-expanded={showDismissed} onClick={() => setShowDismissed((s) => !s)}>
            {showDismissed ? "Hide dismissed" : `Show dismissed (${dismissed.length})`}
          </button>
        ) : null}
      </div>
      <div className="mt-3 space-y-2.5">
        {q.isPending ? (
          <div aria-busy="true" aria-label="Checking what needs attention" className="space-y-2">
            <LoadingNote>Checking what needs your attention…</LoadingNote>
            <Skeleton className="h-28 w-full rounded-panel" />
          </div>
        ) : q.isError ? (
          <div className="flex flex-wrap items-center gap-3 rounded-r-row border-l-2 border-danger bg-danger-soft px-4 py-3 text-ui text-fg">
            <p>Couldn't load what needs your attention.</p>
            <Button size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
              Try again
            </Button>
          </div>
        ) : (
          <>
            {items.length > 0 ? (
              <ul data-attention="items" className="space-y-2.5">
                {items.map((it, i) => (
                  <Finding key={`${it.kind}.${i}`} item={it} projectId={project.id} lead={i === 0} />
                ))}
              </ul>
            ) : unavailable.length === 0 ? (
              <div className="rounded-r-row border-l-2 border-accent bg-accent-soft px-4 py-3 text-ui">
                <p className="font-semibold text-fg">{dismissed.length > 0 ? "Nothing new needs your attention." : "Nothing needs your attention."}</p>
                <p className="mt-0.5 text-muted">{said.checked}</p>
              </div>
            ) : null}
            {said.git ? (
              <p
                className={cn(
                  "text-meta",
                  said.git.kind === "unavailable" ? "rounded-r-row border-l-2 border-signal bg-signal-soft px-4 py-2.5 text-fg" : "px-1 text-muted",
                )}
              >
                {said.git.text}
              </p>
            ) : null}
            {unavailable.length > 0 ? (
              <p className="rounded-r-row border-l-2 border-signal bg-signal-soft px-4 py-2.5 text-meta text-fg">Couldn't check: {unavailable.join(", ")}. Items from there may be missing.</p>
            ) : null}
            {showDismissed && dismissed.length > 0 ? <DismissedList dismissed={dismissed} projectId={project.id} /> : null}
          </>
        )}
      </div>
    </section>
  );
}

/** The tone in words beside its dot, so colour is never the only sign; when it happened on the right. */
function ToneLine({ item }: { item: AttentionItem }) {
  const tone = TONE[item.tone];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta">
      <span className={cn("inline-flex items-center gap-2 text-ui font-semibold", tone.className)}>
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", tone.dot, tone.ring)} />
        {tone.label}
      </span>
      {item.at ? <span className="ml-auto text-faint">{timeAgo(item.at)}</span> : null}
    </div>
  );
}

function Evidence({ item }: { item: AttentionItem }) {
  if (item.evidence.length === 0) return null;
  return (
    <ul className="mt-2.5 space-y-1 text-meta">
      {item.evidence.map((e, i) => (
        <li key={i} className="flex min-w-0 items-center gap-2 text-muted">
          <span aria-hidden className="size-1 shrink-0 rounded-full bg-edge" />
          {e.to ? (
            <Link to={e.to} className="truncate text-fg/90 underline decoration-line-strong underline-offset-2 transition-colors hover:text-accent hover:decoration-accent">
              {e.text}
            </Link>
          ) : (
            <span className="truncate">{e.text}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Suggested notes get their own rows with Read and Verify; anything else keeps its evidence links. */
function Details({ item, projectId }: { item: AttentionItem; projectId: string }) {
  return item.kind === "unreviewed_notes" ? <SuggestedNoteRows projectId={projectId} fallback={<Evidence item={item} />} /> : <Evidence item={item} />;
}

/** One finding. The lead shows everything; the others keep their evidence behind Details. */
function Finding({ item, projectId, lead }: { item: AttentionItem; projectId: string; lead: boolean }) {
  const [open, setOpen] = useState(false);
  // the lead is explained in full; the others read as a title and their actions, so several fit beside the map
  const shown = lead || open;
  return (
    <li className={cn("rounded-panel bg-panel shadow-panel", lead ? "px-[18px] py-4" : "px-[18px] py-3", lead && item.tone === "danger" && "ring-1 ring-inset ring-danger/30")}>
      <ToneLine item={item} />
      <h3 className={cn("font-bold text-fg [overflow-wrap:anywhere]", lead ? "mt-2 text-lead" : "mt-1.5 text-section")}>{item.title}</h3>
      {item.reopened ? <p className="mt-1 text-meta text-faint">Back: its evidence changed since you dismissed it {timeAgo(item.reopened.dismissedAt)}.</p> : null}
      {shown ? (
        <>
          <p className={cn("mt-1.5 leading-relaxed text-muted", lead ? "text-body" : "text-ui")}>{item.detail}</p>
          <Details item={item} projectId={projectId} />
        </>
      ) : null}
      <div className={cn("flex flex-wrap items-center gap-2", lead ? "mt-3.5" : "mt-2.5")}>
        <Link to={item.action.to} className={buttonStyles({ variant: lead ? "primary" : "secondary", size: lead ? "md" : "sm" })}>
          {item.action.label}
        </Link>
        {lead ? null : (
          <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "Hide details" : "Details"}
          </Button>
        )}
        <DismissButton item={item} projectId={projectId} size={lead ? "md" : "sm"} />
      </div>
    </li>
  );
}

const QUIET_BUTTON = "rounded-control text-meta underline-offset-2 transition-colors hover:underline disabled:opacity-50";

function useRefreshAttention(projectId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["projects", projectId, "attention"] });
}

/** "Dismiss" with a short menu of reasons. Escape or a click elsewhere closes it; the choice is sent at once. */
function DismissButton({ item, projectId, size }: { item: AttentionItem; projectId: string; size: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const refresh = useRefreshAttention(projectId);
  const dismiss = useMutation({ mutationFn: (reason: AttentionDismissReason) => api.dismissAttention(projectId, { kind: item.kind, fingerprint: item.fingerprint, reason }), onSettled: refresh });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onPointer = (e: PointerEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    // the first reason takes focus, so the menu can be used from the keyboard straight away
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <Button variant="ghost" size={size} aria-haspopup="menu" aria-expanded={open} aria-label={`Dismiss: ${item.title}`} onClick={() => setOpen((o) => !o)} disabled={dismiss.isPending}>
        Dismiss
        <ChevronDown aria-hidden className="size-3.5" />
      </Button>
      {open ? (
        <div role="menu" aria-label="Why dismiss it?" className="absolute left-0 z-20 mt-1.5 w-60 rounded-panel bg-raised p-1 shadow-pop animate-[fade-in_120ms_ease-out]">
          <p aria-hidden className="px-2.5 pb-1 pt-1.5 text-meta text-faint">
            Why dismiss it?
          </p>
          {DISMISS_CHOICES.map((c) => (
            <button
              key={c.reason}
              type="button"
              role="menuitem"
              className="block w-full rounded-control px-2.5 py-2 text-left text-ui text-fg hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"
              onClick={() => {
                setOpen(false);
                dismiss.mutate(c.reason);
              }}
            >
              {c.label}
            </button>
          ))}
          <p className="px-2.5 pb-1.5 pt-1 text-meta text-faint">It comes back if its evidence changes.</p>
        </div>
      ) : null}
      {dismiss.isError ? (
        <p role="alert" className="mt-1 max-w-64 text-meta text-danger">
          {dismiss.error.message}
        </p>
      ) : null}
    </div>
  );
}

/** What the developer dismissed and why, so a shorter list is never mistaken for a clean one. Each can be restored. */
function DismissedList({ dismissed, projectId }: { dismissed: DismissedAttention[]; projectId: string }) {
  return (
    <ul aria-label="Dismissed" className="divide-y divide-line rounded-row bg-surface px-3.5">
      {dismissed.map((d) => (
        <DismissedRow key={d.kind} item={d} projectId={projectId} />
      ))}
    </ul>
  );
}

function DismissedRow({ item, projectId }: { item: DismissedAttention; projectId: string }) {
  const refresh = useRefreshAttention(projectId);
  const restore = useMutation({ mutationFn: (kind: AttentionKind) => api.restoreAttention(projectId, kind), onSettled: refresh });
  return (
    <li className="flex items-center gap-4 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui font-semibold text-fg">{item.title}</span>
        <span className="block text-meta text-faint">
          {REASON_LABEL[item.reason]}, dismissed {timeAgo(item.dismissedAt)}. It comes back if its evidence changes.
        </span>
        {restore.isError ? (
          <span role="alert" className="block text-meta text-danger">
            {restore.error.message}
          </span>
        ) : null}
      </span>
      <Button size="sm" aria-label={`Restore: ${item.title}`} onClick={() => restore.mutate(item.kind)} disabled={restore.isPending}>
        Restore
      </Button>
    </li>
  );
}

const SHOWN_NOTES = 5;

/**
 * The notes waiting for review, each with Read and Verify: the same set the Memory page's review filter lists, and
 * the same verify call its detail pane makes. Until they load (or if they can't), the item's evidence links show.
 */
export function SuggestedNoteRows({ projectId, fallback }: { projectId: string; fallback: ReactNode }) {
  const list = useMemories(projectId, { verified: false });
  // The attention count leaves archived notes out; so do the rows.
  const notes = (list.data ?? []).filter((m) => m.status !== "archived");
  if (notes.length === 0) return <>{fallback}</>;
  const more = notes.length - SHOWN_NOTES;
  return (
    <div className="mt-4 max-w-[760px]">
      <ul aria-label="Suggested notes" className="divide-y divide-line border-y border-line">
        {notes.slice(0, SHOWN_NOTES).map((m) => (
          <NoteRow key={m.id} note={m} projectId={projectId} />
        ))}
      </ul>
      {more > 0 ? (
        <Link to="/memory?review=1" className="mt-3 inline-block text-ui font-medium text-accent underline-offset-2 hover:underline">
          and {more} more
        </Link>
      ) : null}
    </div>
  );
}

function NoteRow({ note, projectId }: { note: Memory; projectId: string }) {
  const qc = useQueryClient();
  const update = useUpdateMemory(projectId);
  const verify = () => {
    // Chained on the promise, not a per-call onSuccess: the row unmounts as soon as the note leaves the list.
    update.mutateAsync({ id: note.id, patch: { verified: true } }).then(
      () => qc.invalidateQueries({ queryKey: ["projects", projectId, "attention"] }),
      // The failure is shown under the row from update.error; nothing else to do.
      () => undefined,
    );
  };
  return (
    <li className="py-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3">
        <span className="min-w-0">
          <span className="block truncate text-body font-semibold text-fg">{note.title}</span>
          <span className="block text-meta text-faint">
            {CATEGORY_META[note.category].label}, suggested {timeAgo(note.createdAt)}
          </span>
        </span>
        <Link to={`/memory?m=${note.id}`} className={buttonStyles({ variant: "secondary", size: "sm" })}>
          Read
        </Link>
        <Button variant="signal" size="sm" onClick={verify} disabled={update.isPending}>
          Verify
        </Button>
      </div>
      {update.isError ? (
        <p role="alert" className="mt-1.5 text-meta text-danger">
          {update.error.message}
        </p>
      ) : null}
    </li>
  );
}
