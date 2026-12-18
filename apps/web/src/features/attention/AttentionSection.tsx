import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CheckCircle2, CircleAlert } from "lucide-react";
import { Link } from "react-router-dom";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AttentionDismissReason, AttentionItem, AttentionKind, DismissedAttention, Memory, Project } from "@buddy/shared";
import { Button, buttonStyles } from "@/components/ui/button";
import { LEAD_TITLE } from "@/components/ui/lead";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { CATEGORY_META } from "@/features/memory/meta";
import { useMemories, useUpdateMemory } from "@/features/memory/queries";

/** Sessions, notes and the working tree change on their own; the Changes page polls every 8 s, this list less often. */
const POLL_MS = 20_000;

export function useAttention(projectId: string) {
  return useQuery({ queryKey: ["projects", projectId, "attention"], queryFn: () => api.attention(projectId), refetchInterval: POLL_MS, placeholderData: (previous) => previous });
}

const TONE = {
  danger: { label: "Failed", className: "text-danger", mark: "border-danger/30 bg-danger-soft text-danger", dot: "bg-danger", icon: CircleAlert },
  warn: { label: "Worth a look", className: "text-signal", mark: "border-signal/25 bg-signal-soft text-signal", dot: "bg-signal", icon: AlertTriangle },
} as const;

/** Dismissing asks why: the reasons are kept as feedback on the list. */
const DISMISS_CHOICES: { reason: AttentionDismissReason; label: string }[] = [
  { reason: "handled", label: "I've dealt with it" },
  { reason: "not_useful", label: "Not useful" },
  { reason: "wrong", label: "This is wrong" },
];
const REASON_LABEL: Record<AttentionDismissReason, string> = { handled: "Dealt with", not_useful: "Not useful", wrong: "Marked wrong" };

/**
 * Overview: one list of what needs the developer, gathered from the other pages, in one panel. The first item reads
 * first (larger, with its explanation); the rest are rows. Nothing waiting is one quiet line.
 */
export function AttentionSection({ project }: { project: Project }) {
  const q = useAttention(project.id);
  const items = q.data?.items ?? [];
  const unavailable = q.data?.unavailable ?? [];
  const dismissed = q.data?.dismissed ?? [];
  const first = items[0];

  return (
    <section aria-labelledby="attention-heading" className="min-w-0 rounded-panel border border-line bg-surface shadow-panel">
      <div className="flex items-center gap-2.5 border-b border-line px-5 py-3 lg:px-6">
        <span aria-hidden className={cn("size-2 rounded-full", first ? TONE[first.tone].dot : q.isSuccess && unavailable.length === 0 ? "bg-ok" : "bg-faint")} />
        <h2 id="attention-heading" className="text-section font-semibold">
          Needs your attention{items.length > 0 ? ` (${items.length})` : ""}
        </h2>
      </div>
      <div className="px-5 py-1 lg:px-6">
        {q.isPending ? (
          <div aria-busy="true" aria-label="Checking what needs attention" className="space-y-2 py-4">
            <LoadingNote>Checking what needs your attention…</LoadingNote>
            <Skeleton className="h-12 w-full max-w-2xl" />
          </div>
        ) : q.isError ? (
          <div className="flex items-center gap-3 py-4 text-ui text-muted">
            <p>Couldn't load what needs your attention.</p>
            <Button size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
              Try again
            </Button>
          </div>
        ) : (
          <>
            {first ? (
              <ul data-attention="items" className="divide-y divide-line">
                <LeadRow item={first} projectId={project.id} />
                {items.slice(1).map((it, i) => (
                  <Row key={`${it.kind}.${i + 1}`} item={it} projectId={project.id} />
                ))}
              </ul>
            ) : unavailable.length === 0 ? (
              <p className="flex items-start gap-2.5 py-4 text-ui text-muted">
                <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" />
                <span>
                  <span className="text-fg">{dismissed.length > 0 ? "Nothing new needs your attention." : "Nothing needs your attention."}</span> Buddy checked recorded test runs, sensitive files, uncommitted changes, notes awaiting review and notes about missing files.
                </span>
              </p>
            ) : null}
            {unavailable.length > 0 ? <p className="border-t border-line py-3 text-meta text-signal">Couldn't check: {unavailable.join(", ")}. Items from there may be missing.</p> : null}
            {dismissed.length > 0 ? <DismissedList dismissed={dismissed} projectId={project.id} /> : null}
          </>
        )}
      </div>
    </section>
  );
}

/** Tone in words as well as colour, and when it happened. */
function ToneLine({ item }: { item: AttentionItem }) {
  const tone = TONE[item.tone];
  const Icon = tone.icon;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta">
      <span className={cn("inline-flex items-center gap-1.5", tone.className)}>
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {tone.label}
      </span>
      {item.at ? <span className="text-faint">{timeAgo(item.at)}</span> : null}
      {item.reopened ? <span className="text-faint">Back: its evidence changed since you dismissed it {timeAgo(item.reopened.dismissedAt)}</span> : null}
    </span>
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

/** The tone as a mark beside the item: its icon in its colour. The word is in the tone line. */
function ToneMark({ item, large }: { item: AttentionItem; large?: boolean }) {
  const tone = TONE[item.tone];
  const Icon = tone.icon;
  return (
    <span aria-hidden className={cn("hidden shrink-0 place-items-center rounded-panel border sm:grid", tone.mark, large ? "size-10" : "size-8")}>
      <Icon className={large ? "size-[18px]" : "size-4"} strokeWidth={2} />
    </span>
  );
}

function LeadRow({ item, projectId }: { item: AttentionItem; projectId: string }) {
  return (
    <li className="flex gap-4 py-5">
      <ToneMark item={item} large />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h3 className={LEAD_TITLE}>{item.title}</h3>
            <p className="mt-1.5">
              <ToneLine item={item} />
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <DismissButton item={item} projectId={projectId} />
            <Link to={item.action.to} className={buttonStyles({ variant: "secondary", size: "md" })}>
              {item.action.label}
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          </div>
        </div>
        <p className="mt-2.5 max-w-[72ch] text-ui leading-relaxed text-muted">{item.detail}</p>
        <Details item={item} projectId={projectId} />
      </div>
    </li>
  );
}

function Row({ item, projectId }: { item: AttentionItem; projectId: string }) {
  return (
    <li className="flex gap-4 py-4">
      <ToneMark item={item} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h3 className="text-[15px] font-semibold">{item.title}</h3>
          <ToneLine item={item} />
        </div>
        <p className="mt-1 text-ui text-muted">{item.detail}</p>
        <Details item={item} projectId={projectId} />
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5 self-start">
        <Link to={item.action.to} className="inline-flex items-center gap-1 text-ui font-medium text-accent underline-offset-2 hover:underline">
          {item.action.label}
        </Link>
        <DismissButton item={item} projectId={projectId} />
      </div>
    </li>
  );
}

const QUIET_BUTTON = "rounded-control text-meta text-faint underline-offset-2 transition-colors hover:text-fg hover:underline disabled:opacity-50";

function useRefreshAttention(projectId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["projects", projectId, "attention"] });
}

