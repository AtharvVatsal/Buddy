import { useQueries } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { DOC_SUGGESTION_SOURCE, type Memory, type SessionSummary } from "@buddy/shared";
import { Link } from "react-router-dom";
import { sessionKeys, useSessions } from "@/features/sessions/queries";
import { agentName } from "@/features/sessions/SessionViews";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { COMMITS, delivery, files, origin, review, sessionCandidates, type Line } from "./provenance";

type SourceSession = { state: "none" } | { state: "looking" } | { state: "found"; session: SessionSummary } | { state: "unmatched" };

/**
 * The recorded session an agent's suggestion came from. The note stores the agent's own session id, which the
 * session list doesn't carry; each session's detail lists the notes the server matched to it on that id. So the
 * page reads the details of the few sessions running when the note was written and links only on a match.
 */
function useSourceSession(projectId: string, m: Memory): SourceSession {
  const sessions = useSessions(projectId, 100);
  const wanted = m.sourceAgent !== null && m.sourceAgent !== DOC_SUGGESTION_SOURCE && m.sourceSession !== null;
  const candidates = useMemo(() => (wanted ? sessionCandidates(sessions.data?.sessions ?? [], m) : []), [wanted, sessions.data, m]);
  const details = useQueries({
    queries: candidates.map((s) => ({ queryKey: sessionKeys.one(projectId, s.id), queryFn: () => api.session(projectId, s.id), retry: false })),
  });
  if (!wanted) return { state: "none" };
  if (sessions.isPending || details.some((d) => d.isPending)) return { state: "looking" };
  const at = candidates.findIndex((_, i) => details[i]?.data?.suggestedMemories.some((x) => x.id === m.id));
  return at === -1 ? { state: "unmatched" } : { state: "found", session: candidates[at]! };
}

const LINK = "font-medium text-accent underline-offset-2 hover:underline";

/**
 * A note's provenance as a ledger in the margin: where it came from, its review, its last change, how it reaches
 * agents, its files and its commits. Each line is a stored fact or the server's rule; what Buddy doesn't record is
 * named as such.
 */
export function Provenance({ projectId, memory: m, indexed, onCheckFiles }: { projectId: string; memory: Memory; indexed: boolean; onCheckFiles: (files: string[]) => void }) {
  const source = useSourceSession(projectId, m);
  const from = origin(m);
  const given = delivery(m);
  const checkable = m.verified && m.status !== "archived" && m.relatedFiles.length > 0;
  const sessionText: ReactNode =
    source.state === "found" ? (
      <>
        {" "}
        During a {agentName(source.session.agent)} session that started {timeAgo(source.session.startedAt)}.{" "}
        <Link to={`/sessions?s=${source.session.id}`} className={LINK}>
          Open the session
        </Link>
      </>
    ) : source.state === "unmatched" ? (
      " No session Buddy recorded before then lists it: it may have been deleted, or run while Buddy wasn't watching."
    ) : source.state === "looking" ? (
      " Looking for its session…"
    ) : m.sourceAgent !== null && m.sourceAgent !== DOC_SUGGESTION_SOURCE ? (
      " The agent didn't say which session."
    ) : null;

  return (
    <aside aria-label="Where it came from" className="min-w-0">
      {/* beside the note from 1180px the margin explains itself; under it, it needs a heading to read as the note's */}
      <h4 aria-hidden className="mb-3 text-meta font-semibold text-faint roomy:hidden">
        Where it came from
      </h4>
      <ol className="grid gap-x-8 gap-y-4 sm:grid-cols-2 roomy:block roomy:space-y-4">
        <Item line={from} extra={sessionText} />
        {/* a suggestion's review is the block in the note itself */}
        {m.verified ? <Item line={review(m)} /> : null}
        {m.updatedAt !== m.createdAt ? <Item line={{ title: "Edited since", detail: `Last changed ${timeAgo(m.updatedAt)}.` }} /> : null}
        <Item
          line={given}
          extra={
            checkable ? (
              <>
                {" "}
                <button type="button" onClick={() => onCheckFiles(m.relatedFiles)} className={cn(LINK, "text-left")}>
                  See what an agent working on {m.relatedFiles.length === 1 ? "its file" : "its files"} gets
                </button>
              </>
            ) : null
          }
        />
        <Item line={files(m, indexed)} />
        <Item line={COMMITS} />
      </ol>
    </aside>
  );
}

function Item({ line, extra }: { line: Line; extra?: ReactNode }) {
  return (
    <li className={cn("border-l-2 pl-3.5", line.tone === "signal" ? "border-signal" : line.tone === "quiet" ? "border-line" : "border-accent/60")}>
      <p className={cn("text-ui font-semibold", line.tone === "signal" ? "text-signal" : line.tone === "quiet" ? "text-muted" : "text-fg")}>{line.title}</p>
      <p className="mt-0.5 text-meta leading-relaxed text-muted">
        {line.detail}
        {extra}
      </p>
    </li>
  );
}
