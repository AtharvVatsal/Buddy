import { Loader2 } from "lucide-react";
import type { FileDetail, RelatedFile } from "@buddy/shared";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { plural } from "@/lib/format";
import { useFileDetail } from "./queries";

const STATE_TEXT: Record<FileDetail["state"], string | null> = {
  parsed: null,
  syntax_errors: "This file has syntax errors, so what Buddy found in it may be incomplete.",
  too_large: "This file is too large to read into the graph.",
  unreadable: "Buddy could not read this file.",
  unsupported: "Buddy does not read this kind of file, so there is no dependency information for it.",
  not_analyzed: "This file has not been analysed yet. Run the analysis to see what uses it.",
};

/** A file's symbols, imports, dependents and tests — every relationship labelled detected or inferred. */
export function FileInspector({ projectId, path, onClose }: { projectId: string; path: string | null; onClose: () => void }) {
  return (
    <Dialog open={path !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide title={path ?? "File"} description="What Buddy found in this file and how it connects to the rest of the project.">
        {path ? <Body projectId={projectId} path={path} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ projectId, path }: { projectId: string; path: string }) {
  const q = useFileDetail(projectId, path);
  if (q.isPending)
    return (
      <p aria-busy="true" className="flex items-center gap-2 text-sm text-muted">
        <Loader2 className="size-4 animate-spin" /> Reading…
      </p>
    );
  if (q.isError) return <p role="alert" className="text-sm text-danger">Couldn't load this file. It may have been deleted since the last index.</p>;

  const f = q.data;
  const internal = f.imports.filter((i) => i.to);
  const external = [...new Set(f.imports.filter((i) => i.package && !i.to).map((i) => i.package!))];
  const broken = f.imports.filter((i) => !i.to && !i.package);
  const note = STATE_TEXT[f.state];

  return (
    <div className="space-y-5 text-sm">
      <p className="text-[13px] text-muted">
        {f.language ?? "Unknown language"}
        {f.lines !== null ? `, ${plural(f.lines, "line")}` : ""}
        {f.isTest ? ", a test file" : ""}
      </p>
      {note ? <p className="rounded-control border border-signal/30 bg-signal-soft px-3 py-2 text-[13px] text-signal">{note}</p> : null}

      {f.symbols.length > 0 ? (
        <Section title={`Defines (${f.symbols.length})`}>
          <ul className="space-y-0.5">
            {f.symbols.slice(0, 40).map((s) => (
              <li key={`${s.container}.${s.name}.${s.line}`} className="flex items-baseline gap-2">
                <span className="w-16 shrink-0 text-[12px] text-faint">{s.kind}</span>
                <span className={cn("min-w-0 truncate font-mono text-[13px]", !s.exported && "text-muted")}>{s.container ? `${s.container}.` : ""}{s.name}</span>
                <span className="ml-auto shrink-0 text-[12px] tabular-nums text-faint">line {s.line}</span>
              </li>
            ))}
          </ul>
          {f.symbols.length > 40 ? <p className="mt-1 text-[12px] text-faint">and {f.symbols.length - 40} more</p> : null}
        </Section>
      ) : null}

      <Section title={`Imports from the project (${new Set(internal.map((i) => i.to)).size})`} empty="Nothing in the project.">
        {internal.length > 0 ? (
          <ul className="space-y-0.5">
            {[...new Set(internal.map((i) => i.to!))].map((p) => (
              <Path key={p} path={p} tag="detected" />
            ))}
          </ul>
        ) : null}
      </Section>

      {external.length > 0 ? (
        <Section title={`External packages (${external.length})`}>
          <p className="font-mono text-[13px] text-muted">{external.join(", ")}</p>
        </Section>
      ) : null}
      {broken.length > 0 ? (
        <Section title={`Imports Buddy could not match to a file (${broken.length})`}>
          <ul className="space-y-0.5">
            {broken.map((i) => (
              <li key={`${i.specifier}.${i.line}`} className="flex gap-2 font-mono text-[13px] text-signal">
                {i.specifier}
                <span className="text-faint">line {i.line}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title={`Used by (${f.usedBy.length})`} empty="Nothing in the project imports this file, as far as static analysis can see.">
        {f.usedBy.length > 0 ? <RelatedList items={f.usedBy} /> : null}
      </Section>

      <Section title={f.isTest ? "Source file this test is for" : `Related tests (${f.relatedTests.length})`} empty={f.isTest ? "No source file could be matched." : "No related test found."}>
        {f.relatedTests.length > 0 ? <RelatedList items={f.relatedTests} /> : null}
      </Section>
    </div>
  );
}

function Section({ title, empty, children }: { title: string; empty?: string; children?: React.ReactNode }) {
  return (
    <section>
      <h3 className="text-[13px] font-medium">{title}</h3>
      <div className="mt-1.5">{children ?? (empty ? <p className="text-[13px] text-muted">{empty}</p> : null)}</div>
    </section>
  );
}

function Path({ path, tag }: { path: string; tag: "detected" | "inferred" }) {
  return (
    <li className="flex items-baseline gap-2">
      <span className="min-w-0 truncate font-mono text-[13px]">{path}</span>
      <OriginTag origin={tag} />
    </li>
  );
}

function RelatedList({ items }: { items: RelatedFile[] }) {
  return (
    <ul className="space-y-1">
      {items.slice(0, 40).map((r) => (
        <li key={`${r.path}.${r.origin}`}>
          <div className="flex items-baseline gap-2">
            <span className="min-w-0 truncate font-mono text-[13px]">{r.path}</span>
            <OriginTag origin={r.origin} />
          </div>
          {r.origin === "inferred" ? <p className="text-[12px] text-faint">{r.reason}</p> : null}
        </li>
      ))}
      {items.length > 40 ? <li className="text-[12px] text-faint">and {items.length - 40} more</li> : null}
    </ul>
  );
}

/** "detected" = read from the code. "inferred" = a guess from names. Never blurred together. */
export function OriginTag({ origin }: { origin: "detected" | "inferred" }) {
  return (
    <span
      title={origin === "detected" ? "Found in the code (an import statement)" : "Guessed from file names; not found in the code"}
      className={cn("shrink-0 rounded-full border px-1.5 text-[11px]", origin === "detected" ? "border-ok/40 text-ok" : "border-signal/40 text-signal")}
    >
      {origin}
    </span>
  );
}
