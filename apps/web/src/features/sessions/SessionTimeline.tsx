import { BookOpen, CircleDot, Flag, StickyNote, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { DeliveryChannel, SessionDetail, SessionEvent } from "@buddy/shared";
import { Lead } from "@/components/ui/lead";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { useLayout } from "@/store/layout";
import { describeEvent, formatDurationMs, matchesFilter, type Filter } from "./describe";
import { category, outcome, type EventCategory, type TimelineItem } from "./observatory";
import { agentName, clock, sinceStart, testOutcome } from "./SessionViews";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "files", label: "Files" },
  { id: "commands", label: "Commands and tests" },
  { id: "problems", label: "Problems" },
];

export const CHANNEL_LABEL: Record<DeliveryChannel, string> = {
  briefing: "Briefing at session start",
  context: "Asked for context (buddy_get_context)",
  search: "Searched notes",
  decisions: "Asked for decisions",
  impact: "Notes with a change-impact answer",
};

const CHANNEL_ROW: Record<DeliveryChannel, string> = {
  briefing: "Buddy gave the session briefing",
  context: "Buddy answered a request for context",
  search: "Buddy answered a note search",
  decisions: "Buddy answered a request for decisions",
  impact: "Buddy gave notes with a change-impact answer",
};

/** How each kind of event is drawn on the spine: shape and words carry the kind, colour only reinforces it. */
const NODE: Record<EventCategory | "delivery" | "note" | "sensitive", string> = {
  start: "border-line-strong bg-canvas text-faint",
  end: "border-line-strong bg-raised text-muted",
  request: "border-transparent bg-transparent text-faint",
  read: "border-line-strong bg-canvas text-muted",
  change: "border-fg/60 bg-raised text-fg",
  command: "border-line-strong bg-canvas text-muted",
  test: "border-line-strong bg-canvas text-fg",
  problem: "border-danger/60 bg-danger-soft text-danger",
  other: "border-line-strong bg-canvas text-faint",
  delivery: "border-accent/50 bg-accent-soft text-accent",
  note: "border-signal/50 bg-signal-soft text-signal",
  sensitive: "border-signal/50 bg-signal-soft text-signal",
};

export interface TimelineProps {
  detail: SessionDetail;
  items: TimelineItem[];
  filter: Filter;
  onFilter: (f: Filter) => void;
  openKey: string | null;
  onOpen: (key: string | null) => void;
  onFile: (path: string) => void;
}

