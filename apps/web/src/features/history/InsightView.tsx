import { AlertTriangle, FileText, GitCommitHorizontal, GitMerge, Milestone, Sigma, StickyNote } from "lucide-react";
import { useState } from "react";
import type { Claim, CommitRef, EvidenceRef, Insight, MilestoneCandidate } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { day, span } from "./dates";
import { EvidenceDialog, FACT_NAMES } from "./Evidence";
import { CATEGORY_LABELS } from "./HistorySettings";
import { useCommitRefs, useReviewInsight } from "./queries";

/** The label's edge and dot use its hue; the words stay in text colours. */
const LABELS: Record<Claim["label"], { text: string; help: string; edge: string; dot: string }> = {
  documented: { text: "Documented", help: "Stated in a commit message, doc or note it cites.", edge: "border-ok", dot: "bg-ok" },
  observed: { text: "Observed", help: "Visible in the commits, files or shape of the history it cites.", edge: "border-fg", dot: "bg-fg" },
  inferred: { text: "Inferred", help: "A conclusion drawn from two or more pieces of evidence.", edge: "border-signal", dot: "bg-signal" },
  hypothetical: { text: "Hypothetical", help: "A possibility, not something the evidence shows.", edge: "border-line-strong", dot: "bg-faint" },
};

const CONFIDENCE: Record<Claim["confidence"], string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };
const SHOWN_EVIDENCE = 3;
const ICONS = { commit: GitCommitHorizontal, file: FileText, doc: FileText, note: StickyNote, milestone: Milestone, branch_line: GitMerge, fact: Sigma } as const;

const cites = (claim: Claim, milestoneId: string | null) => milestoneId !== null && claim.evidence.some((e) => e.type === "milestone" && e.nodeId === milestoneId);

/**
 * An answer or explanation as stored: its claims, what it couldn't tell, what Buddy dropped, and your review.
 * A cited milestone candidate is shown on the timeline (`onMilestone`) rather than in a dialog.
 */
