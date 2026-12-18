import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, CircleAlert } from "lucide-react";
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import type { AttentionItem, Memory, Project } from "@buddy/shared";
import { Button } from "@/components/ui/button";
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
  danger: { label: "Failed", className: "text-danger", icon: CircleAlert },
  warn: { label: "Worth a look", className: "text-signal", icon: AlertTriangle },
} as const;

/** Overview: one list of what needs the developer, gathered from the other pages. The first item leads, set large. */
export function AttentionSection({ project }: { project: Project }) {
  const q = useAttention(project.id);
  const items = q.data?.items ?? [];
  const unavailable = q.data?.unavailable ?? [];
  const first = items[0];

  return (
    <section aria-labelledby="attention-heading" className="min-w-0">
      <h2
        id="attention-heading"
        className={cn(first ? "text-[14px] font-bold" : "text-[15px] font-semibold tracking-tight", first && TONE[first.tone].className)}
      >
        Needs your attention{items.length > 0 ? ` (${items.length})` : ""}
      </h2>
      <div className={first ? "mt-2.5" : "mt-4"}>
        {q.isPending ? (
          <div aria-busy="true" aria-label="Checking what needs attention" className="space-y-2">
            <LoadingNote>Checking what needs your attention…</LoadingNote>
            <Skeleton className="h-12 w-full max-w-2xl" />
          </div>
        ) : q.isError ? (
          <div className="flex items-center gap-3 text-sm text-muted">
            <p>Couldn't load what needs your attention.</p>
            <Button size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
              Try again
            </Button>
          </div>
        ) : (
          <>
            {first ? (
              <ul data-attention="items">
                <LeadRow item={first} projectId={project.id} />
                {items.slice(1).map((it, i) => (
                  <Row key={`${it.kind}.${i + 1}`} item={it} projectId={project.id} />
                ))}
              </ul>
            ) : unavailable.length === 0 ? (
              <p className="flex items-start gap-2 text-sm text-muted">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
                <span>
                  <span className="text-fg">Nothing needs your attention.</span> Buddy checked recorded test runs, sensitive files, uncommitted changes, notes awaiting review and notes about missing files.
                </span>
              </p>
            ) : null}
            {unavailable.length > 0 ? <p className="mt-2 text-[13px] text-signal">Couldn't check: {unavailable.join(", ")}. Items from there may be missing.</p> : null}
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
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
      <span className={cn("inline-flex items-center gap-1.5", tone.className)}>
        <Icon aria-hidden className="size-3.5 shrink-0" />
        {tone.label}
      </span>
      {item.at ? <span className="text-faint">{timeAgo(item.at)}</span> : null}
    </span>
  );
}

function Evidence({ item }: { item: AttentionItem }) {
  if (item.evidence.length === 0) return null;
  return (
    <ul className="mt-2 space-y-0.5 text-[13.5px]">
      {item.evidence.map((e, i) => (
        <li key={i} className="min-w-0 truncate text-muted">
          {e.to ? (
            <Link to={e.to} className="underline-offset-2 transition-colors hover:text-fg hover:underline">
              {e.text}
            </Link>
          ) : (
            e.text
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

function LeadRow({ item, projectId }: { item: AttentionItem; projectId: string }) {
  return (
    <li className="pb-10">
      <h3 className={LEAD_TITLE}>{item.title}</h3>
      <p className="mt-4">
        <ToneLine item={item} />
      </p>
      <p className="mt-2 max-w-[64ch] text-[15px] text-muted">{item.detail}</p>
      <Details item={item} projectId={projectId} />
      <Link
        to={item.action.to}
        className="mt-5 inline-flex h-9 items-center rounded-control border border-line-strong px-4 text-[15px] font-medium text-fg transition-colors hover:border-faint hover:bg-raised"
      >
        {item.action.label}
      </Link>
    </li>
  );
}

function Row({ item, projectId }: { item: AttentionItem; projectId: string }) {
  return (
    <li className="flex max-w-[960px] gap-4 border-t border-line py-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="text-[15px] font-semibold">{item.title}</span>
          <ToneLine item={item} />
        </div>
        <p className="mt-0.5 text-[14px] text-muted">{item.detail}</p>
        <Details item={item} projectId={projectId} />
      </div>
      <Link to={item.action.to} className="shrink-0 self-start text-[14px] font-medium text-fg underline decoration-faint underline-offset-2 hover:decoration-fg">
        {item.action.label}
      </Link>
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
    <div className="mt-6 max-w-[760px]">
      <ul aria-label="Suggested notes" className="border-t border-line">
        {notes.slice(0, SHOWN_NOTES).map((m) => (
          <NoteRow key={m.id} note={m} projectId={projectId} />
        ))}
      </ul>
      {more > 0 ? (
        <Link to="/memory?review=1" className="mt-3 inline-block text-[14px] text-fg underline decoration-faint underline-offset-2 hover:decoration-fg">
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
    <li className="border-b border-line py-3.5">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3">
        <span className="min-w-0">
          <span className="block truncate text-[17px] font-semibold text-fg">{note.title}</span>
          <span className="block text-[13.5px] text-faint">
            {CATEGORY_META[note.category].label}, suggested {timeAgo(note.createdAt)}
          </span>
        </span>
        <Link
          to={`/memory?m=${note.id}`}
          className="inline-flex h-8 items-center rounded-control border border-line-strong px-3 text-[13.5px] font-medium text-fg transition-colors hover:border-faint hover:bg-raised"
        >
          Read
        </Link>
        <Button variant="signal" size="sm" onClick={verify} disabled={update.isPending}>
          Verify
        </Button>
      </div>
      {update.isError ? (
        <p role="alert" className="mt-1.5 text-[13px] text-danger">
          {update.error.message}
        </p>
      ) : null}
    </li>
  );
}
