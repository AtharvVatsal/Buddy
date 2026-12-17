import { AlertTriangle, FileText, GitCommitHorizontal, GitMerge, Milestone, StickyNote } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Claim, EvidenceRef, Insight, MilestoneCandidate } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { CATEGORY_LABELS } from "./HistorySettings";
import { useCommit, useDocAt, useReviewInsight } from "./queries";

const LABELS: Record<Claim["label"], { text: string; help: string; tone: string }> = {
  documented: { text: "Documented", help: "Stated in a commit message, doc or note it cites.", tone: "border-teal/40 text-teal" },
  observed: { text: "Observed", help: "Visible in the commits, files or shape of the history it cites.", tone: "border-accent/40 text-accent-strong" },
  inferred: { text: "Inferred", help: "A conclusion drawn from two or more pieces of evidence.", tone: "border-warn/40 text-warn" },
  hypothetical: { text: "Hypothetical", help: "A possibility, not something the evidence shows.", tone: "border-line-strong text-muted" },
};

const CONFIDENCE: Record<Claim["confidence"], string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

function evidenceName(ref: EvidenceRef, milestones: MilestoneCandidate[]): string {
  switch (ref.type) {
    case "commit":
      return `commit ${ref.sha.slice(0, 7)}`;
    case "file":
    case "doc":
      return ref.path;
    case "note":
      return "note";
    case "milestone": {
      const m = milestones.find((x) => x.id === ref.nodeId);
      return m ? `milestone #${m.index}` : "milestone";
    }
    case "branch_line":
      return "branch line";
  }
}

const ICONS = { commit: GitCommitHorizontal, file: FileText, doc: FileText, note: StickyNote, milestone: Milestone, branch_line: GitMerge } as const;

