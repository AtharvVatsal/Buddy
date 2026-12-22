import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { AffectedFile, ChangeAnalysis, DecisionCheck } from "@buddy/shared";
import { useArchitecture } from "@/features/architecture/queries";
import { codeKeys, useAnalyze, useCodeSummary } from "@/features/codebase/queries";
import { CategoryBadge } from "@/features/memory/CategoryBadge";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { BreakablePath, STATUS_TONE } from "./ChangesRail";
import { analysisState, componentOf, fileFacts, folderOf, STATUS_MARK } from "./investigation";

const LINK = "text-accent underline-offset-2 hover:underline";

/** How far the dependencies can be trusted: never analysed, or analysed before the newest change (with a way to redo it). */
export function AnalysisBands({ projectId, c }: { projectId: string; c: ChangeAnalysis }) {
  const state = analysisState(c);
  if (state === "missing")
    return (
      <p className="rounded-r-panel border-l-2 border-signal bg-signal-soft px-4 py-2.5 text-meta text-signal">
        The code hasn't been analysed yet, so what depends on these files is unknown.{" "}
        <Link to="/codebase" className="underline underline-offset-2">
          Open Codebase to analyse it
        </Link>
        .
      </p>
    );
  if (state === "stale") return <StaleBand projectId={projectId} analysedAt={c.analysisCompletedAt!} />;
  return null;
}

function StaleBand({ projectId, analysedAt }: { projectId: string; analysedAt: string }) {
  const qc = useQueryClient();
  const summary = useCodeSummary(projectId);
  const analyze = useAnalyze(projectId);
  // set when this band starts a run, so the band follows that run to its end, not only the request
  const [asked, setAsked] = useState(false);
  const run = summary.data?.analysis ?? null;
  const ended = asked && !analyze.isPending && !summary.isFetching && run !== null && run.status !== "running";
  useEffect(() => {
    // a finished run changes what depends on the files: read the changes again now, not on the next poll
    if (ended && run?.status === "completed") void qc.invalidateQueries({ queryKey: codeKeys.changes(projectId) });
  }, [ended, run?.status, qc, projectId]);
  const running = analyze.isPending || run?.status === "running" || (asked && !ended && !analyze.isError);
  const failed = ended && run?.status === "failed" ? run.error ?? "no reason was given" : null;
  return (
    <div className="rounded-r-panel border-l-2 border-signal bg-surface px-4 py-3 text-meta">
      <p>
        <b className="font-semibold text-fg">Part of this is out of date.</b>{" "}
        <span className="text-muted">The code analysis ran {timeAgo(analysedAt)}, before some of these changes, so what depends on them may have changed.</span>
      </p>
      {running ? (
        <p role="status" className="mt-1.5 text-muted">
          Analysing the code. The page updates when it's done.
        </p>
      ) : (
        <button
          type="button"
          onClick={() => {
            setAsked(true);
            analyze.mutate();
          }}
          className={cn("mt-1.5 font-medium", LINK)}
        >
          Analyse again
        </button>
      )}
      {analyze.isError ? (
        <p role="alert" className="mt-1.5 text-danger">
          Couldn't start the analysis: {analyze.error.message}
        </p>
      ) : failed ? (
        <p role="alert" className="mt-1.5 text-danger">
          The analysis failed: {failed}
        </p>
      ) : null}
    </div>
  );
}

