import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { EvidenceRef, HistoryActivity, MilestoneCandidate } from "@buddy/shared";
import { commitBars, periodSpan, place, ticks, timelineRange, type Range } from "@/features/overview/timeline";
import { cn } from "@/lib/cn";
import { formatNumber, plural } from "@/lib/format";
import { useElementSize } from "@/lib/useElementSize";
import { bucketName, bucketStart, day, span } from "./dates";
import { EvidenceDialog } from "./Evidence";
import { groupMarks, placeLabels, type MarkGroup } from "./periods";

const UNIT_WORD = { day: "day", week: "week", month: "month" } as const;
const TABLE_HEAD = { day: "Day", week: "Week starting", month: "Month" } as const;
const COMMITS_H = 92;
const LANE_H = 26;
/** Rows of commit labels above the dots of a history drawn commit by commit. */
const LABEL_ROWS = 3;
const LABEL_ROW_H = 19;
/** Space kept between labels on a row, and between numbered marks. */
const LABEL_GAP = 8;
const MARK_GAP = 6;
/** Before the plot is measured (and in tests), labels are laid out for this width. */
const FALLBACK_W = 960;
/** A band narrower than this (px) has no room for its "#N". */
const BAND_LABEL_ROOM = 30;

/** Agent sessions and notes, when they have been read. */
export type OtherActivity = { sessions: string[]; notes: string[]; sessionsCapped: boolean; notesCapped: boolean } | "loading" | "error";

export interface KnownCommit {
  hash: string;
  shortHash: string;
  subject: string;
  date: string;
}

/**
 * The project's history on one time axis: commits (per day, week or month, or one by one when every commit is
 * known), with agent sessions and notes as other recorded activity, and the milestone candidates as periods to
 * select. One series in the series hue, so no legend; the counts are also a table.
 */
