import { Link } from "react-router-dom";
import type { EvidenceRef, MilestoneCandidate } from "@buddy/shared";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { plural, timeAgo } from "@/lib/format";
import { span } from "./dates";
import { useCommit, useDocAt } from "./queries";

/** What a piece of evidence is, opened: the commit, the doc as the answer saw it, a note, a milestone candidate. */
export function EvidenceDialog({ projectId, evidence, milestones, onClose }: { projectId: string; evidence: EvidenceRef | null; milestones: MilestoneCandidate[]; onClose: () => void }) {
  return (
    <Dialog open={evidence !== null} onOpenChange={(o) => (o ? null : onClose())}>
      {evidence?.type === "commit" ? <CommitEvidence projectId={projectId} sha={evidence.sha} /> : null}
      {evidence?.type === "doc" ? <DocEvidence projectId={projectId} path={evidence.path} blob={evidence.blobSha} /> : null}
      {evidence?.type === "note" ? (
        <DialogContent title="A note">
          <Link to={`/memory?m=${evidence.memoryId}`} className="text-sm text-accent-strong underline underline-offset-2">
            Open the note in Memory
          </Link>
        </DialogContent>
      ) : null}
      {evidence?.type === "milestone" ? <MilestoneEvidence m={milestones.find((x) => x.id === evidence.nodeId) ?? null} /> : null}
      {evidence?.type === "branch_line" || evidence?.type === "file" ? (
        <DialogContent title={evidence.type === "file" ? evidence.path : "A branch line"}>
          <p className="text-sm text-muted">{evidence.type === "file" ? "A file as a commit changed it." : "Work merged into the main branch, as the history shows it."}</p>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function CommitEvidence({ projectId, sha }: { projectId: string; sha: string }) {
  const q = useCommit(projectId, sha);
  const d = q.data;
  if (q.isError)
    return (
      <DialogContent title={`Commit ${sha.slice(0, 7)}`}>
        <p role="alert" className="text-sm text-danger">
          Couldn't load this commit. It may no longer be in the collected history.
        </p>
      </DialogContent>
    );
  if (!d)
    return (
      <DialogContent title={`Commit ${sha.slice(0, 7)}`}>
        <Skeleton aria-label="Loading the commit" className="h-24 w-full" />
      </DialogContent>
    );
  return (
    <DialogContent wide title={d.commit.subject} description={`${d.commit.person ?? "Unknown author"} · ${timeAgo(d.commit.authoredAt)} · ${sha.slice(0, 12)}`}>
      {!d.commit.reachable ? <p className="mb-3 text-[13px] text-warn">No branch or tag reaches this commit any more.</p> : null}
      {d.commit.body ? <p className="whitespace-pre-wrap text-sm leading-relaxed">{d.commit.body}</p> : <p className="text-sm text-muted">The message has no body.</p>}
      <h4 className="mt-4 text-[13px] font-medium">{`Files (${d.files.length})`}</h4>
      <ul className="mt-1 max-h-48 overflow-y-auto font-mono text-[12px] text-muted">
        {d.files.map((f) => (
          <li key={f.path} className="truncate py-0.5">
            {f.path}
          </li>
        ))}
      </ul>
    </DialogContent>
  );
}

function DocEvidence({ projectId, path, blob }: { projectId: string; path: string; blob: string }) {
  const q = useDocAt(projectId, path, blob);
  const d = q.data;
  return (
    <DialogContent wide title={path} description={d && !d.current ? "This doc has changed since; this is the text the answer saw." : undefined}>
      {q.isError ? (
        <p role="alert" className="text-sm text-danger">
          Couldn't read this version of the doc.
        </p>
      ) : !d ? (
        <Skeleton aria-label="Loading the doc" className="h-40 w-full" />
      ) : (
        <>
          <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap rounded-control border border-line bg-canvas p-3 font-mono text-[12px] leading-relaxed">{d.text}</pre>
          {d.truncated ? <p className="mt-2 text-[12px] text-faint">Long doc: the rest is in the repository.</p> : null}
        </>
      )}
    </DialogContent>
  );
}

/** Only for a milestone that is no longer collected: a current one is shown on the timeline instead. */
function MilestoneEvidence({ m }: { m: MilestoneCandidate | null }) {
  if (!m)
    return (
      <DialogContent title="A milestone candidate">
        <p className="text-sm text-muted">It is no longer among the milestone candidates; the history was collected again since.</p>
      </DialogContent>
    );
  return (
    <DialogContent title={`Milestone candidate #${m.index}`} description={`${span(m.startedAt, m.ongoing ? null : m.endedAt)}, ${plural(m.commits, "commit")}`}>
      <p className="text-sm">
        From <span className="text-muted">{m.from.subject}</span>
      </p>
      <p className="mt-1 text-sm">
        To <span className="text-muted">{m.to.subject}</span>
      </p>
    </DialogContent>
  );
}