/** "Dismiss" with a short menu of reasons. Escape or a click elsewhere closes it; the choice is sent at once. */
function DismissButton({ item, projectId }: { item: AttentionItem; projectId: string }) {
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
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button type="button" className={QUIET_BUTTON} aria-haspopup="menu" aria-expanded={open} aria-label={`Dismiss: ${item.title}`} onClick={() => setOpen((o) => !o)} disabled={dismiss.isPending}>
        Dismiss
      </button>
      {open ? (
        <div role="menu" aria-label="Why dismiss it?" className="absolute right-0 z-20 mt-1.5 min-w-48 rounded-panel border border-line-strong bg-raised p-1 shadow-pop animate-[fade-in_120ms_ease-out]">
          {DISMISS_CHOICES.map((c) => (
            <button
              key={c.reason}
              type="button"
              role="menuitem"
              className="block w-full rounded-control px-3 py-1.5 text-left text-meta text-fg hover:bg-hover focus-visible:bg-hover"
              onClick={() => {
                setOpen(false);
                dismiss.mutate(c.reason);
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      ) : null}
      {dismiss.isError ? (
        <p role="alert" className="mt-1 max-w-64 text-right text-meta text-danger">
          {dismiss.error.message}
        </p>
      ) : null}
    </div>
  );
}

/** What the developer dismissed and why, so a shorter list is never mistaken for a clean one. Each can be restored. */
function DismissedList({ dismissed, projectId }: { dismissed: DismissedAttention[]; projectId: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="border-t border-line py-3">
      <button type="button" className={QUIET_BUTTON} aria-expanded={shown} onClick={() => setShown((s) => !s)}>
        {shown ? "Hide dismissed" : `Show dismissed (${dismissed.length})`}
      </button>
      {shown ? (
        <ul aria-label="Dismissed" className="mt-2 divide-y divide-line">
          {dismissed.map((d) => (
            <DismissedRow key={d.kind} item={d} projectId={projectId} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function DismissedRow({ item, projectId }: { item: DismissedAttention; projectId: string }) {
  const refresh = useRefreshAttention(projectId);
  const restore = useMutation({ mutationFn: (kind: AttentionKind) => api.restoreAttention(projectId, kind), onSettled: refresh });
  return (
    <li className="flex items-baseline gap-4 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui text-muted">{item.title}</span>
        <span className="block text-meta text-faint">
          {REASON_LABEL[item.reason]}, dismissed {timeAgo(item.dismissedAt)}. It comes back if its evidence changes.
        </span>
        {restore.isError ? (
          <span role="alert" className="block text-meta text-danger">
            {restore.error.message}
          </span>
        ) : null}
      </span>
      <button type="button" className={QUIET_BUTTON} aria-label={`Restore: ${item.title}`} onClick={() => restore.mutate(item.kind)} disabled={restore.isPending}>
        Restore
      </button>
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
      <ul aria-label="Suggested notes" className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-canvas/40">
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
    <li className="px-4 py-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3">
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold text-fg">{note.title}</span>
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
