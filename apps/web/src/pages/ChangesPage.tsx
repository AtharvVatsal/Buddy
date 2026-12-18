import { GitBranch, GitCompareArrows, Loader2, RefreshCw, ServerCrash } from "lucide-react";
import { Link } from "react-router-dom";
import type { ChangeAnalysis, ChangedFile, DecisionCheck } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { OriginTag } from "@/features/codebase/FileInspector";
import { useChanges } from "@/features/codebase/queries";
import { RiskPanel } from "@/features/changes/RiskPanel";
import { CategoryBadge } from "@/features/memory/CategoryBadge";
import { useCurrentProject } from "@/features/projects/queries";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { PageHeader } from "@/layout/PageHeader";

export function ChangesPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Content key={project.id} projectId={project.id} />;
}

function Content({ projectId }: { projectId: string }) {
  const q = useChanges(projectId);
  const c = q.data;

  return (
    <>
      <PageHeader
        title="Changes"
        description="What your uncommitted changes could affect, and why it matters."
        actions={
          <Button size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
            {q.isFetching ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Refresh
          </Button>
        }
        className="max-w-[1560px]"
      />
      <div className="max-w-[1560px] px-4 pb-16 pt-1 sm:px-6 lg:px-10 2xl:px-12">
        {q.isError ? (
          <State
            tone="danger"
            icon={ServerCrash}
            title="Couldn't analyse the changes"
            action={
              <Button size="sm" onClick={() => void q.refetch()}>
                Try again
              </Button>
            }
          >
            The Buddy service didn't answer.
          </State>
        ) : !c ? (
          <div aria-busy="true" aria-label="Analysing changes" className="space-y-4">
            <LoadingNote>Assessing your uncommitted changes…</LoadingNote>
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-5 w-64" />
            <Skeleton className="h-5 w-80" />
          </div>
        ) : !c.isGitRepo ? (
          <State icon={GitBranch} title="This project isn't a git repository">
            Buddy finds changes by asking git what is uncommitted, so there is nothing to show here. Initialise a repository, or ask an agent to name the files it changed.
          </State>
        ) : c.changed.length === 0 ? (
          <State icon={GitCompareArrows} title="No uncommitted changes">
            The working tree matches the last commit. When an agent or you change files, what they could affect appears here.
          </State>
        ) : (
          <Analysis c={c} />
        )}
      </div>
    </>
  );
}

function Analysis({ c }: { c: ChangeAnalysis }) {
  const direct = c.affected.filter((a) => a.distance === 1);
  const further = c.affected.filter((a) => a.distance > 1);
  const checked = new Set(c.decisionChecks.map((d) => d.id));
  const otherNotes = c.memories.filter((m) => !checked.has(m.id));

  return (
    <div className="space-y-8">
      {c.risk?.level === "high" ? <RiskPanel risk={c.risk} /> : null}

      {c.analysisCompletedAt === null ? (
        <p className="rounded-r-panel border-l-2 border-signal bg-signal-soft px-4 py-2.5 text-meta text-signal">
          The code hasn't been analysed yet, so what depends on these files is unknown.{" "}
          <Link to="/codebase" className="underline underline-offset-2">
            Open Codebase to analyse it
          </Link>
          .
        </p>
      ) : null}

      {c.decisionChecks.length > 0 ? <DecisionChecks checks={c.decisionChecks} /> : null}

      {c.risk && c.risk.level !== "high" ? <RiskPanel risk={c.risk} /> : null}

      <div className="grid items-start gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1fr)_26rem] 2xl:grid-cols-[minmax(0,1fr)_30rem]">
      <div className="min-w-0 space-y-10">
      <section aria-labelledby="changed-heading" className="min-w-0">
        <h2 id="changed-heading" className="border-b border-line pb-3 text-section font-semibold">
          Changed ({c.changed.length}
          {c.changedTruncated ? "+" : ""})
        </h2>
        <ul className="mt-3 divide-y divide-line text-ui">
          {c.changed.map((f) => (
            <ChangedRow key={f.path} f={f} />
          ))}
        </ul>
        {c.changedTruncated ? <p className="mt-2 text-meta text-muted">More files changed than are listed here.</p> : null}
      </section>

      <section aria-labelledby="affected-heading" className="min-w-0">
        <h2 id="affected-heading" className="border-b border-line pb-3 text-section font-semibold">
          Files that depend on the change ({c.affected.length}
          {c.affectedTruncated ? "+" : ""})
        </h2>
        {c.affected.length === 0 ? (
          <p className="mt-3 text-ui text-muted">No other file imports the changed files, as far as static analysis can see.</p>
        ) : (
          <div className="mt-3 space-y-5">
            {direct.length > 0 ? <AffectedGroup title="Import a changed file directly" items={direct} /> : null}
            {further.length > 0 ? <AffectedGroup title="Reach it through other files" items={further} /> : null}
          </div>
        )}
      </section>
      </div>

      <div className="min-w-0 space-y-10 xl:border-l xl:border-line xl:pl-10">
      <section aria-labelledby="tests-heading" className="min-w-0">
        <h2 id="tests-heading" className="border-b border-line pb-3 text-section font-semibold">
          Tests worth running
        </h2>
        {c.relatedTests.length === 0 ? (
          <p className="mt-3 text-ui text-muted">Buddy found no test related to the changed files.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line text-ui">
            {c.relatedTests.map((t) => (
              <li key={`${t.path}.${t.forFile}`} className="py-2">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate font-mono text-meta">{t.path}</span>
                  <OriginTag origin={t.origin} />
                </div>
                <p className="text-micro text-faint">
                  for {t.forFile} — {t.reason}
                </p>
              </li>
            ))}
          </ul>
        )}
        <TestEvidence evidence={c.testEvidence} />
      </section>

      {otherNotes.length > 0 ? (
        <section aria-labelledby="notes-heading" className="min-w-0">
          <h2 id="notes-heading" className="border-b border-line pb-3 text-section font-semibold">
            Notes about these files
          </h2>
          <ul className="mt-3 divide-y divide-line text-ui">
            {otherNotes.map((m) => (
              <li key={`${m.id}.${m.path}`}>
                <Link to={`/memory?m=${m.id}`} className="flex items-baseline justify-between gap-4 py-2 transition-colors hover:text-fg hover:underline">
                  <span className="min-w-0 truncate">
                    {m.title}
                    {!m.verified ? <span className="ml-2 text-micro text-signal">awaiting review</span> : null}
                  </span>
                  <span className="min-w-0 max-w-[45%] truncate font-mono text-micro text-faint">{m.path}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {c.analysisCompletedAt ? <p className="text-micro text-faint">Dependencies are from the code analysis made {timeAgo(c.analysisCompletedAt)}.</p> : null}
      </div>
      </div>
    </div>
  );
}

function DecisionChecks({ checks }: { checks: DecisionCheck[] }) {
  return (
    <section aria-labelledby="decisions-heading" className="rounded-r-panel border-l-2 border-signal bg-signal-soft py-4 pl-5 pr-5 sm:pl-6">
      <h2 id="decisions-heading" className="text-section font-semibold">
        Decisions this change touches ({checks.length})
      </h2>
      <p className="mt-1 text-meta text-muted">These notes are about files you changed. Buddy can't tell whether the change agrees with them — read each one against the change.</p>
      <ul className="mt-3 divide-y divide-line text-ui">
        {checks.map((d) => (
          <li key={d.id} className="py-2.5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <CategoryBadge category={d.category} />
              <Link to={`/memory?m=${d.id}`} className="min-w-0 font-medium transition-colors hover:text-fg hover:underline">
                {d.title}
              </Link>
              {!d.verified ? <span className="text-micro text-signal">awaiting review</span> : null}
              {d.status === "outdated" ? <span className="text-micro text-faint">marked outdated</span> : null}
            </div>
            <p className="mt-1 whitespace-pre-line text-meta text-muted">{d.excerpt}</p>
            <p className="mt-1 font-mono text-micro text-faint">
              about {d.paths.map((p) => (d.deletedPaths.includes(p) ? `${p} (deleted)` : p)).join(", ")}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STATUS_STYLE: Record<ChangedFile["status"], string> = {
  modified: "text-signal",
  added: "text-ok",
  untracked: "text-ok",
  deleted: "text-danger",
  renamed: "text-fg",
};

function ChangedRow({ f }: { f: ChangedFile }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
      <span className={cn("w-20 shrink-0 text-micro", STATUS_STYLE[f.status])}>{f.status}</span>
      <span className="min-w-[min(100%,14rem)] flex-1 truncate font-mono text-meta">
        {f.path}
        {f.isTest ? <span className="ml-2 text-micro text-faint">test</span> : null}
      </span>
      <span className="shrink-0 font-mono text-micro tabular-nums text-muted">
        {f.added !== null || f.removed !== null ? (
          <>
            <span className="text-ok">+{f.added ?? 0}</span> <span className="text-danger">−{f.removed ?? 0}</span>
          </>
        ) : null}
      </span>
      <span className="w-36 shrink-0 text-right text-micro text-muted">{f.analyzed ? plural(f.directDependents, "direct dependent") : "not analysed"}</span>
    </li>
  );
}

function AffectedGroup({ title, items }: { title: string; items: ChangeAnalysis["affected"] }) {
  return (
    <div>
      <h3 className="text-meta font-medium">
        {title} ({items.length})
      </h3>
      <ul className="mt-1.5 divide-y divide-line text-ui">
        {items.map((a) => (
          <li key={a.path} className="flex items-baseline justify-between gap-4 py-1.5">
            <span className="min-w-0 truncate font-mono text-meta">
              {a.path}
              {a.isTest ? <span className="ml-2 text-micro text-faint">test</span> : null}
            </span>
            <span className="min-w-0 max-w-[55%] truncate font-mono text-micro text-faint">{a.distance === 1 ? "imports" : `${a.distance} steps from`} {a.via}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TestEvidence({ evidence }: { evidence: ChangeAnalysis["testEvidence"] }) {
  if (!evidence.changedAt) return null;
  let text: string;
  let tone = "text-muted";
  if (!evidence.testRunObserved) text = "No command that looked like a test run has been recorded since the latest change.";
  else if (evidence.lastResult === "passed") {
    text = `A command that looked like a test run passed ${evidence.lastAt ? timeAgo(evidence.lastAt) : ""} after the latest change.`;
    tone = "text-ok";
  } else if (evidence.lastResult === "failed") {
    text = `A command that looked like a test run failed ${evidence.lastAt ? timeAgo(evidence.lastAt) : ""} after the latest change.`;
    tone = "text-danger";
  } else text = "A command that looked like a test run was recorded after the latest change, but the agent doesn't report whether it passed.";
  return <p className={cn("mt-3 text-meta", tone)}>{text}</p>;
}
