import type { Project } from "@buddy/shared";
import { formatBytes, formatNumber } from "@/lib/format";
import { IndexFootnote, ReindexButton } from "./IndexParts";
import { IndexGate } from "./IndexGate";
import { LanguageBar } from "./LanguageBar";
import { useIndex } from "./useIndex";

/** Compact index overview for the project's Overview page. */
export function CodebaseSection({ project }: { project: Project }) {
  const index = useIndex(project.id);
  const { run, start, isRunning, autoReindex } = index;

  return (
    <section aria-labelledby="codebase-heading" className="min-w-0">
      <div className="flex items-center justify-between gap-4">
        <h2 id="codebase-heading" className="text-section font-semibold">
          Codebase
        </h2>
        {run ? <ReindexButton onStart={() => start.mutate()} disabled={isRunning || start.isPending || project.pathStatus === "missing"} /> : null}
      </div>

      <div className="mt-4">
        <IndexGate index={index}>
          {({ run, summary }) => (
            <div className="space-y-4">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                <Figure value={formatNumber(summary.fileCount)} label={summary.fileCount === 1 ? "file" : "files"} />
                <Figure value={formatNumber(summary.totalLines)} label="lines" />
                <Figure value={formatBytes(summary.totalBytes)} label="on disk" />
                {summary.testFileCount > 0 ? <Figure value={formatNumber(summary.testFileCount)} label={summary.testFileCount === 1 ? "test file" : "test files"} /> : null}
              </dl>
              {summary.languages.length > 0 ? <LanguageBar languages={summary.languages} /> : <p className="text-ui text-muted">No source code recognised yet.</p>}
              {run.status !== "running" ? <IndexFootnote run={run} summary={summary} autoReindex={autoReindex} /> : null}
            </div>
          )}
        </IndexGate>
      </div>
    </section>
  );
}

/** A figure and what it counts, read as one phrase ("131,204 lines"); the number carries the weight. */
function Figure({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-row-reverse items-baseline justify-end gap-1.5">
      <dt className="text-meta text-muted">{label}</dt>
      <dd className="text-lead font-semibold tabular-nums tracking-[-0.01em]">{value}</dd>
    </div>
  );
}