/** The change as one: the decisions it touches, what it could affect, and the notes about its files. */
export function WholeChange({ c }: { c: ChangeAnalysis }) {
  const checked = new Set(c.decisionChecks.map((d) => d.id));
  const otherNotes = c.memories.filter((m) => !checked.has(m.id));
  const direct = c.affected.filter((a) => a.distance === 1);
  const further = c.affected.filter((a) => a.distance > 1);
  const unread = c.changed.filter((f) => !f.analyzed && f.status !== "deleted").length;
  const uncounted = c.changed.filter((f) => f.added === null || f.removed === null).length;
  const lines = c.changed.reduce((sum, f) => sum + (f.added ?? 0) + (f.removed ?? 0), 0);

  return (
    <div className="space-y-9">
      <header>
        <h2 className="text-title font-bold">The whole change</h2>
        <p className="mt-1 text-ui text-muted">
          {plural(c.changed.length, "file")}
          {c.changedTruncated ? "+" : ""} changed, {plural(lines, "line")} added or removed
          {uncounted > 0 ? ` (Git gave no line count for ${plural(uncounted, "file")})` : ""}.
        </p>
      </header>

      {c.decisionChecks.length > 0 ? <DecisionChecks checks={c.decisionChecks} /> : null}

      <Section id="affected" title={`Files that could be affected (${c.affected.length}${c.affectedTruncated ? "+" : ""})`}>
        {c.affected.length === 0 ? (
          <p className="text-ui text-muted">
            {c.analysisCompletedAt === null
              ? "Unknown until the code is analysed."
              : unread > 0
                ? `None that Buddy can see, but ${plural(unread, "changed file")} ${unread === 1 ? "wasn't" : "weren't"} read, so what depends on ${unread === 1 ? "it" : "them"} is unknown.`
                : "No other file imports the changed files, as far as static analysis can see."}
          </p>
        ) : (
          <div className="space-y-5">
            {direct.length > 0 ? <AffectedGroup title="Import a changed file directly" items={direct} /> : null}
            {further.length > 0 ? <AffectedGroup title="Reach it through other files" items={further} /> : null}
            {c.affectedTruncated ? <p className="text-meta text-faint">More files depend on the change than are listed.</p> : null}
          </div>
        )}
      </Section>

      {otherNotes.length > 0 ? (
        <Section id="notes" title="Notes about these files">
          <ul className="divide-y divide-line text-ui">
            {otherNotes.map((m) => (
              <li key={`${m.id}.${m.path}`}>
                <Link to={`/memory?m=${m.id}`} className="flex items-baseline justify-between gap-4 py-2 transition-colors hover:text-fg hover:underline">
                  <span className="min-w-0">
                    {m.title}
                    {!m.verified ? <span className="ml-2 text-meta text-signal">awaiting review</span> : null}
                  </span>
                  <span className="min-w-0 max-w-[45%] truncate font-mono text-meta text-faint">{m.path}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

/** One changed file: what Git and the analysis say about it, where it sits on the map, and what it could reach. */
export function FileView({ projectId, c, path }: { projectId: string; c: ChangeAnalysis; path: string }) {
  const facts = fileFacts(c, path);
  const f = facts.file!;
  const mark = STATUS_MARK[f.status];
  const deleted = f.status === "deleted";
  const unread = !f.analyzed && !deleted;
  const ref = useRef<HTMLElement>(null);
  // on a phone the rail sits above: bring the file into view when it is chosen
  useEffect(() => {
    if (typeof window.matchMedia === "function" && window.matchMedia("(max-width: 919.98px)").matches) ref.current?.scrollIntoView?.({ block: "start" });
  }, [path]);

  return (
    <article ref={ref} aria-labelledby="file-heading" className="scroll-mt-16 space-y-8">
      <header>
        <p className={cn("text-meta font-medium", STATUS_TONE[f.status])}>
          {mark.word}
          {f.isTest ? <span className="text-muted"> · a test file</span> : null}
        </p>
        <h2 id="file-heading" className="mt-1 break-words font-mono text-lead font-medium text-fg">
          <BreakablePath path={path} />
        </h2>
        {f.status === "renamed" ? (
          <p className="mt-1.5 max-w-prose text-meta text-muted">Git recorded this file as renamed. The earlier path isn't part of this analysis, so it isn't shown here.</p>
        ) : null}
        {deleted ? <p className="mt-1.5 max-w-prose text-meta text-muted">The file is gone from the working tree; who imported it comes from the last code analysis.</p> : null}

        <div className="mt-5 flex flex-wrap gap-x-9 gap-y-4">
          <Figure value={f.added === null ? "?" : f.added === 0 ? "0" : `+${f.added}`} tone={f.added ? "text-ok" : undefined} label="lines added" note={f.added === null ? "Not reported by Git" : undefined} />
          <Figure value={f.removed === null ? "?" : f.removed === 0 ? "0" : `−${f.removed}`} tone={f.removed ? "text-danger" : undefined} label="lines removed" note={f.removed === null ? "Not reported by Git" : undefined} />
          {f.analyzed ? (
            <Figure value={String(f.directDependents)} label={deleted ? (f.directDependents === 1 ? "file imported it directly" : "files imported it directly") : f.directDependents === 1 ? "file imports it directly" : "files import it directly"} />
          ) : (
            <Figure value="?" label="dependents unknown" />
          )}
          <Figure value={f.language ?? "Unknown"} label="language" small />
        </div>

        {unread ? (
          <p className="mt-5 max-w-prose rounded-r-panel border-l-2 border-line-strong bg-surface px-4 py-3 text-meta">
            <b className="font-semibold text-fg">Buddy didn't read this file's imports.</b>{" "}
            <span className="text-muted">
              {unreadReason(c, f.language)}, so Buddy can't say what depends on it. That's unknown, not zero.
            </span>
          </p>
        ) : null}
      </header>

      <WhereItSits projectId={projectId} path={path} />

      <Section id="reach" title={`What it could affect${f.analyzed ? ` (${facts.direct.length + facts.further.length})` : ""}`}>
        {unread ? (
          <p className="text-ui text-muted">Unknown: its imports weren't read.</p>
        ) : facts.direct.length + facts.further.length === 0 ? (
          <p className="text-ui text-muted">{deleted ? "Nothing imported it, as far as the last analysis saw." : "Nothing that Buddy can see imports it."}</p>
        ) : (
          <div className="space-y-5">
            {facts.direct.length > 0 ? <AffectedGroup title={deleted ? "Imported it directly" : "Import it directly"} items={facts.direct} /> : null}
            {facts.further.length > 0 ? <AffectedGroup title="Reach it through other files" items={facts.further} /> : null}
            <p className="text-meta text-faint">A file that reaches several changed files is listed under the nearest one.</p>
          </div>
        )}
      </Section>

      <Section id="file-tests" title="Its tests">
        {f.isTest ? (
          <p className="text-ui text-muted">This is a test file.</p>
        ) : facts.tests.length === 0 ? (
          <p className="text-ui text-muted">No test related to this file was found{unread ? "; a file whose imports weren't read can't be matched to tests" : ""}.</p>
        ) : (
          <ul className="space-y-2">
            {facts.tests.map((t) => (
              <li key={t.path}>
                <span className="block break-words font-mono text-meta text-fg">{t.path}</span>
                <span className="block text-meta text-faint">
                  {t.reason} ({t.origin})
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {facts.namedBy.length + facts.capped.length > 0 ? (
        <Section id="file-rules" title="Rules that name this file">
          <ul className="space-y-3">
            {facts.namedBy.map((r) => (
              <li key={r.id}>
                <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-ui text-fg">{r.label}</span>
                  <span className="whitespace-nowrap font-mono text-meta tabular-nums text-muted">
                    {r.points} / {r.max} for the change
                  </span>
                </span>
                <ul className="mt-0.5">
                  {r.evidence.map((e) => (
                    <li key={e} className="break-words font-mono text-meta text-muted">
                      {e}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
            {facts.capped.map((r) => (
              <li key={r.id} className="text-meta text-muted">
                “{r.label}” lists only some of its files, so it may count this one too.
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {facts.decisions.length + facts.notes.length > 0 ? (
        <Section id="file-notes" title="Notes about this file">
          <ul className="divide-y divide-line text-ui">
            {facts.decisions.map((d) => (
              <li key={d.id} className="py-2">
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <CategoryBadge category={d.category} />
                  <Link to={`/memory?m=${d.id}`} className="min-w-0 font-medium hover:underline">
                    {d.title}
                  </Link>
                </span>
                <span className="mt-0.5 block text-meta text-muted">A decision this change touches. Buddy can't tell whether the change agrees with it.</span>
              </li>
            ))}
            {facts.notes
              .filter((m) => !facts.decisions.some((d) => d.id === m.id))
              .map((m) => (
                <li key={m.id} className="py-2">
                  <Link to={`/memory?m=${m.id}`} className="hover:underline">
                    {m.title}
                  </Link>
                  {!m.verified ? <span className="ml-2 text-meta text-signal">awaiting review</span> : null}
                </li>
              ))}
          </ul>
        </Section>
      ) : null}

      {!deleted ? (
        <p>
          <Link to={`/codebase?view=structure${folderOf(path) ? `&path=${encodeURIComponent(folderOf(path))}` : ""}`} className={cn("text-ui font-medium", LINK)}>
            Open its folder in Codebase
          </Link>
        </p>
      ) : null}
    </article>
  );
}

/**
 * Why a file's imports weren't read, as far as the response can tell. The API doesn't say which languages Buddy
 * parses, so with a current analysis the two remaining reasons are named together rather than guessed between.
 */
function unreadReason(c: ChangeAnalysis, language: string | null): string {
  const state = analysisState(c);
  if (state === "missing") return "The code hasn't been analysed yet";
  if (language === null) return "It isn't code Buddy reads";
  if (state === "stale") return "It may be newer than the last code analysis, or its imports couldn't be read";
  return `Either Buddy doesn't read imports in ${language} files, or this file's imports couldn't be read`;
}

/** The component on the overview map that holds the file, and what uses that component, with how each arrow is known. */
function WhereItSits({ projectId, path }: { projectId: string; path: string }) {
  const map = useArchitecture(projectId, null);
  const diagram = map.data?.diagram ?? null;
  const at = diagram ? componentOf(diagram, path) : null;
  // a map drawn without folders can't place any file: say that, not that the file is outside it
  const placeable = diagram?.nodes.some((n) => n.role === "part" && n.path) ?? false;
  return (
    <Section id="where" title="Where it sits">
      {map.isPending ? (
        <p className="text-ui text-muted">Reading the map…</p>
      ) : !diagram ? (
        <p className="text-ui text-muted">There's no architecture map yet, so Buddy can't say which component holds this file.</p>
      ) : !placeable ? (
        <p className="text-ui text-muted">None of the map's components is tied to a folder, so Buddy can't tell which one holds this file.</p>
      ) : !at ? (
        <p className="text-ui text-muted">Not inside any component on the map.</p>
      ) : (
        <div className="text-ui">
          <p>
            <span className="font-mono text-meta text-muted">{path.split("/").pop()}</span> <span className="text-muted">is in</span> <span className="font-semibold text-fg">{at.node.label}</span>
            {at.node.path ? <span className="text-muted"> ({at.node.path})</span> : null}
          </p>
          {at.usedBy.length === 0 ? (
            <p className="mt-1.5 text-meta text-muted">Nothing on the map uses that component.</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {at.usedBy.map((u) => (
                <li key={u.label} className="text-meta">
                  <span className="text-muted">used by </span>
                  <span className="font-medium text-fg">{u.label}</span>
                  <span className="text-faint"> · {u.origin === "detected" ? "found in the imports" : "only the model says so"}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Section>
  );
}

function DecisionChecks({ checks }: { checks: DecisionCheck[] }) {
  return (
    <section aria-labelledby="decisions-heading" className="rounded-r-panel border-l-2 border-signal bg-signal-soft px-5 py-4">
      <h3 id="decisions-heading" className="text-section font-semibold">
        Decisions this change touches ({checks.length})
      </h3>
      <p className="mt-1 text-meta text-muted">These notes are about files you changed. Buddy can't tell whether the change agrees with them: read each one against the change.</p>
      <ul className="mt-3 divide-y divide-line text-ui">
        {checks.map((d) => (
          <li key={d.id} className="py-2.5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <CategoryBadge category={d.category} />
              <Link to={`/memory?m=${d.id}`} className="min-w-0 font-medium transition-colors hover:text-fg hover:underline">
                {d.title}
              </Link>
              {!d.verified ? <span className="text-meta text-signal">awaiting review</span> : null}
              {d.status === "outdated" ? <span className="text-meta text-faint">marked outdated</span> : null}
            </div>
            <p className="mt-1 whitespace-pre-line text-meta text-muted">{d.excerpt}</p>
            <p className="mt-1 break-words font-mono text-meta text-faint">about {d.paths.map((p) => (d.deletedPaths.includes(p) ? `${p} (deleted)` : p)).join(", ")}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AffectedGroup({ title, items }: { title: string; items: AffectedFile[] }) {
  return (
    <div>
      <h4 className="text-meta font-semibold text-muted">
        {title} ({items.length})
      </h4>
      <ul className="mt-1.5 divide-y divide-line">
        {items.map((a) => (
          <li key={a.path} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-1.5">
            <span className="min-w-0 break-words font-mono text-meta text-fg">
              {a.path}
              {a.isTest ? <span className="ml-2 font-sans text-faint">test</span> : null}
            </span>
            <span className="min-w-0 break-words font-mono text-meta text-faint">{a.distance === 1 ? `imports ${a.via}` : `${a.distance} steps from ${a.via}`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`} className="mb-2.5 border-b border-line pb-2 text-section font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Figure({ value, label, note, tone, small }: { value: string; label: string; note?: string; tone?: string; small?: boolean }) {
  return (
    <div className="min-w-0">
      {/* a word (the language) sits on the numbers' baseline: same line box, smaller type */}
      <p className={cn("text-title font-semibold leading-none tabular-nums", tone ?? "text-fg")}>{small ? <span className="text-section">{value}</span> : value}</p>
      <p className="mt-1 text-meta text-muted">{label}</p>
      {note ? <p className="text-meta text-faint">{note}</p> : null}
    </div>
  );
}
