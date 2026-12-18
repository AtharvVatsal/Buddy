import { Braces, Loader2, Network, RefreshCw, Search, ServerCrash } from "lucide-react";
import { useState } from "react";
import type { CodeModule, CodeSummary } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { cn } from "@/lib/cn";
import { formatNumber, plural, timeAgo } from "@/lib/format";
import { FileInspector } from "./FileInspector";
import { ModuleGraph } from "./ModuleGraph";
import { useAnalyze, useCodeSummary, useModuleMap, useSymbolSearch } from "./queries";

/** How the project fits together: the module map, symbol search and a way into any file. */
export function CodeStructure({ projectId, missing }: { projectId: string; missing: boolean }) {
  const summary = useCodeSummary(projectId);
  const analyze = useAnalyze(projectId);
  const [inspect, setInspect] = useState<string | null>(null);
  const s = summary.data;
  const finished = s?.analysis?.status === "completed" ? s.analysis.finishedAt : null;
  const running = s?.analysis?.status === "running";

  return (
    <section aria-labelledby="structure-heading" className="space-y-6 border-t border-line pt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="structure-heading" className="flex items-center gap-2 text-section font-semibold">
            <Network className="size-4 text-faint" strokeWidth={1.7} />
            Code structure
          </h2>
          <p className="mt-1 max-w-xl text-ui text-muted">Which parts of the project depend on which. Read from the source code's imports; nothing is guessed unless it is labelled “inferred”.</p>
        </div>
        {s && !summary.isError ? (
          <Button size="sm" onClick={() => analyze.mutate()} disabled={running || analyze.isPending || missing}>
            {running || analyze.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            {s.analysis ? "Analyse again" : "Analyse code"}
          </Button>
        ) : null}
      </div>

      {summary.isError ? (
        <State
          tone="danger"
          icon={ServerCrash}
          title="Couldn't load the code structure"
          action={
            <Button size="sm" onClick={() => void summary.refetch()}>
              Try again
            </Button>
          }
        >
          The Buddy service didn't answer.
        </State>
      ) : !s ? (
        <div aria-busy="true" aria-label="Loading code structure" className="space-y-3">
          <Skeleton className="h-5 w-72" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : !s.analysis ? (
        <State icon={Braces} title="The code hasn't been read yet">
          Buddy reads TypeScript, JavaScript and Python to see which files import which. It starts by itself after each index; press “Analyse code” to start now.
        </State>
      ) : s.analysis.status === "running" ? (
        <p role="status" aria-busy="true" className="flex items-center gap-2 text-ui text-muted">
          <Loader2 className="size-4 animate-spin" />
          {s.analysis.phase === "linking" ? "Connecting imports to files…" : `Reading code… ${formatNumber(s.analysis.filesParsed + s.analysis.filesUnchanged)} of ${formatNumber(s.analysis.filesTotal)} files`}
        </p>
      ) : s.analysis.status === "failed" ? (
        <State
          tone="danger"
          icon={ServerCrash}
          title="The code analysis stopped"
          action={
            <Button size="sm" onClick={() => analyze.mutate()}>
              Try again
            </Button>
          }
        >
          {s.analysis.error ?? "Something went wrong."}
        </State>
      ) : (
        <Result projectId={projectId} summary={s} analysedAt={finished} onInspect={setInspect} />
      )}

      {analyze.isError ? (
        <p role="alert" className="text-meta text-danger">
          Couldn't start the analysis.
        </p>
      ) : null}
      <FileInspector projectId={projectId} path={inspect} onClose={() => setInspect(null)} />
    </section>
  );
}

function Result({ projectId, summary, analysedAt, onInspect }: { projectId: string; summary: CodeSummary; analysedAt: string | null; onInspect: (path: string) => void }) {
  const modules = useModuleMap(projectId, analysedAt);
  const [selected, setSelected] = useState<string | null>(null);
  const picked = modules.data?.modules.find((m) => m.name === selected) ?? null;
  const i = summary.imports;
  const skipped = summary.skipped.tooLarge + summary.skipped.unreadable;

  return (
    <div className="space-y-8">
      <p className="text-meta leading-relaxed text-muted">
        {summary.analysis?.finishedAt ? `Read ${timeAgo(summary.analysis.finishedAt)}. ` : ""}
        {plural(summary.languages.reduce((n, l) => n + l.files, 0), "file")} ({summary.languages.map((l) => l.language).join(", ") || "none"}), {plural(summary.symbols, "definition")},{" "}
        {formatNumber(i.internal)} imports between project files, {formatNumber(i.external)} from outside packages
        {i.unresolved > 0 ? <span className="text-signal">, {plural(i.unresolved, "import")} that could not be matched to a file</span> : null}.{" "}
        {summary.inferredLinks > 0 ? `${plural(summary.inferredLinks, "test link")} inferred from file names. ` : ""}
        {summary.unsupportedCodeFiles > 0 ? `${plural(summary.unsupportedCodeFiles, "source file")} in other languages ${summary.unsupportedCodeFiles === 1 ? "is" : "are"} not part of this map. ` : ""}
        {skipped > 0 ? `${plural(skipped, "file")} couldn't be read (too large or unreadable). ` : ""}
        {summary.skipped.syntaxErrors > 0 ? `${plural(summary.skipped.syntaxErrors, "file")} had syntax errors and may be incomplete.` : ""}
      </p>

      {modules.isPending ? (
        <Skeleton aria-label="Loading modules" className="h-48 w-full" />
      ) : modules.isError ? (
        <p role="alert" className="text-ui text-danger">
          Couldn't load the module map.
        </p>
      ) : modules.data.modules.filter((m) => m.codeFiles > 0).length === 0 ? (
        <p className="text-ui text-muted">No analysed source files, so there is nothing to map yet.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
          <ModuleGraph modules={modules.data.modules.filter((m) => m.codeFiles > 0)} selected={selected} onSelect={setSelected} />
          <ModulePanel module={picked} total={modules.data.modules.length} truncated={modules.data.truncated} onSelect={setSelected} />
        </div>
      )}

      <SymbolSearch projectId={projectId} onInspect={onInspect} />
    </div>
  );
}

function ModulePanel({ module: m, total, truncated, onSelect }: { module: CodeModule | null; total: number; truncated: boolean; onSelect: (n: string) => void }) {
  if (!m)
    return (
      <aside aria-label="Module details" className="text-meta leading-relaxed text-muted">
        <p>Select a module to see what it depends on and what depends on it. Arrows point from a module to the modules it imports from, so the foundations sit at the bottom.</p>
        {truncated ? <p className="mt-2">Only the largest of {total}+ modules are shown.</p> : null}
        <p className="mt-2">Only imports found in the code are drawn.</p>
      </aside>
    );
  const links = (items: CodeModule["dependsOn"], empty: string) =>
    items.length === 0 ? (
      <p className="text-muted">{empty}</p>
    ) : (
      <ul className="space-y-0.5">
        {items.map((d) => (
          <li key={d.module} className="flex items-baseline justify-between gap-3">
            <button type="button" onClick={() => onSelect(d.module)} className="min-w-0 truncate text-left font-mono text-meta text-fg underline decoration-faint hover:decoration-fg underline-offset-2">
              {d.module}
            </button>
            <span className="shrink-0 text-micro tabular-nums text-faint">{plural(d.imports, "import")}</span>
          </li>
        ))}
      </ul>
    );
  return (
    <aside aria-label="Module details" className="space-y-4 text-meta">
      <div>
        <h3 className="font-mono text-ui font-semibold">{m.name}</h3>
        <p className="mt-0.5 text-muted">
          {plural(m.codeFiles, "source file")}, {plural(m.lines, "line")}, {plural(m.symbols, "definition")}{m.testFiles > 0 ? `, ${plural(m.testFiles, "test file")}` : ""}
        </p>
      </div>
      <div>
        <h4 className="font-medium">Depends on</h4>
        <div className="mt-1">{links(m.dependsOn, "No other module in the project.")}</div>
      </div>
      <div>
        <h4 className="font-medium">Used by</h4>
        <div className="mt-1">{links(m.usedBy, "No other module imports it.")}</div>
      </div>
      {m.packages.length > 0 ? (
        <div>
          <h4 className="font-medium">Main outside packages</h4>
          <p className="mt-1 font-mono text-micro text-muted">{m.packages.map((p) => p.name).join(", ")}</p>
        </div>
      ) : null}
    </aside>
  );
}

function SymbolSearch({ projectId, onInspect }: { projectId: string; onInspect: (path: string) => void }) {
  const [text, setText] = useState("");
  const q = useSymbolSearch(projectId, text);
  const term = text.trim();

  return (
    <div>
      <h3 className="flex items-center gap-2 text-ui font-semibold">
        <Search className="size-4 text-faint" strokeWidth={1.7} />
        Find a definition
      </h3>
      <label className="mt-3 block">
        <span className="sr-only">Function, class or type name</span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Part of a function, class or type name"
          className="h-9 w-full max-w-sm rounded-control border border-edge bg-canvas px-3 text-ui placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
        />
      </label>
      <div aria-live="polite" className="mt-3 text-ui">
        {term.length < 2 ? null : q.isPending ? (
          <p className="text-muted">Searching…</p>
        ) : q.isError ? (
          <p role="alert" className="text-danger">Couldn't search.</p>
        ) : q.data.symbols.length === 0 ? (
          <p className="text-muted">Nothing named like “{term}” in the analysed code.</p>
        ) : (
          <ul className="max-w-2xl divide-y divide-line/60">
            {q.data.symbols.map((s) => (
              <li key={`${s.path}.${s.container}.${s.name}.${s.line}`}>
                <button type="button" onClick={() => onInspect(s.path)} className="flex w-full items-baseline gap-3 rounded-control px-1 py-1.5 text-left transition-colors hover:bg-raised">
                  <span className="w-16 shrink-0 text-micro text-faint">{s.kind}</span>
                  <span className={cn("shrink-0 font-mono text-meta", !s.exported && "text-muted")}>{s.container ? `${s.container}.` : ""}{s.name}</span>
                  <span className="min-w-0 truncate font-mono text-micro text-faint">
                    {s.path}:{s.line}
                  </span>
                </button>
              </li>
            ))}
            {q.data.truncated ? <li className="px-1 py-1.5 text-micro text-faint">More matches exist; use a longer name.</li> : null}
          </ul>
        )}
      </div>
    </div>
  );
}