export function InsightView({
  projectId,
  insight,
  milestones,
  selectedMilestone = null,
  onMilestone,
}: {
  projectId: string;
  insight: Insight;
  milestones: MilestoneCandidate[];
  selectedMilestone?: string | null;
  onMilestone?: (id: string) => void;
}) {
  const [opened, setOpened] = useState<EvidenceRef | null>(null);
  const refs = useCommitRefs(
    projectId,
    insight.claims.flatMap((c) => c.evidence.flatMap((e) => (e.type === "commit" ? [e.sha] : []))),
  );
  const commits = new Map((refs.data ?? []).map((r) => [r.sha, r]));
  const open = (ref: EvidenceRef) => {
    if (ref.type === "milestone" && onMilestone && milestones.some((m) => m.id === ref.nodeId)) onMilestone(ref.nodeId);
    else setOpened(ref);
  };
  const c = insight.context;
  return (
    <div className="space-y-5">
      {insight.stale ? (
        <p className="flex gap-2 rounded-control border border-signal/30 bg-signal-soft px-3 py-2 text-meta text-signal">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>Out of date: {insight.stale}</span>
        </p>
      ) : null}

      {insight.claims.length === 0 ? (
        <p className="text-ui text-muted">No claim held up against its evidence, so nothing is stated here.</p>
      ) : (
        <ol className="space-y-4">
          {insight.claims.map((claim, i) => (
            <ClaimItem key={i} claim={claim} milestones={milestones} commits={commits} highlighted={cites(claim, selectedMilestone)} onOpen={open} />
          ))}
        </ol>
      )}

      {insight.cannotTell.length > 0 ? (
        <div>
          <h4 className="text-meta font-medium">What the evidence doesn't establish</h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-meta text-muted">
            {insight.cannotTell.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {insight.dropped.length > 0 ? (
        <details className="text-meta">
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

      <div className="space-y-2 border-t border-line pt-3 text-micro text-faint">
        <p>{[insight.model, timeAgo(insight.createdAt), c ? `${(c.ms / 1000).toFixed(1)} s` : null, c ? contextText(c) : null].filter(Boolean).join(" · ")}</p>
        <Review projectId={projectId} insight={insight} />
      </div>

      <EvidenceDialog projectId={projectId} evidence={opened} milestones={milestones} onClose={() => setOpened(null)} />
    </div>
  );
}

function ClaimItem({
  claim,
  milestones,
  commits,
  highlighted,
  onOpen,
}: {
  claim: Claim;
  milestones: MilestoneCandidate[];
  commits: Map<string, CommitRef>;
  highlighted: boolean;
  onOpen: (ref: EvidenceRef) => void;
}) {
  const [all, setAll] = useState(false);
  const label = LABELS[claim.label];
  const shown = all ? claim.evidence : claim.evidence.slice(0, SHOWN_EVIDENCE);
  return (
    <li className={cn("border-l-2 py-0.5 pl-3 transition-colors", label.edge, highlighted && "rounded-r-control bg-accent-soft")}>
      <p className="text-ui leading-relaxed">{claim.text}</p>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-micro">
        <span title={label.help} className="inline-flex items-center gap-1.5 font-medium">
          <span aria-hidden className={cn("size-1.5 rounded-full", label.dot)} />
          {label.text}
        </span>
        {claim.validation === "downgraded" ? (
          <span title="The model labelled it more firmly or more confidently than the evidence it cites supports, so Buddy lowered it." className="text-signal">
            Lowered by Buddy
          </span>
        ) : null}
        {claim.validation === "relabelled" ? (
          <span title="The model gave it a label that doesn't fit the kind of evidence it cites, so Buddy changed the label to match." className="text-muted">
            Relabelled by Buddy
          </span>
        ) : null}
        <span className="text-muted">{CONFIDENCE[claim.confidence]}</span>
      </p>
      <p className="mt-0.5 text-micro leading-relaxed text-muted">{claim.confidenceReason}</p>
      {claim.alternativeTo ? <p className="mt-1 text-micro text-muted">{`An alternative to: ${claim.alternativeTo}`}</p> : null}
      {claim.evidence.length > 0 ? (
        <ul className="mt-2 space-y-0.5">
          {shown.map((ref, k) => (
            <li key={k}>
              <EvidenceRow evidence={ref} milestones={milestones} commits={commits} onOpen={onOpen} />
            </li>
          ))}
          {claim.evidence.length > SHOWN_EVIDENCE && !all ? (
            <li>
              <button type="button" onClick={() => setAll(true)} className="ml-5 text-micro text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">
                {`Show ${claim.evidence.length - SHOWN_EVIDENCE} more`}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

function EvidenceRow({ evidence, milestones, commits, onOpen }: { evidence: EvidenceRef; milestones: MilestoneCandidate[]; commits: Map<string, CommitRef>; onOpen: (ref: EvidenceRef) => void }) {
  const Icon = ICONS[evidence.type];
  const base = "flex w-full min-w-0 items-baseline gap-1.5 rounded-control px-1 py-0.5 text-left text-micro text-muted transition-colors hover:bg-raised hover:text-fg";
  const icon = <Icon aria-hidden className="size-3 shrink-0 translate-y-0.5" />;
  if (evidence.type === "commit") {
    const ref = commits.get(evidence.sha);
    return (
      <button type="button" onClick={() => onOpen(evidence)} className={base}>
        {icon}
        {ref ? <span className="truncate text-fg/90">{ref.subject}</span> : <span className="truncate">{`commit ${evidence.sha.slice(0, 7)}`}</span>}
        {ref ? <span className="shrink-0 font-mono text-[11px] text-faint">{`${evidence.sha.slice(0, 7)} · ${day(ref.authoredAt)}`}</span> : null}
      </button>
    );
  }
  if (evidence.type === "milestone") {
    const m = milestones.find((x) => x.id === evidence.nodeId);
    const name = m ? `Milestone candidate #${m.index}, ${span(m.startedAt, m.ongoing ? null : m.endedAt)}` : "A milestone candidate";
    return (
      <button type="button" onClick={() => onOpen(evidence)} className={base} aria-label={name}>
        {icon}
        <span className="truncate">{name}</span>
      </button>
    );
  }
  const name =
    evidence.type === "doc" || evidence.type === "file"
      ? evidence.path
      : evidence.type === "note"
        ? "A note in Memory"
        : evidence.type === "fact"
          ? FACT_NAMES[evidence.name]
          : "A branch line";
  return (
    <button type="button" onClick={() => onOpen(evidence)} className={base}>
      {icon}
      <span className={cn("truncate", (evidence.type === "doc" || evidence.type === "file") && "font-mono text-[11px]")}>{name}</span>
    </button>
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
      <p className="flex items-center gap-2">
        <span className={insight.reviewStatus === "confirmed" ? "text-ok" : "text-danger"}>{insight.reviewStatus === "confirmed" ? "Confirmed by you" : "Rejected by you"}</span>
        <Button size="sm" variant="ghost" className="h-7 px-2" disabled={review.isPending} onClick={() => set("unreviewed")}>
          Undo
        </Button>
      </p>
    );
  return (
    <p className="flex flex-wrap items-center gap-1">
      <span className="mr-1">Not reviewed by you yet.</span>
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
    </p>
  );
}
