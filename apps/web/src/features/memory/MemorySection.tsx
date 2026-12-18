import { ArrowRight, FileText, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import type { Project } from "@buddy/shared";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { buttonStyles } from "@/components/ui/button";
import { timeAgo } from "@/lib/format";
import { CategoryBadge } from "./CategoryBadge";
import { useMemories, useMemorySummary } from "./queries";

/** Overview teaser: real counts and the memories most worth seeing. */
export function MemorySection({ project }: { project: Project }) {
  const summary = useMemorySummary(project.id);
  const recent = useMemories(project.id, { status: "active", limit: 4 });

  const total = summary.data?.total ?? 0;
  const active = summary.data?.byStatus.active ?? 0;
  const outdated = summary.data?.byStatus.outdated ?? 0;

  return (
    <section aria-labelledby="memory-heading" className="min-w-0">
      <div className="flex items-center justify-between gap-4">
        <h2 id="memory-heading" className="text-section font-semibold">
          Memory
        </h2>
        {total > 0 ? (
          <Link to="/memory" className="inline-flex items-center gap-1 text-meta font-medium text-accent underline-offset-2 hover:underline">
            Open memory <ArrowRight className="size-3.5" />
          </Link>
        ) : null}
      </div>

      <div className="mt-4">
        {summary.isPending ? (
          <div aria-busy="true" className="space-y-2">
            <LoadingNote>Loading notes…</LoadingNote>
            <Skeleton className="h-16 w-full max-w-lg" />
          </div>
        ) : summary.isError ? (
          <p className="text-ui text-muted">Couldn't load this project's memories.</p>
        ) : total === 0 ? (
          <div>
            <p className="max-w-md text-ui leading-relaxed text-muted">
              Nothing remembered yet. Save the decisions and rules a new session would otherwise have to be told again.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/memory?new=1" className={buttonStyles({ variant: "secondary", size: "sm" })}>
                <Plus className="size-3.5" /> Add the first memory
              </Link>
              <Link to="/memory?suggest=docs" className={buttonStyles({ variant: "ghost", size: "sm" })}>
                <FileText className="size-3.5" /> Suggest notes from your docs
              </Link>
            </div>
          </div>
        ) : (
          <div>
            <p className="text-ui text-muted">
              <span className="font-semibold tabular-nums text-fg">{active}</span> active
              {outdated > 0 ? (
                <>
                  , <span className="font-medium tabular-nums text-signal">{outdated}</span> outdated
                </>
              ) : null}
              {summary.data!.pinned > 0 ? <>, {summary.data!.pinned} pinned</> : null}
            </p>
            {summary.data!.unreviewed > 0 ? (
              <p className="mt-2 text-ui">
                <Link to="/memory?review=1" className="inline-flex items-center gap-1.5 font-medium text-signal underline-offset-2 hover:underline">
                  <span aria-hidden className="size-1.5 rounded-full bg-signal" />
                  {summary.data!.unreviewed === 1 ? "1 suggested note needs" : `${summary.data!.unreviewed} suggested notes need`} your review
                </Link>
              </p>
            ) : null}
            {recent.data && recent.data.length > 0 ? (
              <ul className="-mx-2 mt-3 space-y-0.5">
                {recent.data.map((m) => (
                  <li key={m.id}>
                    <Link to={`/memory?m=${m.id}`} className="flex items-baseline justify-between gap-4 rounded-control px-2 py-2 transition-colors hover:bg-raised">
                      <span className="min-w-0">
                        <span className="block truncate text-ui font-medium">{m.title}</span>
                        <CategoryBadge category={m.category} />
                      </span>
                      <span className="shrink-0 text-micro text-faint">{timeAgo(m.updatedAt)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
