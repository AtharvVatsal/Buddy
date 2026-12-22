import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { formatNumber } from "@/lib/format";
import { useBriefingPreview } from "./queries";

/**
 * The briefing Buddy's hook hands an agent when a session starts, exactly as the server composes it. Shown on the
 * Overview (About) and on the Memory page (What agents get).
 */
export function BriefingPreview({ projectId }: { projectId: string }) {
  const { data, isPending, isError } = useBriefingPreview(projectId, true);
  if (isPending)
    return (
      <div className="space-y-2">
        <LoadingNote>Loading the briefing…</LoadingNote>
        <Skeleton aria-label="Loading the briefing" className="h-40 w-full" />
      </div>
    );
  if (isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        Couldn't load the briefing. Check that Buddy is running.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {!data.enabled ? (
        <p role="status" className="rounded-control border border-signal/30 bg-signal-soft px-3 py-2 text-meta text-signal">
          Briefings are switched off in Settings, so agents get nothing at session start. This is what they would get.
        </p>
      ) : null}
      {data.text === null ? (
        <p className="text-sm leading-relaxed text-muted">Nothing to send yet. Write a description, or add restrictions or pinned notes on the Memory page.</p>
      ) : (
        <>
          <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-control border border-line bg-canvas p-3.5 font-mono text-micro leading-relaxed text-fg">{data.text}</pre>
          <p className="text-meta leading-relaxed text-faint">
            {formatNumber(data.text.length)} characters. Checked with Claude Code; Codex documents the same mechanism but Buddy hasn't yet seen it work there.
          </p>
        </>
      )}
    </div>
  );
}
