import { FileCode2, FolderTree } from "lucide-react";
import type { AutoReindexStatus, IndexRun, IndexSummary } from "@buddy/shared";
import { CodeStructure } from "@/features/codebase/CodeStructure";
import { IndexGate } from "@/features/indexing/IndexGate";
import { IndexFootnote, ReindexButton } from "@/features/indexing/IndexParts";
import { LanguageBar, formatShare, toSlices } from "@/features/indexing/LanguageBar";
import { useIndex } from "@/features/indexing/useIndex";
import { useCurrentProject } from "@/features/projects/queries";
import { formatNumber } from "@/lib/format";
import { PageHeader } from "@/layout/PageHeader";

export function CodebasePage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <CodebaseContent projectId={project.id} missing={project.pathStatus === "missing"} />;
}

function CodebaseContent({ projectId, missing }: { projectId: string; missing: boolean }) {
  const index = useIndex(projectId);
  const { run, start, isRunning, autoReindex } = index;

  return (
    <>
      <PageHeader
        title="Codebase"
        description="What is in this project, and how its parts depend on each other."
        actions={run ? <ReindexButton onStart={() => start.mutate()} disabled={isRunning || start.isPending || missing} /> : null}
      />
      <div className="max-w-5xl px-6 py-8 lg:px-10">
        <IndexGate index={index}>
          {({ run, summary }) => (
            <div className="space-y-10">
              <Breakdown summary={summary} run={run} autoReindex={autoReindex} />
              <CodeStructure projectId={projectId} missing={missing} />
            </div>
          )}
        </IndexGate>
      </div>
    </>
  );
}

function Breakdown({ summary, run, autoReindex }: { summary: IndexSummary; run: IndexRun; autoReindex: AutoReindexStatus | null }) {
  const slices = toSlices(summary.languages, 12);
  return (
    <div className="space-y-10">
      <section aria-labelledby="languages-heading">
        <h2 id="languages-heading" className="text-[15px] font-semibold tracking-tight">
          Languages
        </h2>
        {summary.languages.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No source code recognised. Buddy knows common programming and markup languages.</p>
        ) : (
          <>
            <div className="mt-4">
              <LanguageBar languages={summary.languages} legend={false} />
            </div>
            <table className="mt-4 w-full max-w-xl text-sm">
              <caption className="sr-only">Source languages by lines of code</caption>
              <thead>
                <tr className="border-b border-line text-left text-[13px] text-muted">
                  <th scope="col" className="py-2 pr-4 font-medium">Language</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Files</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Lines</th>
                  <th scope="col" className="py-2 text-right font-medium">Share</th>
                </tr>
              </thead>
              <tbody>
                {slices.map((s) => (
                  <tr key={s.label} className="border-b border-line/60 last:border-b-0">
                    <td className="py-2 pr-4">
                      <span className="inline-flex items-center gap-2">
                        <span aria-hidden className="size-2 rounded-full" style={{ background: s.color }} />
                        {s.label}
                      </span>
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums text-muted">{formatNumber(s.files)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-muted">{formatNumber(s.lines)}</td>
                    <td className="py-2 text-right tabular-nums text-muted">{formatShare(s.share)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <div className="grid gap-10 md:grid-cols-2">
        <section aria-labelledby="folders-heading">
          <h2 id="folders-heading" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <FolderTree className="size-4 text-faint" strokeWidth={1.7} />
            Top-level folders
          </h2>
          {summary.topFolders.length === 0 ? (
            <p className="mt-3 text-sm text-muted">All files sit at the project root.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line/60 text-sm">
              {summary.topFolders.map((f) => (
                <li key={f.name} className="flex items-baseline justify-between gap-4 py-2">
                  <span className="min-w-0 truncate font-mono text-[13px]">{f.name}/</span>
                  <span className="shrink-0 tabular-nums text-muted">{formatNumber(f.files)} files</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="notable-heading">
          <h2 id="notable-heading" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <FileCode2 className="size-4 text-faint" strokeWidth={1.7} />
            Notable files
          </h2>
          {summary.notableFiles.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No readme, manifest or CI files found at the project root.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line/60 text-sm">
              {summary.notableFiles.map((f) => (
                <li key={f.path} className="flex items-baseline justify-between gap-4 py-2">
                  <span className="min-w-0 truncate font-mono text-[13px]">{f.path}</span>
                  <span className="shrink-0 text-muted">{f.label}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <IndexFootnote run={run} summary={summary} autoReindex={autoReindex} />
    </div>
  );
}