export function Chronology({
  projectId,
  activity,
  known,
  other,
  periods,
  selected,
  onSelect,
}: {
  projectId: string;
  activity: HistoryActivity;
  /** Every commit, when all of them are known; then they are drawn one by one instead of per bucket. */
  known: KnownCommit[] | null;
  /** When each recorded agent session started and each note was added. */
  other: OtherActivity;
  periods: MilestoneCandidate[];
  selected: MilestoneCandidate | null;
  onSelect: (m: MilestoneCandidate) => void;
}) {
  const plot = useRef<HTMLDivElement>(null);
  const { w: measured } = useElementSize(plot);
  const w = measured || FALLBACK_W;
  const [hover, setHover] = useState<number | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const [opened, setOpened] = useState<EvidenceRef | null>(null);
  // labels are measured in the page's fonts, so lay them out again once those have loaded
  useFontsReady();
  const sessions = typeof other === "string" ? [] : other.sessions;
  const notes = typeof other === "string" ? [] : other.notes;

  const bars = known ? [] : commitBars(activity);
  const range = timelineRange({ activity: known ? null : activity, times: [...(known ?? []).map((c) => c.date), ...sessions, ...notes], now: Date.now() });
  if (!range) return null;
  const pct = (t: number) => place(range, t, 100);
  const sel = selected ? periodSpan(selected, range) : null;
  const inSel = (a: number, b: number) => !sel || (a < sel.end && b > sel.start) || (a === b && a >= sel.start && a <= sel.end);
  const max = Math.max(1, ...bars.map((b) => b.count));
  const peak = activity.counts.indexOf(Math.max(...activity.counts));
  const plotH = COMMITS_H + 2 * LANE_H;
  const marks = ticks(range, 5);
  const long = range.end - range.start > 300 * 86_400_000;
  const tick = (t: number) => new Date(t).toLocaleDateString(undefined, long ? { month: "short", year: "numeric" } : { day: "numeric", month: "short" });

  const layout = known ? layOut(known, (t) => (pct(t) / 100) * w, w) : null;

  const summary = known
    ? `${plural(known.length, "commit")}, each drawn at the time Git recorded it, ${known.length === 1 ? `on ${day(known[0]!.date)}` : `from ${day(known.at(-1)!.date)} to ${day(known[0]!.date)}`}.`
    : `Commits per ${UNIT_WORD[activity.unit]} from ${bucketName(activity, 0)} to ${bucketName(activity, activity.counts.length - 1)}. Busiest: ${bucketName(activity, peak)}, ${plural(activity.counts[peak] ?? 0, "commit")}.`;

  const activityLine =
    other === "loading"
      ? "Reading agent sessions and notes…"
      : other === "error"
        ? "Couldn't read agent sessions and notes, so only commits are drawn."
        : sessions.length + notes.length === 0
          ? "No agent sessions or notes recorded yet, so only commits are drawn."
          : `${other.sessionsCapped ? `The newest ${formatNumber(sessions.length)} agent sessions` : plural(sessions.length, "agent session")} and ${other.notesCapped ? `the newest ${formatNumber(notes.length)} notes` : plural(notes.length, "note")}, as Buddy recorded them, on the same axis.`;

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = periods.findIndex((m) => m.id === selected?.id);
    const to = e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowRight" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? periods.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = periods[Math.min(periods.length - 1, Math.max(0, to))];
    if (!next) return;
    onSelect(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`button[data-period="${next.index}"]`)?.focus();
  };

  const readHover = (clientX: number) => {
    const box = plot.current?.getBoundingClientRect();
    if (!box || box.width === 0 || bars.length === 0) return;
    const t = range.start + ((clientX - box.left) / box.width) * (range.end - range.start);
    const hit = bars.findIndex((b) => t >= b.start && t < b.end);
    setHover(hit < 0 ? null : hit);
  };

  return (
    <section aria-label="Timeline" className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className="max-w-[90ch] text-meta text-muted">
          {known ? "Each dot is one commit, at the time Git recorded it. " : null}
          {periods.length > 0 ? "Periods are milestone candidates cut by rules at tags, version changes, changelog entries and long pauses, not confirmed releases. ◆ marks where one ended." : null}
        </p>
        {periods.length > 1 ? (
          <span aria-hidden className="hidden items-center gap-1 text-meta text-faint sm:inline-flex">
            <kbd className="rounded-[5px] border border-line-strong px-1.5 font-mono">←</kbd>
            <kbd className="rounded-[5px] border border-line-strong px-1.5 font-mono">→</kbd>
            periods
          </span>
        ) : null}
      </div>

      <div className="mt-4 grid grid-cols-[3.75rem_minmax(0,1fr)] sm:grid-cols-[5.25rem_minmax(0,1fr)]">
        <div aria-hidden className="text-meta text-faint">
          <div className="flex items-end pb-1" style={{ height: COMMITS_H }}>
            Commits
          </div>
          <div className="flex items-center" style={{ height: LANE_H }}>
            Sessions
          </div>
          <div className="flex items-center" style={{ height: LANE_H }}>
            Notes
          </div>
        </div>

        <div className="min-w-0">
          <div ref={plot} className="relative" style={{ height: plotH }} onMouseMove={(e) => readHover(e.clientX)} onMouseLeave={() => setHover(null)}>
            {periods.length > 0 ? (
              <div role="group" aria-label="Periods" onKeyDown={move}>
                {periods.map((m) => (
                  <Band key={m.id} m={m} range={range} w={w} on={m.id === selected?.id} onSelect={() => onSelect(m)} />
                ))}
              </div>
            ) : null}

            {/* drawn over the bands but lets the pointer through to them */}
            <div role="img" aria-label={summary} className="pointer-events-none absolute inset-0">
              <span aria-hidden className="absolute inset-x-0 border-t border-line-strong" style={{ top: COMMITS_H }} />
              <span aria-hidden className="absolute inset-x-0 border-t border-line" style={{ top: COMMITS_H + LANE_H }} />
              <span aria-hidden className="absolute inset-x-0 border-t border-line" style={{ top: plotH }} />

              {known ? (
                <Dots layout={layout!} pct={pct} lit={lit} inSel={(t) => inSel(t, t)} />
              ) : (
                bars.map((b, i) => (
                  <span
                    aria-hidden
                    key={b.start}
                    className="absolute px-px"
                    style={{ left: `${pct(b.start)}%`, width: `max(2px, ${pct(b.end) - pct(b.start)}%)`, bottom: plotH - COMMITS_H, height: `max(2px, ${(b.count / max) * (COMMITS_H - 22)}px)` }}
                  >
                    <span className={cn("block h-full rounded-t-[2px] transition-colors duration-150", inSel(b.start, b.end) ? (hover === i ? "bg-series-strong" : "bg-series") : "bg-series/30")} />
                  </span>
                ))
              )}

              {sessions.map((t, i) => (
                <span aria-hidden key={`s${i}`} className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted" style={{ left: `${pct(Date.parse(t))}%`, top: COMMITS_H + LANE_H / 2 }} />
              ))}
              {notes.map((t, i) => (
                <span aria-hidden key={`n${i}`} className="absolute h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg/60" style={{ left: `${pct(Date.parse(t))}%`, top: COMMITS_H + LANE_H * 1.5 }} />
              ))}

              {periods.map((m) =>
                m.ongoing ? null : (
                  <span aria-hidden key={`end-${m.id}`} className="absolute top-0.5 size-2 -translate-x-1/2 rotate-45 border border-signal bg-surface" style={{ left: `${pct(Date.parse(m.endedAt))}%` }} />
                ),
              )}

              {hover !== null && bars[hover] ? (
                <span
                  aria-hidden
                  className="absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-control border border-line-strong bg-raised px-2 py-1 text-micro text-fg shadow-lg"
                  style={{ left: `${Math.min(88, Math.max(12, (pct(bars[hover].start) + pct(bars[hover].end)) / 2))}%`, top: 4 }}
                >
                  {`${bucketName(activity, bars[hover].index)}: ${plural(bars[hover].count, "commit")}`}
                </span>
              ) : null}
            </div>

            {layout?.kind === "labels" ? (
              <div className="pointer-events-none absolute inset-0">
                {layout.labels.map((l) => (
                  <button
                    key={l.c.hash}
                    type="button"
                    aria-label={`Commit ${l.c.shortHash}: ${l.c.subject}, ${when(l.c.date)}`}
                    onClick={() => setOpened({ type: "commit", sha: l.c.hash })}
                    onPointerEnter={() => setLit(l.c.hash)}
                    onPointerLeave={() => setLit(null)}
                    onFocus={() => setLit(l.c.hash)}
                    onBlur={() => setLit(null)}
                    className={cn(
                      "pointer-events-auto absolute flex h-4 items-baseline gap-1.5 whitespace-nowrap rounded-[4px] px-1 text-micro leading-4 hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
                      l.align === "end" ? "justify-end" : l.align === "centre" ? "justify-center" : "justify-start",
                    )}
                    style={{ left: l.left, width: l.width, bottom: plotH - COMMITS_H + liftOf(l.row) - 6 }}
                  >
                    <span className="font-mono text-faint">{l.c.shortHash}</span>
                    <span className={lit === l.c.hash ? "text-fg" : "text-muted"}>{l.c.subject}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div aria-hidden className="relative mt-1.5 h-4 text-micro text-faint">
            {marks.map((t, i) => (
              <span
                key={t}
                className={cn("absolute whitespace-nowrap", (i === 1 || i === 3) && "max-sm:hidden")}
                style={i === 0 ? { left: 0 } : i === marks.length - 1 ? { right: 0 } : { left: `${pct(t)}%`, transform: "translateX(-50%)" }}
              >
                {i === marks.length - 1 ? "now" : tick(t)}
              </span>
            ))}
          </div>
        </div>
      </div>

      {layout?.kind === "marks" ? <CommitKey layout={layout} lit={lit} onLight={setLit} onOpen={(sha) => setOpened({ type: "commit", sha })} /> : null}

      <p className="mt-3 text-meta text-faint">{activityLine}</p>

      {known ? null : <CountsTable activity={activity} />}
      <EvidenceDialog projectId={projectId} evidence={opened} milestones={periods} onClose={() => setOpened(null)} />
    </section>
  );
}

function Band({ m, range, w, on, onSelect }: { m: MilestoneCandidate; range: Range; w: number; on: boolean; onSelect: () => void }) {
  const p = periodSpan(m, range);
  const left = place(range, p.start, 100);
  const width = Math.max(0.8, place(range, p.end, 100) - left);
  return (
    <button
      type="button"
      data-period={m.index}
      aria-pressed={on}
      tabIndex={on ? 0 : -1}
      aria-label={`Period ${m.index}: ${span(m.startedAt, m.ongoing ? null : m.endedAt)}, ${plural(m.commits, "commit")}${m.ongoing ? ", still going" : ""}`}
      onClick={onSelect}
      className={cn(
        "absolute inset-y-0 rounded-[6px] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent",
        on ? "bg-accent/10 ring-1 ring-inset ring-accent/50" : "hover:bg-accent/[0.06]",
      )}
      style={{ left: `${left}%`, width: `${width}%` }}
    >
      {(width / 100) * w >= BAND_LABEL_ROOM ? (
        <span aria-hidden className={cn("absolute left-1.5 top-1 whitespace-nowrap text-micro font-semibold", on ? "text-accent" : "text-muted")}>
          {`#${m.index}`}
        </span>
      ) : null}
    </button>
  );
}

/** "Dec 19, 2026, 09:04": commits drawn one by one can be minutes apart, so their time of day matters. */
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const liftOf = (row: number) => 16 + row * LABEL_ROW_H;

/** Re-renders once the page's fonts have loaded, since the first measurement may have used a fallback face. */
function useFontsReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void document.fonts?.ready.then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []);
  return ready;
}

let measurer: OffscreenCanvasRenderingContext2D | null | undefined;
/** Width of 12px text in the page's sans or mono face; a generous estimate where there is no canvas (tests). */
function textWidth(text: string, mono: boolean): number {
  if (measurer === undefined) measurer = typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
  if (!measurer) return text.length * (mono ? 7.4 : 7);
  const family = getComputedStyle(document.documentElement).getPropertyValue(mono ? "--font-mono" : "--font-sans").trim() || (mono ? "monospace" : "sans-serif");
  measurer.font = `12px ${family}`;
  return Math.ceil(measurer.measureText(text).width * 1.04) + 1;
}

interface Dot {
  c: KnownCommit;
  t: number;
  x: number;
}
type Layout =
  | { kind: "labels"; dots: Dot[]; labels: { c: KnownCommit; x: number; left: number; row: number; width: number; align: "start" | "end" | "centre" }[] }
  | { kind: "marks"; dots: Dot[]; groups: MarkGroup[] };

/**
 * Labels for commits drawn one by one: each commit's hash and subject in full where they all fit without touching
 * or leaving the timeline; otherwise numbered marks (oldest first, close neighbours as a range like "2–5") with
 * every commit listed below. Dots always stay at their commit's time.
 */
function layOut(known: KnownCommit[], xOf: (t: number) => number, w: number): Layout {
  const dots = known.map((c) => ({ c, t: Date.parse(c.date) })).sort((a, b) => a.t - b.t).map((d) => ({ ...d, x: xOf(d.t) }));
  const items = dots.map((d) => ({ x: d.x, width: textWidth(d.c.shortHash, true) + 6 + textWidth(d.c.subject, false) + 8 }));
  const placed = placeLabels(items, w, LABEL_ROWS, LABEL_GAP);
  if (placed)
    return {
      kind: "labels",
      dots,
      labels: placed.map((p, i) => {
        const { x, width } = items[i]!;
        return { c: dots[i]!.c, x, width, left: p.left, row: p.row, align: p.left === x ? "start" : p.left + width === x ? "end" : "centre" };
      }),
    };
  return { kind: "marks", dots, groups: groupMarks(dots.map((d) => d.x), (label) => textWidth(label, true) + 10, w, LABEL_ROWS, MARK_GAP) };
}

/** One dot per commit at its time, with a leader up to its label or numbered mark. Drawn, not interactive. */
function Dots({ layout, pct, lit, inSel }: { layout: Layout; pct: (t: number) => number; lit: string | null; inSel: (t: number) => boolean }) {
  const litAt = layout.dots.findIndex((d) => d.c.hash === lit);
  return (
    <>
      {layout.kind === "labels"
        ? layout.labels.map((l) => <Leader key={l.c.hash} x={l.x} row={l.row} />)
        : layout.groups.map((g) => {
            const on = litAt >= g.first && litAt <= g.last;
            return (
              <span key={g.first}>
                <Leader x={g.x} row={g.row} />
                <span
                  className={cn("absolute flex h-4 items-center justify-center rounded-[4px] font-mono text-micro leading-4", on ? "bg-accent/15 text-fg" : "text-muted")}
                  style={{ left: g.left, width: g.width, top: COMMITS_H - liftOf(g.row) + 6 - 16 }}
                >
                  {g.label}
                </span>
              </span>
            );
          })}
      {layout.dots.map((d) => (
        <span
          key={d.c.hash}
          className={cn(
            "absolute -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-canvas transition-[width,height] duration-150",
            d.c.hash === lit ? "size-3.5 bg-accent" : cn("size-2.5", inSel(d.t) ? "bg-series" : "bg-series/40"),
          )}
          style={{ left: `${pct(d.t)}%`, top: COMMITS_H }}
        />
      ))}
    </>
  );
}

function Leader({ x, row }: { x: number; row: number }) {
  return <span className="absolute w-px bg-line-strong" style={{ left: x, top: COMMITS_H - liftOf(row) + 4, height: liftOf(row) - 8 }} />;
}

/** Every commit of a history drawn one by one, numbered as the marks are, when their labels don't fit on the axis. */
function CommitKey({ layout, lit, onLight, onOpen }: { layout: Extract<Layout, { kind: "marks" }>; lit: string | null; onLight: (hash: string | null) => void; onOpen: (sha: string) => void }) {
  return (
    <div className="mt-4">
      <p className="max-w-[90ch] text-meta text-muted">
        {layout.groups.length < layout.dots.length
          ? "These commits are too close together to label on the timeline at this width, so they're numbered from the oldest; a range like 2–3 marks commits made moments apart."
          : "These commits' labels don't fit on the timeline at this width, so they're numbered from the oldest."}
      </p>
      <ol aria-label="Commits on the timeline" className="mt-2 max-w-[76rem] gap-x-8 sm:columns-2 xl:columns-3">
        {layout.dots.map((d, i) => (
          <li key={d.c.hash} className="min-w-0 break-inside-avoid">
            <button
              type="button"
              aria-label={`${i + 1}, commit ${d.c.shortHash}: ${d.c.subject}, ${when(d.c.date)}`}
              onClick={() => onOpen(d.c.hash)}
              onPointerEnter={() => onLight(d.c.hash)}
              onPointerLeave={() => onLight(null)}
              onFocus={() => onLight(d.c.hash)}
              onBlur={() => onLight(null)}
              className={cn(
                "grid w-full grid-cols-[1.5rem_auto_minmax(0,1fr)] items-baseline gap-x-2 rounded-row px-1.5 py-1 text-left text-micro hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent",
                lit === d.c.hash && "bg-hover",
              )}
            >
              <span className="font-mono tabular-nums text-muted">{i + 1}</span>
              <span className="font-mono text-faint">{d.c.shortHash}</span>
              <span className="min-w-0 break-words text-fg">{d.c.subject}</span>
              <span className="col-start-3 text-faint">{when(d.c.date)}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function CountsTable({ activity }: { activity: HistoryActivity }) {
  const { counts, unit } = activity;
  return (
    <details className="mt-2 text-micro text-muted">
      <summary className="cursor-pointer hover:text-fg">{`Commits per ${UNIT_WORD[unit]} as a table`}</summary>
      <div className="mt-2 max-h-56 max-w-md overflow-y-auto rounded-control border border-line">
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
  );
}
