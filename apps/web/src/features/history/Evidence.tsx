import { Link } from "react-router-dom";
import type { EvidenceRef, HistoryFacts, MilestoneCandidate } from "@buddy/shared";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { formatNumber, plural, timeAgo } from "@/lib/format";
import { day, span } from "./dates";
import { useCommit, useDocAt, useFacts } from "./queries";

/** Git's change letters, in words. */
const CHANGE_KINDS: Record<string, string> = { A: "added", M: "modified", D: "deleted", R: "renamed", C: "copied", T: "type changed" };

/** How a reader knows each kind of count Buddy works out from the history. */
export const FACT_NAMES = { history: "Counts from the whole history", contributors: "People by commits" } as const;

/** What a piece of evidence is, opened: the commit, the doc as the answer saw it, a note, a milestone candidate. */
export function EvidenceDialog({ projectId, evidence, milestones, onClose }: { projectId: string; evidence: EvidenceRef | null; milestones: MilestoneCandidate[]; onClose: () => void }) {
  return (
    <Dialog open={evidence !== null} onOpenChange={(o) => (o ? null : onClose())}>
      {evidence?.type === "commit" ? <CommitEvidence projectId={projectId} sha={evidence.sha} /> : null}
      {evidence?.type === "doc" ? <DocEvidence projectId={projectId} path={evidence.path} blob={evidence.blobSha} /> : null}
      {evidence?.type === "note" ? (
        <DialogContent title="A note">
          <Link to={`/memory?m=${evidence.memoryId}`} className="text-ui text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg underline-offset-2">
            Open the note in Memory
          </Link>
        </DialogContent>
      ) : null}
      {evidence?.type === "fact" ? <FactEvidence projectId={projectId} name={evidence.name} /> : null}
      {evidence?.type === "milestone" ? <MilestoneEvidence m={milestones.find((x) => x.id === evidence.nodeId) ?? null} /> : null}
      {evidence?.type === "branch_line" || evidence?.type === "file" ? (
        <DialogContent title={evidence.type === "file" ? evidence.path : "A branch line"}>
          <p className="text-ui text-muted">{evidence.type === "file" ? "A file as a commit changed it." : "Work merged into the main branch, as the history shows it."}</p>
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
        <p role="alert" className="text-ui text-danger">
          Couldn't load this commit. It may no longer be in the collected history.
        </p>
      </DialogContent>
    );
  if (!d)
    return (
      <DialogContent title={`Commit ${sha.slice(0, 7)}`}>
        <div className="space-y-2">
          <LoadingNote>Loading the commit…</LoadingNote>
          <Skeleton aria-label="Loading the commit" className="h-24 w-full" />
        </div>
      </DialogContent>
    );
  return (
    <DialogContent wide title={d.commit.subject} description={`${d.commit.person ?? "Unknown author"} · ${day(d.commit.authoredAt)} (${timeAgo(d.commit.authoredAt)}) · ${sha.slice(0, 12)}`}>
      {!d.commit.reachable ? <p className="mb-3 text-meta text-signal">No branch or tag reaches this commit any more.</p> : null}
      {d.commit.isMerge ? <p className="mb-3 text-meta text-muted">{`A merge commit, with ${d.commit.parents.length} parents.`}</p> : null}
      {d.commit.body ? <p className="whitespace-pre-wrap text-ui leading-relaxed">{d.commit.body}</p> : <p className="text-ui text-muted">The message has no body.</p>}
      <h4 className="mt-4 text-meta font-medium">{`Files (${d.files.length})`}</h4>
      <ul className="mt-1 max-h-56 overflow-y-auto text-micro">
        {d.files.map((f) => (
          <li key={f.path} className="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)_auto] items-baseline gap-x-3 border-t border-line/60 py-1 first:border-t-0">
            <span className="text-faint">{CHANGE_KINDS[f.changeKind] ?? f.changeKind}</span>
            <span className="min-w-0">
              <span title={f.path} className="block truncate font-mono text-muted">
                {f.path}
              </span>
              {f.oldPath ? (
                <span className="block truncate text-faint">
                  from <span className="font-mono">{f.oldPath}</span>
                </span>
              ) : null}
            </span>
            {f.added === null && f.removed === null ? (
              <span title="Git gave no line counts, as for a binary file" className="text-faint">
                no lines
              </span>
            ) : (
              <span className="flex gap-1.5 font-mono tabular-nums">
                <span className="text-ok">{`+${formatNumber(f.added ?? 0)}`}</span>
                <span className="text-danger">{`−${formatNumber(f.removed ?? 0)}`}</span>
              </span>
            )}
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
        <p role="alert" className="text-ui text-danger">
          Couldn't read this version of the doc.
        </p>
      ) : !d ? (
        <div className="space-y-2">
          <LoadingNote>Loading the doc…</LoadingNote>
          <Skeleton aria-label="Loading the doc" className="h-40 w-full" />
        </div>
      ) : (
        <>
          <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap rounded-control border border-line bg-canvas p-3 font-mono text-micro leading-relaxed">{d.text}</pre>
          {d.truncated ? <p className="mt-2 text-micro text-faint">Long doc: the rest is in the repository.</p> : null}
        </>
      )}
    </DialogContent>
  );
}

/** The counts as collected now: the history may have grown since the answer cited them. */
function FactEvidence({ projectId, name }: { projectId: string; name: keyof typeof FACT_NAMES }) {
  const q = useFacts(projectId);
  return (
    <DialogContent title={FACT_NAMES[name]} description="Buddy counts these from the collected history (commits a branch or tag reaches). This is the history as collected now, which may have grown since the answer.">
      {q.isError ? (
        <p role="alert" className="text-ui text-danger">
          Couldn't work out the counts.
        </p>
      ) : !q.data ? (
        <div className="space-y-2">
          <LoadingNote>Loading the counts…</LoadingNote>
          <Skeleton aria-label="Loading the counts" className="h-24 w-full" />
        </div>
      ) : name === "history" ? (
        <HistoryCounts f={q.data} />
      ) : (
        <PeopleByCommits f={q.data} />
      )}
    </DialogContent>
  );
}

function HistoryCounts({ f }: { f: HistoryFacts }) {
  if (f.commits === 0 || !f.firstAt) return <p className="text-ui text-muted">No commit a branch or tag reaches.</p>;
  const lines = [
    `${plural(f.commits, "commit")} by ${plural(f.people, "person", "people")}${f.bots > 0 ? ` and ${plural(f.bots, "bot")}` : ""}, ${span(f.firstAt, f.lastAt)}.`,
    f.merges > 0 ? `${plural(f.merges, "merge commit")}: ${f.mergesByYear.map((y) => `${y.year}: ${formatNumber(y.merges)}`).join(", ")}.` : "No merge commits.",
    `${plural(f.branchCount, "branch", "branches")}: ${f.branches.join(", ")}${f.branchCount > f.branches.length ? `, and ${formatNumber(f.branchCount - f.branches.length)} more` : ""}.`,
    f.latestTag ? `${plural(f.tags, "tag")}, the latest ${f.latestTag.name} (${day(f.latestTag.at)}).` : "No tags.",
  ];
  return (
    <ul className="space-y-1.5 text-ui">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

function PeopleByCommits({ f }: { f: HistoryFacts }) {
  if (f.contributors.length === 0) return <p className="text-ui text-muted">No commit author is known.</p>;
  return (
    <>
      <table className="w-full text-left text-meta">
        <thead className="text-micro text-muted">
          <tr>
            <th className="py-1 font-normal">Person</th>
            <th className="py-1 text-right font-normal">Commits</th>
            <th className="py-1 pl-4 font-normal">First and last</th>
          </tr>
        </thead>
        <tbody>
          {f.contributors.map((c) => (
            <tr key={`${c.name}-${c.firstAt}`} className="border-t border-line">
              <td className="py-1">{`${c.name}${c.bot ? " (bot)" : ""}`}</td>
              <td className="py-1 text-right font-mono tabular-nums">{formatNumber(c.commits)}</td>
              <td className="py-1 pl-4 text-muted">{span(c.firstAt, c.lastAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {f.contributorsLeftOut > 0 ? <p className="mt-2 text-micro text-faint">{`And ${plural(f.contributorsLeftOut, "more person", "more people")}.`}</p> : null}
    </>
  );
}

/** Only for a milestone that is no longer collected: a current one is shown on the timeline instead. */
function MilestoneEvidence({ m }: { m: MilestoneCandidate | null }) {
  if (!m)
    return (
      <DialogContent title="A milestone candidate">
        <p className="text-ui text-muted">It is no longer among the milestone candidates; the history was collected again since.</p>
      </DialogContent>
    );
  return (
    <DialogContent title={`Milestone candidate #${m.index}`} description={`${span(m.startedAt, m.ongoing ? null : m.endedAt)}, ${plural(m.commits, "commit")}`}>
      <p className="text-ui">
        From <span className="text-muted">{m.from.subject}</span>
      </p>
      <p className="mt-1 text-ui">
        To <span className="text-muted">{m.to.subject}</span>
      </p>
    </DialogContent>
  );
}
