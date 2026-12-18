import { useState } from "react";
import type { HistoryActivity, MilestoneCandidate } from "@buddy/shared";
import { cn } from "@/lib/cn";
import { formatNumber, plural } from "@/lib/format";
import { bucketName, bucketStart, day, position, span } from "./dates";

const UNIT_WORD = { day: "day", week: "week", month: "month" } as const;
const TABLE_HEAD = { day: "Day", week: "Week starting", month: "Month" } as const;
/** A band narrower than this share of the chart has no room for its "#N". */
const LABEL_ROOM = 0.035;

/**
 * Commits over the project's whole life, one bar per bucket, with the milestone candidates as bands under the
 * axis. One series in the series hue: no legend; the busiest bucket is named; the counts are also a table.
 */
export function ActivityChart({
  activity,
  milestones,
  asOf,
  selected,
  onSelect,
}: {
  activity: HistoryActivity;
  milestones: MilestoneCandidate[];
  asOf: string;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const { counts, unit } = activity;
  if (counts.length === 0 || !activity.from) return <p className="text-sm text-muted">No commit a branch or tag reaches, so there's nothing to draw.</p>;

  const max = Math.max(...counts);
  const peak = counts.indexOf(max);
  const n = counts.length;
  const sel = milestones.find((m) => m.id === selected) ?? null;
  const inSel = (i: number) => {
    if (!sel) return true;
    const a = position(activity, sel.startedAt) * n;
    const b = position(activity, sel.ongoing ? asOf : sel.endedAt) * n;
    return i + 1 > a && i < Math.max(b, a + 1);
  };
  const summary = `Commits per ${UNIT_WORD[unit]} from ${bucketName(activity, 0)} to ${bucketName(activity, n - 1)}. Busiest: ${bucketName(activity, peak)}, ${plural(max, "commit")}.`;
  const ticks = [0, 0.25, 0.5, 0.75].map((f) => Math.round(f * (n - 1))).filter((v, i, all) => all.indexOf(v) === i);

  return (
    <figure className="space-y-2">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[12px]">
        <span className="font-medium text-fg">{`Commits per ${UNIT_WORD[unit]}`}</span>
        <span className="text-muted">{`Busiest: ${bucketName(activity, peak)}, ${plural(max, "commit")}`}</span>
      </figcaption>

      <div className="relative">
        <span aria-hidden className="absolute -top-0.5 left-0 font-mono text-[10px] text-faint">
          {formatNumber(max)}
        </span>
        <div role="img" aria-label={summary} className="relative ml-8 flex h-28 items-end border-b border-line-strong" onMouseLeave={() => setHover(null)}>
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-t border-line" />
          {counts.map((c, i) => (
            <div key={i} className={cn("flex h-full flex-1 items-end", n <= 160 && "px-px")} onMouseEnter={() => setHover(i)}>
              <div
                className={cn("w-full rounded-t-[2px] transition-colors", c === 0 ? "" : inSel(i) ? (hover === i ? "bg-series-strong" : "bg-series") : "bg-series/25")}
                style={{ height: c === 0 ? 0 : `max(2px, ${(c / max) * 100}%)` }}
              />
            </div>
          ))}
          {hover !== null ? (
            <div
              aria-hidden
              className="pointer-events-none absolute -top-8 z-10 -translate-x-1/2 whitespace-nowrap rounded-control border border-line-strong bg-raised px-2 py-1 text-[11px] text-fg shadow-lg"
              style={{ left: `${((hover + 0.5) / n) * 100}%` }}
            >
              {`${bucketName(activity, hover)}: ${plural(counts[hover]!, "commit")}`}
            </div>
          ) : null}
        </div>

        <div className="relative ml-8 mt-1 h-6">
          {milestones.map((m) => {
            const left = position(activity, m.startedAt);
            const width = Math.max(position(activity, m.ongoing ? asOf : m.endedAt) - left, 0.006);
            const name = `Milestone candidate #${m.index}: ${span(m.startedAt, m.ongoing ? null : m.endedAt)}, ${plural(m.commits, "commit")}`;
            return (
              <button
                key={m.id}
                type="button"
                aria-label={name}
                title={name}
                aria-pressed={selected === m.id}
                onClick={() => onSelect(m.id)}
                className={cn(
                  "absolute inset-y-0 overflow-hidden rounded-[3px] border text-[10px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent",
                  selected === m.id ? "border-accent bg-accent-soft text-fg" : "border-line-strong bg-raised text-muted hover:border-faint hover:text-fg",
                )}
                style={{ left: `${left * 100}%`, width: `${width * 100}%` }}
              >
                {width >= LABEL_ROOM ? `#${m.index}` : null}
              </button>
            );
          })}
        </div>

        <div aria-hidden className="relative ml-8 mt-1 h-4 font-mono text-[10px] text-faint">
          {ticks.map((i) => (
            <span key={i} className="absolute whitespace-nowrap" style={{ left: `${(i / n) * 100}%` }}>
              {tickName(activity, i)}
            </span>
          ))}
          <span className="absolute right-0 whitespace-nowrap">{tickName(activity, n - 1)}</span>
        </div>
      </div>

      <details className="text-[12px] text-muted">
        <summary className="cursor-pointer hover:text-fg">{`Commits per ${UNIT_WORD[unit]} as a table`}</summary>
        <div className="mt-2 max-h-56 overflow-y-auto rounded-control border border-line">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-surface text-faint">
              <tr>
                <th className="px-3 py-1 font-medium">{TABLE_HEAD[unit]}</th>
                <th className="px-3 py-1 text-right font-medium">Commits</th>
              </tr>
            </thead>
            <tbody>
              {counts.flatMap((c, i) =>
                c === 0
                  ? []
                  : [
                      <tr key={i} className="border-t border-line/60">
                        <td className="px-3 py-0.5">{unit === "month" ? bucketName(activity, i) : day(bucketStart(activity, i), true)}</td>
                        <td className="px-3 py-0.5 text-right font-mono">{formatNumber(c)}</td>
                      </tr>,
                    ],
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-faint">{`${UNIT_WORD[unit][0]!.toUpperCase()}${UNIT_WORD[unit].slice(1)}s without commits aren't listed.`}</p>
      </details>
    </figure>
  );
}

/** Axis labels: the year for long histories, the month and year for months, the day for days and weeks. */
function tickName(a: HistoryActivity, i: number): string {
  const d = new Date(bucketStart(a, i));
  if (a.unit === "month") return a.counts.length > 72 ? String(d.getUTCFullYear()) : d.toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}
