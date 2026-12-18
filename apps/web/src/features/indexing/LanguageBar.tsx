import type { LanguageStat } from "@buddy/shared";
import { formatNumber } from "@/lib/format";

const SERIES = ["var(--color-chart-1)", "var(--color-chart-2)", "var(--color-chart-3)", "var(--color-chart-4)", "var(--color-chart-5)"];
const OTHER = "var(--color-chart-other)";

export interface Slice {
  label: string;
  lines: number;
  files: number;
  color: string;
  share: number;
}

/** Top `max` languages by lines, with the rest folded into "Other". Shares sum to 1. */
export function toSlices(languages: LanguageStat[], max = SERIES.length): Slice[] {
  const total = languages.reduce((sum, l) => sum + l.lines, 0);
  if (total === 0) return [];
  const head = languages.slice(0, max).map((l, i) => ({ label: l.language, lines: l.lines, files: l.files, color: SERIES[i]!, share: l.lines / total }));
  const rest = languages.slice(max);
  if (rest.length === 0) return head;
  const lines = rest.reduce((s, l) => s + l.lines, 0);
  const files = rest.reduce((s, l) => s + l.files, 0);
  return [...head, { label: `Other (${rest.length})`, lines, files, color: OTHER, share: lines / total }];
}

export function formatShare(share: number): string {
  const pct = share * 100;
  return pct < 1 ? "<1%" : `${Math.round(pct)}%`;
}

/** Proportional bar of language share by lines of code. The legend carries the exact values. */
export function LanguageBar({ languages, legend = true }: { languages: LanguageStat[]; legend?: boolean }) {
  const slices = toSlices(languages);
  if (slices.length === 0) return null;

  const summary = slices.map((s) => `${s.label} ${formatShare(s.share)}`).join(", ");
  return (
    <div>
      <div role="img" aria-label={`Language share by lines: ${summary}`} className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full">
        {slices.map((s) => (
          <span key={s.label} style={{ width: `${Math.max(s.share * 100, 0.8)}%`, background: s.color }} className="h-full first:rounded-l-full last:rounded-r-full" />
        ))}
      </div>
      {legend ? (
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-meta">
          {slices.map((s) => (
            <li key={s.label} className="flex items-center gap-2" title={`${formatNumber(s.files)} files, ${formatNumber(s.lines)} lines`}>
              <span aria-hidden className="size-2 rounded-full" style={{ background: s.color }} />
              <span className="text-fg/90">{s.label}</span>
              <span className="tabular-nums text-faint">{formatShare(s.share)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
