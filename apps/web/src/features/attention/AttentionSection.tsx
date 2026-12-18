import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, CircleAlert } from "lucide-react";
import { Link } from "react-router-dom";
import type { AttentionItem, Project } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";

/** Sessions, notes and the working tree change on their own; the Changes page polls every 8 s, this list less often. */
const POLL_MS = 20_000;

export function useAttention(projectId: string) {
  return useQuery({ queryKey: ["projects", projectId, "attention"], queryFn: () => api.attention(projectId), refetchInterval: POLL_MS, placeholderData: (previous) => previous });
}

const TONE = {
  danger: { label: "Failed", className: "text-danger", icon: CircleAlert },
  warn: { label: "Worth a look", className: "text-signal", icon: AlertTriangle },
} as const;

/** Overview: one list of what needs the developer, gathered from the other pages. */
export function AttentionSection({ project }: { project: Project }) {
  const q = useAttention(project.id);
  const items = q.data?.items ?? [];
  const unavailable = q.data?.unavailable ?? [];

  return (
    <section aria-labelledby="attention-heading" className="min-w-0">
      <h2 id="attention-heading" className="text-[15px] font-semibold tracking-tight">
        Needs your attention{items.length > 0 ? ` (${items.length})` : ""}
      </h2>
      <div className="mt-4">
        {q.isPending ? (
          <div aria-busy="true" aria-label="Checking what needs attention" className="space-y-2">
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
            {items.length > 0 ? (
              <ul data-attention="items" className="divide-y divide-line/60 rounded-panel border border-line">
                {items.map((it, i) => (
                  <Row key={`${it.kind}.${i}`} item={it} />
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

function Row({ item }: { item: AttentionItem }) {
  const tone = TONE[item.tone];
  const Icon = tone.icon;
  return (
    <li className="flex gap-3 px-4 py-3">
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone.className)} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="text-sm font-medium">{item.title}</span>
          <span className={cn("text-[12px]", tone.className)}>{tone.label}</span>
          {item.at ? <span className="text-[12px] text-faint">{timeAgo(item.at)}</span> : null}
        </div>
        <p className="mt-0.5 text-[13px] text-muted">{item.detail}</p>
        {item.evidence.length > 0 ? (
          <ul className="mt-1.5 space-y-0.5 text-[13px]">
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
        ) : null}
      </div>
      <Link to={item.action.to} className="shrink-0 self-start text-[13px] font-medium text-fg underline decoration-faint hover:decoration-fg underline-offset-2">
        {item.action.label}
      </Link>
    </li>
  );
}
