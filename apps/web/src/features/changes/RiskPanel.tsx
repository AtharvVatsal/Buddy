import type { RiskAssessment } from "@buddy/shared";
import { CircleAlert } from "lucide-react";
import { LEAD_TITLE } from "@/components/ui/lead";
import { cn } from "@/lib/cn";

const LEVEL: Record<RiskAssessment["level"], { label: string; text: string; bar: string }> = {
  low: { label: "Low attention", text: "text-ok", bar: "bg-ok" },
  moderate: { label: "Moderate attention", text: "text-signal", bar: "bg-signal" },
  high: { label: "High attention", text: "text-danger", bar: "bg-danger" },
};

/**
 * The attention indicator. The number is never alone: every point is listed with the files or counts that
 * caused it, what was checked and found nothing is one click away, and what Buddy could not see is stated.
 */
export function RiskPanel({ risk }: { risk: RiskAssessment }) {
  const level = LEVEL[risk.level];
  const fired = risk.factors.filter((f) => f.points > 0);
  const quiet = risk.factors.filter((f) => f.points === 0);
  // A high level is the screen's lead: a tinted panel, the level in the lead type under the attention label.
  const lead = risk.level === "high";

  return (
    <section aria-labelledby="risk-heading" className={cn("rounded-r-panel border-l-2 py-5 pl-5 pr-5 sm:pl-6", lead ? "border-danger bg-danger-soft" : "border-line-strong bg-surface")}>
      {lead ? (
        <p className="flex items-center gap-2 text-meta font-semibold text-danger">
          <CircleAlert aria-hidden className="size-4" strokeWidth={2} />
          Needs your attention
        </p>
      ) : null}
      <div className="grid gap-x-12 gap-y-5 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-2", lead && "mt-2")}>
            <h2 id="risk-heading" className={lead ? LEAD_TITLE : cn("text-lead font-semibold", level.text)}>
              {level.label}
            </h2>
            <p className="tabular-nums text-ui text-muted">
              <span className="text-[22px] font-semibold leading-none text-fg">{risk.score}</span> of 100
            </p>
          </div>
          <div
            role="meter"
            aria-label="Attention score"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={risk.score}
            aria-valuetext={`${risk.score} of 100, ${level.label.toLowerCase()}`}
            className="mt-3 h-2 overflow-hidden rounded-full bg-line"
          >
            <div className={cn("h-full rounded-full", level.bar)} style={{ width: `${risk.score}%` }} />
          </div>
          <p className="mt-3 max-w-[72ch] text-ui leading-relaxed text-muted">{risk.note}</p>
        </div>

        <div className="min-w-0 xl:border-l xl:border-line xl:pl-10">
          <h3 className="text-meta font-semibold text-fg">Why</h3>
          {fired.length === 0 ? (
            <p className="mt-1.5 text-ui text-muted">None of the rules found anything that needs attention.</p>
          ) : (
            <ul className="mt-2 space-y-3">
              {fired.map((f) => (
                <li key={f.id} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-x-2">
                  <span className="text-right font-mono text-meta tabular-nums text-fg">+{f.points}</span>
                  <div>
                    <p className="text-ui">{f.label}</p>
                    <ul className="mt-0.5 space-y-0.5">
                      {f.evidence.map((e) => (
                        <li key={e} className="break-words font-mono text-micro leading-snug text-muted">
                          {e}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {quiet.length > 0 ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-meta text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">Checked, nothing found ({quiet.length})</summary>
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-meta text-muted">
                {quiet.map((f) => (
                  <li key={f.id}>{f.label}</li>
                ))}
              </ul>
            </details>
          ) : null}

          {risk.uncertainty.length > 0 ? (
            <div className="mt-4">
              <h3 className="text-meta font-semibold text-fg">What Buddy couldn't see</h3>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-meta leading-relaxed text-muted">
                {risk.uncertainty.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
