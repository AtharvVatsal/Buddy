import { FolderOpen, ServerCrash } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { ApiClientError } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { FileInspector } from "./FileInspector";
import { useFolder } from "./queries";

const errorText = (err: unknown) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : "The Buddy service didn't answer. Try again.");

/** One folder's code files, reached from a component of the architecture diagram; each file opens in the inspector. */
export function FolderView({ projectId, path, onShowAll }: { projectId: string; path: string; onShowAll: () => void }) {
  const q = useFolder(projectId, path);
  const [inspect, setInspect] = useState<string | null>(null);
  const showAll = (
    <Button size="sm" variant="secondary" onClick={onShowAll}>
      Show all files
    </Button>
  );

  return (
    <section aria-labelledby="folder-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="folder-heading" className="font-mono text-[15px] font-semibold tracking-tight [overflow-wrap:anywhere]">
          {path}/
        </h2>
        {q.isError ? null : showAll}
      </div>
      {q.isPending ? (
        <div aria-busy="true" aria-label={`Loading the files in ${path}`} className="space-y-2">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      ) : q.isError ? (
        <State tone="danger" icon={ServerCrash} title={`Couldn't open ${path}/`} action={showAll}>
          {errorText(q.error)}
        </State>
      ) : q.data.files.length === 0 ? (
        <State icon={FolderOpen} title="No code files in this folder">
          Buddy indexes code files only; anything else in {path}/ isn't listed.
        </State>
      ) : (
        <>
          <table className="w-full text-left text-[13px]">
            <thead className="text-[12px] text-faint">
              <tr className="border-b border-line">
                <th className="py-1.5 pr-3 font-medium">File</th>
                <th className="py-1.5 pr-3 font-medium">Language</th>
                <th className="py-1.5 text-right font-medium">Lines</th>
              </tr>
            </thead>
            <tbody>
              {q.data.files.map((f) => (
                <tr key={f.path} className="border-b border-line/60">
                  <td className="py-1.5 pr-3">
                    <button type="button" onClick={() => setInspect(f.path)} className="text-left font-mono text-[12.5px] text-fg underline decoration-faint hover:decoration-fg underline-offset-2 [overflow-wrap:anywhere]">
                      {f.path}
                    </button>
                    {f.isTest ? <span className="ml-2 rounded border border-line-strong px-1.5 py-px text-[11px] text-muted">Test</span> : null}
                  </td>
                  <td className="py-1.5 pr-3 text-muted">{f.language}</td>
                  <td className="py-1.5 text-right tabular-nums text-muted">{f.lines === null ? <span title="Not counted">–</span> : formatNumber(f.lines)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.data.truncated ? (
            <p className="text-[13px] text-faint">
              Showing {formatNumber(q.data.files.length)} of {formatNumber(q.data.total)} files.
            </p>
          ) : null}
        </>
      )}
      <FileInspector projectId={projectId} path={inspect} onClose={() => setInspect(null)} />
    </section>
  );
}
