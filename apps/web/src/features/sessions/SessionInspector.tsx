import { ShieldAlert, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { SessionDetail } from "@buddy/shared";
import { useFileDetail } from "@/features/codebase/queries";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatNumber, plural, timeAgo } from "@/lib/format";
import { commandsRun, filesTouched, limitations, sessionDuration, type TouchedFile } from "./observatory";
import { CHANNEL_LABEL } from "./SessionTimeline";
import { agentName, clock, STATE_LABEL, testOutcome } from "./SessionViews";

export interface InspectorProps {
  projectId: string;
  detail: SessionDetail;
  file: string | null;
  onFile: (path: string | null) => void;
  /** Open an event on the timeline (from a file's own event list). */
  onEvent: (key: string) => void;
  context: { droppedEvents: number | null; retentionDays: number | null };
  remove: ReactNode;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-t border-line py-5 first:border-t-0 first:pt-0">
      <h3 id={id} className="mb-2.5 text-ui font-semibold text-fg">
        {title}
      </h3>
      {children}
    </section>
  );
}

const linkClass = "underline decoration-line-strong underline-offset-2 hover:text-accent hover:decoration-accent";

export function SessionInspector({ projectId, detail, file, onFile, onEvent, context, remove }: InspectorProps) {
  const s = detail.session;
  const who = agentName(s.agent);
  const touched = filesTouched(detail.events);
  const commands = commandsRun(detail.events);
  const test = testOutcome(s);
  const duration = sessionDuration(s);
  const unreported = s.counts.unreportedOutcomes;
  const problems =
    s.counts.failures > 0
      ? `${formatNumber(s.counts.failures)}${unreported > 0 ? ` (${plural(unreported, "call")} not reported)` : ""}`
      : unreported > 0 && unreported === s.counts.toolCalls
        ? "Not reported"
        : unreported > 0
          ? `None among ${plural(s.counts.toolCalls - unreported, "reported call")}`
          : "None";

  return (
    <aside aria-label="Session details" className="min-w-0">
      {file ? <FilePanel projectId={projectId} path={file} detail={detail} onClose={() => onFile(null)} onEvent={onEvent} /> : null}

      <Section id="inspector-summary" title="Summary">
        <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-ui">
          <Term label="Agent">{who}</Term>
          <Term label="State">{STATE_LABEL[s.state]}</Term>
          <Term label="Started">{new Date(s.startedAt).toLocaleString()}</Term>
          {s.state === "ended" && s.endedAt ? <Term label="Ended">{new Date(s.endedAt).toLocaleString()}</Term> : <Term label="Last event">{timeAgo(s.lastEventAt)}</Term>}
          <Term label={duration.label} tone={duration.established ? undefined : "muted"}>
            {duration.established ? duration.value : `${duration.value}: ${duration.why}`}
          </Term>
          <Term label="Tool calls">{formatNumber(s.counts.toolCalls)}</Term>
          <Term label="Files changed">{formatNumber(s.counts.filesChanged)}</Term>
          <Term label="Files read">{formatNumber(s.counts.filesRead)}</Term>
          <Term label="Commands">{formatNumber(s.counts.commands)}</Term>
          <Term label="Problems reported" tone={s.counts.failures > 0 ? "bad" : unreported > 0 ? "muted" : undefined}>
            {problems}
          </Term>
        </dl>
        {s.touchedSensitive ? (
          <p className="mt-3 flex gap-1.5 text-meta text-signal">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> The agent touched a file whose name looks like it holds secrets. Buddy kept the fact, not the file name.
          </p>
        ) : null}
      </Section>

      <Section id="inspector-given" title="What Buddy gave the agent">
        {detail.deliveries.length === 0 ? (
          <p className="text-meta text-muted">
            {s.agent === "codex" ? "No briefing is recorded for this session." : "Nothing: there was no briefing at the start, and the agent didn't ask Buddy for notes."}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {detail.deliveries.map((d) => (
              <li key={d.id} className="text-meta">
                <span className="text-muted">
                  <time dateTime={d.at}>{clock(d.at)}</time> · {CHANNEL_LABEL[d.channel]} · {d.noteCount === 0 ? "no notes matched" : plural(d.noteCount, "note")}
                  {d.noteCount > d.notes.length ? ` (${d.noteCount - d.notes.length} deleted since)` : ""}
                </span>
                {d.notes.length > 0 ? (
                  <span className="mt-1 flex flex-col gap-0.5">
                    {d.notes.map((n) => (
                      <Link key={n.id} to={`/memory?m=${n.id}`} className={cn("text-ui text-fg", linkClass)}>
                        {n.title}
                      </Link>
                    ))}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2.5 text-meta text-faint">
          {s.agent !== "codex"
            ? "What was handed over, not what the agent did with it: Buddy can't see that."
            : detail.deliveries.length === 0
              ? // The hook ties a Codex briefing to the session by its id; one served without a usable id, and every note Codex
                // asks for over MCP (which carries no session), is recorded untied. So an empty list means none recorded, not none given.
                "That doesn't mean none was given: a briefing Buddy couldn't tie to this session isn't shown here, and Codex doesn't tell Buddy's MCP server which session a request comes from."
              : "Codex doesn't tell Buddy's MCP server which session a request comes from, so only the briefing at the start can be shown here."}
        </p>
      </Section>

      <Section id="inspector-files" title="Files touched">
        {touched.files.length === 0 ? (
          <p className="text-meta text-muted">{touched.outside + touched.sensitive > 0 ? "No project file was named in this session." : "No file was read or changed in this session."}</p>
        ) : (
          <>
            {touched.files.every((f) => f.changes === 0) ? <p className="mb-2 text-meta text-muted">No project file was changed in this session.</p> : null}
            <ul className="space-y-1">
              {touched.files.map((f) => (
                <li key={f.path} className="flex items-baseline justify-between gap-3">
                  <button
                    type="button"
                    aria-pressed={file === f.path}
                    onClick={() => onFile(file === f.path ? null : f.path)}
                    className={cn("min-w-0 break-all text-left font-mono text-meta transition-colors", file === f.path ? "text-accent" : "text-fg hover:text-accent")}
                  >
                    {f.path}
                  </button>
                  <span className="shrink-0 text-meta text-faint">{fileWork(f, "short")}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {touched.outside > 0 ? <p className="mt-2.5 text-meta text-muted">{plural(touched.outside, "call")} on files outside the project, recorded without a name.</p> : null}
        {touched.sensitive > 0 ? (
          <p className="mt-1.5 text-meta text-signal">
            Touched a file whose name looks like it holds secrets ({plural(touched.sensitive, "call")}). Buddy kept the fact, not the name.
          </p>
        ) : null}
      </Section>

      <Section id="inspector-commands" title="Commands and tests">
        {commands.length === 0 ? (
          <p className="text-meta text-muted">No commands were recorded.</p>
        ) : (
          <table className="w-full text-left text-meta">
            <caption className="sr-only">Commands by kind, with their results as reported</caption>
            <tbody>
              {commands.map((c) => (
                <tr key={c.category} className="align-baseline">
                  <th scope="row" className="py-0.5 pr-3 font-normal text-muted">
                    {c.label}
                  </th>
                  <td className="py-0.5 pr-3 text-right tabular-nums text-fg">{c.count}</td>
                  <td className="py-0.5 text-faint">{commandResults(c.category, c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {test ? <p className={cn("mt-2.5 text-meta", test.tone === "good" ? "text-ok" : test.tone === "bad" ? "text-danger" : "text-muted")}>{test.text}.</p> : null}
        {commands.length > 0 ? <p className="mt-2 text-meta text-faint">Kinds are Buddy's reading of each command's name. “Passed” means a command read as a test exited with 0, as the agent reported.</p> : null}
      </Section>

      <Section id="inspector-notes" title="Notes suggested">
        {detail.suggestedMemories.length === 0 ? (
          <p className="text-meta text-muted">{s.agent === "codex" ? "None tied to this session. Codex doesn't say which session a note comes from, so its suggestions appear in Memory only." : "None."}</p>
        ) : (
          <ul className="space-y-1.5">
            {detail.suggestedMemories.map((m) => (
              <li key={m.id} className="text-ui">
                <Link to={`/memory?m=${m.id}`} className={cn("text-fg", linkClass)}>
                  {m.title}
                </Link>
                <span className={cn("ml-2 text-meta", m.verified ? "text-ok" : "text-signal")}>{m.verified ? "Approved" : "Waiting for review"}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="inspector-limits" title="Recording limitations">
        <ul className="list-disc space-y-1.5 pl-4 text-meta text-muted marker:text-faint">
          {limitations(detail, context).map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </Section>

      <div className="border-t border-line pt-4">{remove}</div>
    </aside>
  );
}

function Term({ label, children, tone }: { label: string; children: ReactNode; tone?: "bad" | "muted" }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className={cn("min-w-0 text-fg", tone === "bad" && "text-danger", tone === "muted" && "text-muted")}>{children}</dd>
    </>
  );
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

function fileWork(f: TouchedFile, form: "short" | "long"): string {
  if (form === "short") return [f.changes ? `changed ${f.changes}×` : null, f.reads ? `read ${f.reads}×` : null, f.failed ? `failed ${f.failed}×` : null].filter(Boolean).join(" · ");
  const parts = [f.changes ? `changed ${times(f.changes)}` : null, f.reads ? `read ${times(f.reads)}` : null, f.failed ? `a change failed ${times(f.failed)}` : null].filter(Boolean).join(", ");
  return `${parts.charAt(0).toUpperCase()}${parts.slice(1)} in this session`;
}

function commandResults(category: string, c: { succeeded: number; failed: number; unreported: number }): string {
  return [
    c.succeeded ? `${c.succeeded} ${category === "test" ? "passed" : "succeeded"}` : null,
    c.failed ? `${c.failed} failed` : null,
    c.unreported ? `${plural(c.unreported, "result")} not reported` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function FilePanel({ projectId, path, detail, onClose, onEvent }: { projectId: string; path: string; detail: SessionDetail; onClose: () => void; onEvent: (key: string) => void }) {
  const f = filesTouched(detail.events).files.find((x) => x.path === path);
  const index = useFileDetail(projectId, path);
  const events = detail.events.filter((e) => e.tool?.path === path);
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : null;
  const notIndexed = index.error instanceof ApiClientError && index.error.code === "not_found";
  const importers = index.data?.usedBy.filter((u) => u.origin === "detected").length ?? 0;
  const panel = useRef<HTMLElement>(null);
  // opened from the timeline, the panel may be above the part of the details pane in view
  useEffect(() => panel.current?.scrollIntoView?.({ block: "nearest" }), [path]);

  return (
    <section ref={panel} role="region" aria-label={path} className="mb-6 scroll-mt-4 rounded-panel bg-panel p-4 shadow-panel">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 break-all font-mono text-ui font-semibold text-fg">{path}</p>
        <button type="button" aria-label="Close file" onClick={onClose} className="grid size-7 shrink-0 place-items-center rounded-control text-faint hover:bg-hover hover:text-fg">
          <X className="size-4" />
        </button>
      </div>
      {f ? <p className="mt-1 text-meta text-muted">{fileWork(f, "long")}.</p> : null}
      {events.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="This file's events">
          {events.map((e) => (
            <li key={e.seq}>
              <button
                type="button"
                onClick={() => onEvent(`e${e.seq}`)}
                className="rounded-control bg-raised px-2 py-0.5 font-mono text-meta tabular-nums text-muted transition-colors hover:bg-hover hover:text-fg"
              >
                {clock(e.at)} {e.tool?.kind === "read" ? "read" : e.tool?.ok === false ? "failed" : "change"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 border-t border-line pt-3">
        <p className="mb-1.5 text-meta font-semibold text-muted">In Buddy's latest index</p>
        {index.isPending ? (
          <p className="text-meta text-faint">Looking it up…</p>
        ) : notIndexed ? (
          <p className="text-meta text-muted">This file isn't in the latest index. It may be new since the last indexing, deleted, or excluded.</p>
        ) : index.isError ? (
          <p className="text-meta text-danger">Couldn't read what the index knows about this file.</p>
        ) : (
          <ul className="space-y-0.5 text-meta text-fg">
            <li>
              {index.data.language ?? "Unknown language"}
              {index.data.lines !== null ? ` · ${plural(index.data.lines, "line")}` : ""}
              {index.data.isTest ? " · a test file" : ""}
            </li>
            <li className="text-muted">{importers > 0 ? `Imported by ${plural(importers, "file")} (detected)` : "No project file imports it (detected)"}</li>
            {index.data.relatedTests.slice(0, 3).map((t) => (
              <li key={t.path} className="text-muted">
                {index.data.isTest ? "Tests" : "Likely tested by"} <code className="font-mono text-fg">{t.path}</code> ({t.origin})
              </li>
            ))}
          </ul>
        )}
        <Link to={folder ? `/codebase?view=structure&path=${encodeURIComponent(folder)}` : "/codebase?view=structure"} className="mt-2.5 inline-block text-meta font-medium text-accent hover:underline">
          Open its folder in Codebase
        </Link>
      </div>
    </section>
  );
}
