import { CircleAlert } from "lucide-react";
import type { RiskAssessment } from "@buddy/shared";
import { cn } from "@/lib/cn";
import { limitsTotal, ZONES } from "./investigation";

const LEVEL: Record<RiskAssessment["level"], { label: string; text: string; fill: string; band: string }> = {
  low: { label: "Low attention", text: "text-ok", fill: "bg-ok", band: "border-line-strong bg-surface" },
  moderate: { label: "Moderate attention", text: "text-signal", fill: "bg-signal", band: "border-signal bg-surface" },
  high: { label: "High attention", text: "text-danger", fill: "bg-danger", band: "border-danger bg-danger-soft" },
};

/**
 * The attention indicator, exactly as the server scores it: the level in words, the score on the 0–100 scale with
 * its zones, and the sentence that it is not a probability. The reasons are in the evidence column beside it.
 */
export function AttentionBand({ risk }: { risk: RiskAssessment }) {
  const level = LEVEL[risk.level];
  const total = limitsTotal(risk);
  return (
    <section aria-labelledby="attention-heading" className={cn("rounded-r-panel border-l-2 px-5 py-4 sm:px-6", level.band)}>
      {risk.level === "high" ? (
        <p className="mb-1.5 flex items-center gap-2 text-meta font-semibold text-danger">
          <CircleAlert aria-hidden className="size-4" strokeWidth={2} />
          Needs your attention
        </p>
      ) : null}
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 id="attention-heading" className="text-lead font-semibold text-fg">
          {level.label}
        </h2>
        <p className="tabular-nums text-ui text-muted">
          <span className="text-section font-bold text-fg">{risk.score}</span> of 100
        </p>
      </div>

      <div
        role="meter"
        aria-label="Attention score"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={risk.score}
        aria-valuetext={`${risk.score} of 100, ${risk.level}. Low is below 25, moderate 25 to 54, high 55 and up.`}
        className="relative mt-3 max-w-[40rem]"
      >
        <div className="flex gap-[3px]">
          {ZONES.map((z) => (
            <div key={z.zone} className="h-2 overflow-hidden rounded-full bg-line" style={{ width: `${z.to - z.from}%` }}>
              <div className={cn("h-full rounded-full", level.fill)} style={{ width: `${Math.max(0, Math.min(100, ((risk.score - z.from) / (z.to - z.from)) * 100))}%` }} />
            </div>
          ))}
        </div>
        <span aria-hidden className="absolute -top-1 h-4 w-[2px] -translate-x-1/2 rounded-full bg-fg" style={{ left: `${risk.score}%` }} />
        <div aria-hidden className="mt-1.5 flex gap-[3px] text-meta">
          {ZONES.map((z) => (
            <span key={z.zone} className={cn(z.zone === risk.level ? cn("font-semibold", level.text) : "text-faint")} style={{ width: `${z.to - z.from}%` }}>
              {z.word}
            </span>
          ))}
        </div>
      </div>

      <p className="mt-3 max-w-[72ch] text-meta leading-relaxed text-muted">
        {risk.note} Each rule adds points up to its own limit; the limits add up to {total}
        {total > 100 ? ", and the score stops at 100, so one loud rule can't be hidden by quiet ones." : "."}
      </p>
    </section>
  );
}