export function SessionTimeline({ detail, items, filter, onFilter, openKey, onOpen, onFile }: TimelineProps) {
  const s = detail.session;
  const times = useLayout((st) => st.timelineTimes);
  const list = useRef<HTMLOListElement>(null);
  const count = (f: Filter) => detail.events.filter((e) => matchesFilter(e, f)).length;
  const shown = filter === "all" ? items : items.filter((i) => i.type === "event" && matchesFilter(i.event, filter));
  const failedTest = testOutcome(s)?.tone === "bad";
  // every tool call came without an outcome (Codex): there is nothing a Problems filter could find
  const noOutcomes = s.counts.toolCalls > 0 && s.counts.unreportedOutcomes === s.counts.toolCalls;

  // A row opened from elsewhere (a file's event list) is brought into view.
  useEffect(() => {
    if (!openKey) return;
    list.current?.querySelector<HTMLElement>(`[data-row="${openKey}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [openKey]);

  const onKeys = (e: KeyboardEvent<HTMLOListElement>) => {
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-row]"));
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    if (e.key === "Escape" && openKey) {
      e.preventDefault();
      e.stopPropagation();
      onOpen(null);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]!;
    next.focus();
    onOpen(next.dataset.row!);
  };

  return (
    <section aria-labelledby="timeline-heading" className="min-w-0">
      {failedTest ? (
        <Lead
          id="session-lead"
          label="Needs your attention"
          tone="danger"
          title={`${testOutcome(s)!.text}.`}
          actions={
            <button type="button" onClick={() => onFilter("problems")} className="text-meta font-medium text-danger underline underline-offset-2 hover:text-fg">
              Show problems on the timeline
            </button>
          }
        >
          <p>
            No later test command in this session passed
            {s.counts.failures > 1 ? `, and ${plural(s.counts.failures, "problem")} were reported in all` : ""}.
          </p>
        </Lead>
      ) : s.counts.failures > 0 ? (
        <p className="mb-5 flex flex-wrap items-baseline gap-x-2 text-ui text-danger">
          {plural(s.counts.failures, "problem")} reported during the session.
          <button type="button" onClick={() => onFilter("problems")} className="text-meta font-medium underline underline-offset-2 hover:text-fg">
            Show {s.counts.failures === 1 ? "it" : "them"}
          </button>
        </p>
      ) : null}

      <div className="sticky top-0 z-10 -mx-1 space-y-2.5 bg-canvas px-1 pb-3 pt-1 max-tabs:top-14">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 id="timeline-heading" className="mr-auto flex items-baseline gap-2 text-section font-semibold">
            What happened{" "}
            <span className="text-meta font-normal text-faint">
              {plural(detail.events.length, "event")}
              {detail.truncated ? " shown" : ""}
            </span>
          </h3>
          <TimesToggle />
        </div>
        {s.counts.toolCalls > 0 ? (
          <div role="group" aria-label="Filter the timeline" className="flex flex-wrap items-center gap-1">
          {FILTERS.map((f) =>
            f.id === "problems" && noOutcomes ? (
              <span key={f.id} className="px-2.5 text-meta text-faint">
                Problems not reported
              </span>
            ) : (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => onFilter(f.id)}
                className={cn(
                  "h-7 rounded-control px-2.5 text-meta font-medium transition-colors duration-[120ms]",
                  filter === f.id ? "bg-selected text-fg" : "text-muted hover:bg-hover hover:text-fg",
                )}
              >
                {f.label} <span className="tabular-nums text-faint">{count(f.id)}</span>
              </button>
            ),
          )}
        </div>
        ) : null}
      </div>

      {detail.truncated ? <p className="mb-3 text-meta text-signal">Earlier events are left out: this session is longer than the newest 2,000 shown.</p> : null}
      {s.counts.toolCalls === 0 ? (
        <p className="mb-3 max-w-prose text-ui text-muted">
          No tool calls were recorded in this session
          {s.state === "active" ? " yet" : ""}. Buddy has only the events below: {s.state === "active" ? "new ones appear as the agent works." : "the agent reported nothing else."}
        </p>
      ) : null}

      {shown.length === 0 ? (
        <p className="py-6 text-ui text-muted">Nothing in this session matches that filter.</p>
      ) : (
        <ol ref={list} aria-label="Session timeline" onKeyDown={onKeys} className="relative pb-2">
          <span aria-hidden className="absolute bottom-3 left-[calc(5.5rem+0.75rem+0.6875rem)] top-3 w-px bg-line-strong" />
          {shown.map((item) => (
            <Row key={item.key} item={item} detail={detail} times={times} open={openKey === item.key} onOpen={onOpen} onFile={onFile} />
          ))}
          {filter === "all" && s.state !== "ended" ? (
            <li className="relative grid grid-cols-[5.5rem_1.375rem_minmax(0,1fr)] gap-x-3 pt-3">
              <span />
              <span aria-hidden className="mx-auto mt-1.5 block size-2 rounded-full border border-dashed border-faint" />
              <p className="text-meta text-faint">
                {s.state === "active" ? "Still working: new events appear here as they arrive. " : ""}
                No end has been reported
                {s.state === "quiet" ? ", so the session may still be open." : "."}
              </p>
            </li>
          ) : null}
        </ol>
      )}
    </section>
  );
}

function TimesToggle() {
  const times = useLayout((s) => s.timelineTimes);
  const set = useLayout((s) => s.setTimelineTimes);
  const option = (id: "clock" | "since", label: string) => (
    <button
      type="button"
      aria-pressed={times === id}
      onClick={() => set(id)}
      className={cn("h-7 rounded-[5px] px-2.5 text-meta font-medium transition-colors duration-[120ms]", times === id ? "bg-raised text-fg" : "text-muted hover:text-fg")}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Show times as" className="inline-flex items-center gap-0.5 rounded-control border border-line bg-surface p-0.5">
      {option("clock", "Clock")}
      {option("since", "Elapsed")}
    </div>
  );
}

interface RowView {
  icon: LucideIcon;
  node: keyof typeof NODE;
  text: ReactNode;
  label: string;
  result: string | null;
  resultTone: "bad" | "good" | "muted";
  quiet: boolean;
}

function viewOf(item: TimelineItem): RowView {
  if (item.type === "delivery") {
    const d = item.delivery;
    const label = CHANNEL_ROW[d.channel];
    return {
      icon: BookOpen,
      node: "delivery",
      label,
      text: label,
      result: d.noteCount === 0 ? "no notes matched" : plural(d.noteCount, "note"),
      resultTone: "muted",
      quiet: false,
    };
  }
  if (item.type === "note") {
    return {
      icon: StickyNote,
      node: "note",
      label: "Suggested a note",
      text: (
        <>
          Suggested a note: <span className="text-fg">{item.note.title}</span>
        </>
      ),
      result: item.note.verified ? "approved" : "waiting for review",
      resultTone: "muted",
      quiet: false,
    };
  }
  const e = item.event;
  const v = describeEvent(e);
  const cat = category(e);
  // a failure the agent reported is drawn as a problem whatever the command was
  const node = e.tool?.sensitive ? "sensitive" : e.tool?.ok === false ? "problem" : cat;
  const icon = cat === "start" || cat === "end" ? Flag : cat === "request" ? CircleDot : v.icon;
  const resultTone = e.tool?.ok === false ? "bad" : e.tool?.ok === true && e.tool.kind === "shell" ? "good" : "muted";
  return {
    icon,
    node,
    label: v.text,
    text: (
      <>
        {v.text}
        {v.path ? (
          <>
            {" "}
            <code className="break-all font-mono text-meta text-fg">{v.path}</code>
          </>
        ) : null}
      </>
    ),
    result: v.result,
    resultTone,
    quiet: v.marker,
  };
}

function Row({
  item,
  detail,
  times,
  open,
  onOpen,
  onFile,
}: {
  item: TimelineItem;
  detail: SessionDetail;
  times: "clock" | "since";
  open: boolean;
  onOpen: (k: string | null) => void;
  onFile: (p: string) => void;
}) {
  const v = viewOf(item);
  const Icon = v.icon;
  const panelId = `event-${item.key}`;
  return (
    <li className={cn("relative grid grid-cols-[5.5rem_1.375rem_minmax(0,1fr)] gap-x-3", v.quiet ? "py-1" : "py-0.5")}>
      <time dateTime={item.at} title={new Date(item.at).toLocaleString()} className="whitespace-nowrap pt-[7px] text-right font-mono text-meta tabular-nums text-faint">
        {times === "since" ? sinceStart(item.at, detail.session.startedAt) : clock(item.at)}
      </time>
      <span aria-hidden className={cn("relative z-[1] mt-1 grid size-[22px] place-items-center rounded-full border", NODE[v.node], v.quiet && "size-[22px]")}>
        <Icon className={v.quiet ? "size-2.5" : "size-3"} strokeWidth={2} />
      </span>
      <div className="min-w-0">
        <button
          type="button"
          data-row={item.key}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => onOpen(open ? null : item.key)}
          className={cn(
            "block w-full rounded-control px-2 py-1.5 text-left transition-colors duration-[120ms]",
            open ? "bg-raised" : "hover:bg-hover",
            v.quiet ? "text-meta text-faint" : "text-ui text-fg/90",
          )}
        >
          <span className="break-words">{v.text}</span>
          {v.result ? <span className={cn("ml-2 text-meta", v.resultTone === "bad" ? "font-medium text-danger" : v.resultTone === "good" ? "text-ok" : "text-faint")}>{v.result}</span> : null}
        </button>
        {open ? (
          <div id={panelId} role="region" aria-label={v.label} className="mb-2 ml-2 mt-1 border-l border-line-strong pl-4">
            <EventDetails item={item} detail={detail} onFile={onFile} />
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** Who established a fact: the agent's report, Buddy's reading of it, or Buddy's own record. */
function Source({ children }: { children: ReactNode }) {
  return <span className="text-meta text-faint">{children}</span>;
}

function Fact({ label, children, source }: { label: string; children: ReactNode; source?: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 py-1 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
      <dt className="text-meta text-muted">{label}</dt>
      <dd className="min-w-0 text-ui text-fg">
        {children}
        {source ? <div>{source}</div> : null}
      </dd>
    </div>
  );
}

const KIND_WORD: Record<string, string> = {
  read: "Read a file",
  write: "Wrote a file",
  edit: "Edited a file",
  search: "Search",
  shell: "Command",
  other: "Other tool",
};
const COMMAND_WORD: Record<string, string> = {
  test: "Test command",
  build: "Build",
  git: "Git command",
  install: "Dependency change",
  lint: "Code check",
  run: "Program run",
  other: "Other command",
};

function EventDetails({ item, detail, onFile }: { item: TimelineItem; detail: SessionDetail; onFile: (p: string) => void }) {
  const who = agentName(detail.session.agent);
  const at = (
    <Fact label="Time">
      {new Date(item.at).toLocaleString()} <span className="text-faint">· {sinceStart(item.at, detail.session.startedAt)} into the session</span>
    </Fact>
  );

  if (item.type === "delivery") {
    const d = item.delivery;
    return (
      <dl className="py-1">
        <Fact label="How" source={<Source>Buddy's record of what it handed over</Source>}>
          {CHANNEL_LABEL[d.channel]}
        </Fact>
        <Fact label="Notes">
          {d.noteCount === 0 ? "No notes matched." : plural(d.noteCount, "note")}
          {d.noteCount > d.notes.length ? <span className="text-faint"> ({d.noteCount - d.notes.length} deleted since)</span> : null}
          {d.notes.length > 0 ? (
            <ul className="mt-1 space-y-0.5">
              {d.notes.map((n) => (
                <li key={n.id}>
                  <Link to={`/memory?m=${n.id}`} className="underline decoration-line-strong underline-offset-2 hover:text-accent hover:decoration-accent">
                    {n.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </Fact>
        <Fact label="Request">The request's words aren't stored, and whether the agent acted on the notes isn't something Buddy can see.</Fact>
        {at}
      </dl>
    );
  }

  if (item.type === "note") {
    const n = item.note;
    return (
      <dl className="py-1">
        <Fact label="Note" source={<Source>Suggested by {who} through Buddy's MCP server</Source>}>
          <Link to={`/memory?m=${n.id}`} className="underline decoration-line-strong underline-offset-2 hover:text-accent hover:decoration-accent">
            {n.title}
          </Link>
        </Fact>
        <Fact label="Review">{n.verified ? "Approved" : "Waiting for your review in Memory"}</Fact>
        {at}
      </dl>
    );
  }

  const e: SessionEvent = item.event;
  if (!e.tool) {
    const words =
      e.kind === "turn_start"
        ? "A new request reached the agent. The prompt isn't recorded."
        : e.kind === "turn_end"
          ? "The agent finished responding. Its reply isn't recorded."
          : `${describeEvent(e).text}.`;
    return (
      <dl className="py-1">
        <Fact label="What" source={<Source>Reported by {who}</Source>}>
          {words}
        </Fact>
        {at}
      </dl>
    );
  }

  const t = e.tool;
  const o = outcome(e, detail.session.agent);
  return (
    <dl className="py-1">
      <Fact label="Tool" source={<Source>As {who} named it</Source>}>
        <code className="font-mono text-meta">{t.name}</code>
      </Fact>
      <Fact label="Kind" source={<Source>{t.kind === "shell" ? "Buddy's reading of the command's name. The command text isn't recorded." : "Buddy's reading of the tool."}</Source>}>
        {t.kind === "shell" ? COMMAND_WORD[t.command?.category ?? "other"] : KIND_WORD[t.kind]}
      </Fact>
      <Fact label="Outcome" source={<Source>{o.detail}</Source>}>
        <span className={cn(o.word === "Failed" || o.word === "Interrupted" ? "text-danger" : o.word === "Succeeded" ? "text-ok" : "text-muted")}>{o.word}</span>
      </Fact>
      {t.kind === "read" || t.kind === "write" || t.kind === "edit" ? (
        <Fact label="File">
          {t.sensitive ? (
            "Name not recorded: it looks like it holds secrets."
          ) : t.path ? (
            <button
              type="button"
              onClick={() => onFile(t.path!)}
              className="break-all text-left font-mono text-meta text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
            >
              {t.path}
            </button>
          ) : (
            "Outside the project, so no name was recorded."
          )}
        </Fact>
      ) : null}
      <Fact label="Duration">{t.durationMs !== null ? formatDurationMs(t.durationMs) : <span className="text-muted">Not reported</span>}</Fact>
      {at}
    </dl>
  );
}
