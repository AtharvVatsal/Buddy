import { FileCode2, FolderTree } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type { AutoReindexStatus, IndexRun, IndexSummary } from "@buddy/shared";
import { ArchitectureView, type CodebaseFrame } from "@/features/architecture/ArchitectureView";
import { FolderView } from "@/features/codebase/FolderView";
import { CodeStructure } from "@/features/codebase/CodeStructure";
import { IndexGate } from "@/features/indexing/IndexGate";
import { IndexFailure, IndexFootnote, IndexProgress, ReindexButton } from "@/features/indexing/IndexParts";
import { LanguageBar, formatShare, toSlices } from "@/features/indexing/LanguageBar";
import { useIndex } from "@/features/indexing/useIndex";
import { useCurrentProject } from "@/features/projects/queries";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { PageHeader } from "@/layout/PageHeader";

export function CodebasePage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <CodebaseContent projectId={project.id} projectName={project.name} missing={project.pathStatus === "missing"} />;
}

const VIEWS = [
  { id: "architecture", label: "Architecture" },
  { id: "structure", label: "Files and structure" },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];

/**
 * The page's two views as tabs; the chosen one is kept in the address, so it survives a reload and can be linked. On
 * the architecture studio's floating bar they are a compact segmented pair.
 */
function Tabs({ view, onChange, compact = false }: { view: ViewId; onChange: (v: ViewId) => void; compact?: boolean }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (ev: KeyboardEvent, i: number) => {
    if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
    ev.preventDefault();
    const next = (i + (ev.key === "ArrowRight" ? 1 : VIEWS.length - 1)) % VIEWS.length;
    onChange(VIEWS[next]!.id);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label="Codebase views" className={compact ? "flex shrink-0 gap-0.5 rounded-control bg-canvas p-0.5" : "flex gap-1 border-b border-line"}>
      {VIEWS.map((v, i) => (
        <button
          key={v.id}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          id={`codebase-tab-${v.id}`}
          aria-selected={view === v.id}
          aria-controls={`codebase-panel-${v.id}`}
          tabIndex={view === v.id ? 0 : -1}
          onClick={() => onChange(v.id)}
          onKeyDown={(ev) => onKey(ev, i)}
          className={
            compact
              ? cn("h-7 rounded-[5px] px-3 text-meta transition-colors duration-[120ms]", view === v.id ? "bg-raised font-semibold text-fg" : "text-muted hover:text-fg")
              : view === v.id
              ? "-mb-px border-b-2 border-accent px-3.5 pb-2.5 pt-1 text-ui font-semibold text-fg"
              : "-mb-px border-b-2 border-transparent px-3.5 pb-2.5 pt-1 text-ui text-muted transition-colors duration-[120ms] hover:border-line-strong hover:text-fg"
          }
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

function CodebaseContent({ projectId, projectName, missing }: { projectId: string; projectName: string; missing: boolean }) {
  const index = useIndex(projectId);
  const { run, start, isRunning, autoReindex } = index;
  const [params, setParams] = useSearchParams();
  const view: ViewId = params.get("view") === "structure" ? "structure" : "architecture";
  const show = (v: ViewId) => setParams(v === "architecture" ? {} : { view: v }, { replace: true });
  // a folder opened from the architecture diagram; the Architecture tab uses the same key for its level
  const folder = view === "structure" ? params.get("path") || null : null;

  const reindex = run ? <ReindexButton onStart={() => start.mutate()} disabled={isRunning || start.isPending || missing} /> : null;
  const header = (
    <PageHeader
      title="Codebase"
      description="What is in this project, and how its parts depend on each other."
      actions={reindex}
      className={view === "architecture" ? "max-w-[1600px]" : "max-w-5xl"}
    />
  );
  const panel = { role: "tabpanel", id: `codebase-panel-${view}`, "aria-labelledby": `codebase-tab-${view}` };
  const page = (content: ReactNode) => (
    <>
      {header}
      <div className={view === "architecture" ? "max-w-[1600px] px-4 pb-16 pt-1 sm:px-6 lg:px-10" : "max-w-5xl px-4 pb-16 pt-1 sm:px-6 lg:px-10"}>
        <div className="space-y-6">
          <Tabs view={view} onChange={show} />
          <div {...panel}>{content}</div>
        </div>
      </div>
    </>
  );

  // with an index to draw from, the architecture view is a full-bleed studio; everything else is a page
  if (view === "architecture" && index.hasData && index.summary && run) {
    const frame: CodebaseFrame = {
      plain: (content) => page(content),
      tabs: (
        <>
          <h1 className="sr-only">Codebase</h1>
          <Tabs view={view} onChange={show} compact />
        </>
      ),
      actions: reindex,
      notices:
        isRunning || run.status === "failed" ? (
          <div className="space-y-2 p-1">
            {isRunning ? <IndexProgress run={run} /> : null}
            {run.status === "failed" ? <IndexFailure run={run} onRetry={() => start.mutate()} retrying={start.isPending} /> : null}
          </div>
        ) : null,
      panel,
    };
    return <ArchitectureView projectId={projectId} projectName={projectName} missing={missing} onShowStructure={() => show("structure")} frame={frame} />;
  }

  return page(
    <IndexGate index={index}>
      {({ run, summary }) =>
        view === "architecture" ? null : (
          <div className="space-y-10">
            {folder !== null ? <FolderView key={folder} projectId={projectId} path={folder} onShowAll={() => setParams({ view: "structure" })} /> : null}
            <Breakdown summary={summary} run={run} autoReindex={autoReindex} />
            <CodeStructure projectId={projectId} missing={missing} />
          </div>
        )
      }
    </IndexGate>,
  );
}

function Breakdown({ summary, run, autoReindex }: { summary: IndexSummary; run: IndexRun; autoReindex: AutoReindexStatus | null }) {
  const slices = toSlices(summary.languages, 12);
  return (
    <div className="space-y-10">
      <section aria-labelledby="languages-heading">
        <h2 id="languages-heading" className="text-section font-semibold">
          Languages
        </h2>
        {summary.languages.length === 0 ? (
          <p className="mt-3 text-ui text-muted">No source code recognised. Buddy knows common programming and markup languages.</p>
        ) : (
          <>
            <div className="mt-4">
              <LanguageBar languages={summary.languages} legend={false} />
            </div>
            <table className="mt-4 w-full max-w-xl text-ui">
              <caption className="sr-only">Source languages by lines of code</caption>
              <thead>
                <tr className="border-b border-line text-left text-meta text-muted">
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
          <h2 id="folders-heading" className="flex items-center gap-2 text-section font-semibold">
            <FolderTree className="size-4 text-faint" strokeWidth={1.7} />
            Top-level folders
          </h2>
          {summary.topFolders.length === 0 ? (
            <p className="mt-3 text-ui text-muted">All files sit at the project root.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line/60 text-ui">
              {summary.topFolders.map((f) => (
                <li key={f.name} className="flex items-baseline justify-between gap-4 py-2">
                  <span className="min-w-0 truncate font-mono text-meta">{f.name}/</span>
                  <span className="shrink-0 tabular-nums text-muted">{formatNumber(f.files)} files</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="notable-heading">
          <h2 id="notable-heading" className="flex items-center gap-2 text-section font-semibold">
            <FileCode2 className="size-4 text-faint" strokeWidth={1.7} />
            Notable files
          </h2>
          {summary.notableFiles.length === 0 ? (
            <p className="mt-3 text-ui text-muted">No readme, manifest or CI files found at the project root.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line/60 text-ui">
              {summary.notableFiles.map((f) => (
                <li key={f.path} className="flex items-baseline justify-between gap-4 py-2">
                  <span className="min-w-0 truncate font-mono text-meta">{f.path}</span>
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