/** An answer or explanation as stored: its claims, what it couldn't tell, what Buddy dropped, and your review. */
export function InsightView({ projectId, insight, milestones }: { projectId: string; insight: Insight; milestones: MilestoneCandidate[] }) {
  const [opened, setOpened] = useState<EvidenceRef | null>(null);
  const c = insight.context;
  return (
    <div className="space-y-4">
      {insight.stale ? (
        <p className="flex gap-2 rounded-control border border-warn/30 bg-warn-soft px-3 py-2 text-[13px] text-warn">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>Out of date: {insight.stale}</span>
        </p>
      ) : null}

      {insight.claims.length === 0 ? (
        <p className="text-sm text-muted">No claim held up against its evidence, so nothing is stated here.</p>
      ) : (
        <ol className="space-y-3">
          {insight.claims.map((claim, i) => (
            <li key={i} className="rounded-panel border border-line bg-surface px-4 py-3">
              <p className="text-sm leading-relaxed">{claim.text}</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
                <span title={LABELS[claim.label].help} className={cn("rounded-full border px-2 py-0.5", LABELS[claim.label].tone)}>
                  {LABELS[claim.label].text}
                </span>
                {claim.validation === "downgraded" ? (
                  <span title="The model labelled it differently, but its evidence didn't support that, so Buddy lowered it." className="rounded-full border border-warn/40 px-2 py-0.5 text-warn">
                    Lowered by Buddy
                  </span>
                ) : null}
                <span className="text-muted">{`${CONFIDENCE[claim.confidence]}: ${claim.confidenceReason}`}</span>
              </div>
              {claim.alternativeTo ? <p className="mt-1.5 text-[12px] text-muted">{`An alternative to: ${claim.alternativeTo}`}</p> : null}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {claim.evidence.map((ref, k) => {
                  const Icon = ICONS[ref.type];
                  const name = evidenceName(ref, milestones);
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-label={`Open ${name}`}
                      onClick={() => setOpened(ref)}
                      className="inline-flex max-w-full items-center gap-1 rounded-control border border-line-strong bg-raised px-2 py-0.5 font-mono text-[11px] text-muted transition-colors hover:border-faint hover:text-fg"
                    >
                      <Icon className="size-3 shrink-0" />
                      <span className="truncate">{name}</span>
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ol>
      )}

      {insight.cannotTell.length > 0 ? (
        <div>
          <h4 className="text-[13px] font-medium">What the evidence doesn't establish</h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13px] text-muted">
            {insight.cannotTell.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {insight.dropped.length > 0 ? (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-muted hover:text-fg">{`${plural(insight.dropped.length, "claim")} dropped by Buddy`}</summary>
          <ul className="mt-1.5 space-y-1 pl-4">
            {insight.dropped.map((d, i) => (
              <li key={i}>
                <span className="text-muted line-through decoration-faint">{d.text}</span> <span className="text-faint">— {d.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <p className="text-[12px] text-faint">A citation shows where to look; it doesn't prove the claim. Open the evidence to judge it.</p>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-[12px] text-faint">
        <span>
          {[
            insight.model,
            timeAgo(insight.createdAt),
            c ? `${(c.ms / 1000).toFixed(1)} s` : null,
            c ? contextText(c) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <Review projectId={projectId} insight={insight} />
      </div>

      <EvidencePanel projectId={projectId} evidence={opened} milestones={milestones} onClose={() => setOpened(null)} />
    </div>
  );
}

function contextText(c: NonNullable<Insight["context"]>): string {
  const parts = [`${plural(c.items, "piece")} of evidence sent`];
  if (c.leftOut > 0) parts.push(`${c.leftOut} left out for space`);
  if (c.withheld.length > 0) parts.push(`withheld by the project's rules: ${c.withheld.map((w) => CATEGORY_LABELS[w.category].toLowerCase()).join(", ")}`);
  if (c.excludedPaths > 0) parts.push(`${plural(c.excludedPaths, "excluded path")} kept out`);
  if (c.redactions > 0) parts.push(`${plural(c.redactions, "secret")} blanked out`);
  return `${parts.join(", ")} · ${c.local ? "on this computer" : "to a cloud model"}`;
}

function Review({ projectId, insight }: { projectId: string; insight: Insight }) {
  const review = useReviewInsight(projectId);
  const set = (status: Insight["reviewStatus"]) => review.mutate({ insightId: insight.id, status });
  if (insight.reviewStatus !== "unreviewed")
    return (
      <span className="flex items-center gap-2">
        <span className={insight.reviewStatus === "confirmed" ? "text-teal" : "text-danger"}>{insight.reviewStatus === "confirmed" ? "Confirmed by you" : "Rejected by you"}</span>
        <Button size="sm" variant="ghost" className="h-7 px-2" disabled={review.isPending} onClick={() => set("unreviewed")}>
          Undo
        </Button>
      </span>
    );
  return (
    <span className="flex items-center gap-1">
      <span className="mr-1">Not reviewed</span>
      <Button size="sm" variant="ghost" className="h-7 px-2" disabled={review.isPending} onClick={() => set("confirmed")}>
        Confirm
      </Button>
      <Button size="sm" variant="ghost" className="h-7 px-2" disabled={review.isPending} onClick={() => set("rejected")}>
        Reject
      </Button>
      {review.isError ? (
        <span role="alert" className="text-danger">
          Didn't save.
        </span>
      ) : null}
    </span>
  );
}

function EvidencePanel({ projectId, evidence, milestones, onClose }: { projectId: string; evidence: EvidenceRef | null; milestones: MilestoneCandidate[]; onClose: () => void }) {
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

function MilestoneEvidence({ m }: { m: MilestoneCandidate | null }) {
  if (!m)
    return (
      <DialogContent title="A milestone candidate">
        <p className="text-sm text-muted">It is no longer among the milestone candidates; the history was collected again since.</p>
      </DialogContent>
    );
  return (
    <DialogContent title={`Milestone candidate #${m.index}`} description={`${plural(m.commits, "commit")}${m.ongoing ? ", ongoing" : ""}`}>
      <p className="text-sm">
        From <span className="text-muted">{m.from.subject}</span>
      </p>
      <p className="mt-1 text-sm">
        To <span className="text-muted">{m.to.subject}</span>
      </p>
    </DialogContent>
  );
}
