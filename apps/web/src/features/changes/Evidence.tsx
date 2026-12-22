import { useState, type KeyboardEvent } from "react";
import { ChevronRight } from "lucide-react";
import type { ChangeAnalysis, RiskAssessment } from "@buddy/shared";
import { OriginTag } from "@/features/codebase/FileInspector";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";

/** The evidence column: why the score is what it is, which tests to run and what was seen of them, and the blind spots. */
export function Evidence({ c }: { c: ChangeAnalysis }) {
  return (
    <div className="space-y-9">
      {c.risk ? <WhyPoints risk={c.risk} /> : null}
      <TestsWorthRunning c={c} />
      {c.risk && c.risk.uncertainty.length > 0 ? (
        <section aria-labelledby="unseen-heading">
          <h2 id="unseen-heading" className="text-section font-bold">
            What Buddy couldn't see
          </h2>
          <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-meta leading-relaxed text-muted marker:text-faint">
            {c.risk.uncertainty.map((u) => (
              <li key={u}>{u}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {c.analysisCompletedAt ? <p className="text-meta text-faint">Dependencies and related tests are from the code analysis made {timeAgo(c.analysisCompletedAt)}.</p> : null}
    </div>
  );
}

/** Every rule with its points and its own limit; a row opens the evidence behind it, and Escape closes it again. */
function WhyPoints({ risk }: { risk: RiskAssessment }) {
  const [open, setOpen] = useState<string | null>(null);
  const scored = risk.factors.filter((f) => f.points > 0).sort((a, b) => b.points - a.points);
  const quiet = risk.factors.filter((f) => f.points === 0);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && open !== null) {
      e.stopPropagation();
      setOpen(null);
    }
  };
  return (
    <section aria-labelledby="why-heading" onKeyDown={onKeyDown}>
      <h2 id="why-heading" className="text-section font-bold">
        Why {risk.score} points
      </h2>
      {scored.length === 0 ? <p className="mt-1.5 text-meta text-muted">None of the rules found anything that needs attention.</p> : null}
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {[...scored, ...quiet].map((f) => {
          const expanded = open === f.id;
          return (
            <li key={f.id}>
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`factor-${f.id}`}
                onClick={() => setOpen(expanded ? null : f.id)}
                className="grid w-full grid-cols-[0.875rem_minmax(0,1fr)_auto] items-baseline gap-x-2 py-2.5 text-left transition-colors duration-[120ms] hover:text-fg"
              >
                <ChevronRight aria-hidden className={cn("size-3.5 self-center text-faint transition-transform duration-[120ms]", expanded && "rotate-90")} />
                <span className={cn("text-ui", f.points > 0 ? "text-fg" : "text-muted")}>{f.label}</span>
                <span className={cn("font-mono text-meta tabular-nums", f.points > 0 ? "font-semibold text-fg" : "text-faint")}>
                  {f.points} / {f.max}
                </span>
              </button>
              {expanded ? (
                <div id={`factor-${f.id}`} className="pb-3 pl-[1.375rem]">
                  {f.evidence.length === 0 ? (
                    <p className="text-meta text-muted">Checked; it didn't apply to this change.</p>
                  ) : (
                    <ul className="space-y-1">
                      {f.evidence.map((e) => (
                        <li key={e} className="break-words font-mono text-meta leading-snug text-muted">
                          {e}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TestsWorthRunning({ c }: { c: ChangeAnalysis }) {
  const unread = c.changed.filter((f) => !f.analyzed && f.status !== "deleted" && !f.isTest).length;
  return (
    <section aria-labelledby="tests-heading">
      <h2 id="tests-heading" className="text-section font-bold">
        Tests worth running
      </h2>
      {c.relatedTests.length === 0 ? (
        <p className="mt-1.5 text-meta text-muted">
          Buddy found no test related to the changed files.
          {unread > 0 ? " Files whose imports weren't read can't be matched to tests." : ""}
        </p>
      ) : (
        <ul className="mt-2 space-y-2.5">
          {c.relatedTests.map((t) => (
            <li key={`${t.path}.${t.forFile}`}>
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 break-words font-mono text-meta text-fg">{t.path}</span>
                <OriginTag origin={t.origin} />
              </span>
              <span className="block text-meta text-faint">
                for {t.forFile}: {t.reason}
              </span>
            </li>
          ))}
        </ul>
      )}
      <TestEvidence evidence={c.testEvidence} />
    </section>
  );
}

/** What recorded agent sessions show about test commands since the newest change: seen, never proof. */
function TestEvidence({ evidence }: { evidence: ChangeAnalysis["testEvidence"] }) {
  if (!evidence.changedAt) return null;
  let text: string;
  let tone = "text-muted";
  const when = evidence.lastAt ? ` ${timeAgo(evidence.lastAt)}` : "";
  if (!evidence.testRunObserved) text = "No command that looked like a test run has been recorded since the latest change.";
  else if (evidence.lastResult === "passed") {
    text = `A command that looked like a test run passed${when}, after the latest change.`;
    tone = "text-ok";
  } else if (evidence.lastResult === "failed") {
    text = `A command that looked like a test run failed${when}, after the latest change.`;
    tone = "text-danger";
  } else text = "A command that looked like a test run was recorded after the latest change, but the agent doesn't report whether it passed.";
  return <p className={cn("mt-3 text-meta", tone)}>{text}</p>;
}
