import { Fragment, type ReactNode } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import type { ChangeAnalysis, ChangedFile } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { arrowList } from "@/lib/arrowList";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { STATUS_MARK } from "./investigation";

export const STATUS_TONE: Record<ChangedFile["status"], string> = {
  modified: "text-signal",
  added: "text-ok",
  untracked: "text-ok",
  deleted: "text-danger",
  renamed: "text-accent",
};

/** A path that may wrap only after a slash, so a long one breaks between folders, not inside a name. */
export function BreakablePath({ path }: { path: string }) {
  const parts = path.split("/");
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {p}
          {i < parts.length - 1 ? (
            <>
              /<wbr />
            </>
          ) : null}
        </Fragment>
      ))}
    </>
  );
}

interface RailProps {
  c: ChangeAnalysis;
  branch: string | null;
  /** The open file, or "" for the whole change. */
  selected: string;
  onSelect: (path: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
}

/** The files of the change, the whole change first; ↑↓ moves through them and opens each. */
export function ChangesRail({ c, branch, selected, onSelect, refreshing, onRefresh }: RailProps) {
  const lines = c.changed.reduce((sum, f) => ({ added: sum.added + (f.added ?? 0), removed: sum.removed + (f.removed ?? 0) }), { added: 0, removed: 0 });
  return (
    <aside aria-label="Changed files" className="min-h-0 min-w-0 border-line tabs:flex tabs:flex-col tabs:border-r tabs:bg-bar">
      <div className="flex items-start gap-3 px-4 pb-3 pt-6 sm:px-5">
        <div className="min-w-0 flex-1">
          <h1 className="text-lead font-bold">Uncommitted changes</h1>
          <p className="mt-1 text-meta text-muted">
            {plural(c.changed.length, "file")}
            {c.changedTruncated ? "+" : ""}
            {branch ? (
              <>
                {" "}
                on <span className="font-mono text-fg">{branch}</span>
              </>
            ) : null}{" "}
            · {c.analysisCompletedAt ? `analysed ${timeAgo(c.analysisCompletedAt)}` : "code not analysed"}
          </p>
        </div>
        <Button size="sm" variant="ghost" className="-mr-2 shrink-0" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          Refresh
        </Button>
      </div>

      <div className="min-h-0 flex-1 px-2 pb-3 max-tabs:max-h-[26rem] max-tabs:overflow-y-auto tabs:overflow-y-auto" onKeyDown={arrowList(onSelect)}>
        <ul className="space-y-0.5">
          <li>
            <Row id="" selected={selected === ""} onSelect={onSelect}>
              <span aria-hidden className="pt-px font-mono text-meta font-semibold text-muted">∑</span>
              <span className="min-w-0">
                <span className="block text-ui font-semibold text-fg">The whole change</span>
                <span className="block text-meta text-faint">Decisions, what it could affect, notes</span>
              </span>
              <span className="font-mono text-meta tabular-nums text-muted">
                <span className="text-ok">+{lines.added}</span> <span className="text-danger">−{lines.removed}</span>
              </span>
            </Row>
          </li>
          {c.changed.map((f) => (
            <li key={f.path}>
              <FileRow f={f} selected={selected === f.path} onSelect={onSelect} />
            </li>
          ))}
        </ul>
        {c.changedTruncated ? <p className="px-3 pt-3 text-meta text-faint">More files changed than are listed here: Buddy reads the first {c.changed.length}.</p> : null}
      </div>

      <p aria-hidden className="hidden items-center gap-x-1.5 border-t border-line px-5 py-3 text-meta text-faint tabs:flex">
        <Key>↑</Key>
        <Key>↓</Key> move through files
      </p>
    </aside>
  );
}

function FileRow({ f, selected, onSelect }: { f: ChangedFile; selected: boolean; onSelect: (id: string) => void }) {
  const mark = STATUS_MARK[f.status];
  return (
    <Row id={f.path} selected={selected} onSelect={onSelect}>
      <span title={mark.word} aria-hidden className={cn("pt-px font-mono text-meta font-semibold", STATUS_TONE[f.status])}>
        {mark.letter}
      </span>
      <span className="min-w-0">
        <span className="sr-only">{mark.word}: </span>
        <span className={cn("block break-words font-mono text-meta text-fg", f.status === "deleted" && "text-muted")}>
          <BreakablePath path={f.path} />
        </span>
        {f.isTest ? <span className="block text-meta text-faint">a test file</span> : null}
      </span>
      <span className="whitespace-nowrap font-mono text-meta tabular-nums text-muted">
        {f.added !== null && f.added > 0 ? <span className="text-ok">+{f.added}</span> : null}
        {f.added !== null && f.added > 0 && f.removed ? " " : null}
        {f.removed ? <span className="text-danger">−{f.removed}</span> : null}
      </span>
    </Row>
  );
}

function Row({ id, selected, onSelect, children }: { id: string; selected: boolean; onSelect: (id: string) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      data-row={id}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(id)}
      className={cn("relative grid w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-2.5 rounded-row px-3 py-2 text-left transition-colors duration-[120ms]", selected ? "bg-selected" : "hover:bg-hover")}
    >
      {selected ? <span aria-hidden className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-accent" /> : null}
      {children}
    </button>
  );
}

function Key({ children }: { children: ReactNode }) {
  return <kbd className="rounded-[4px] bg-raised px-1.5 py-px font-mono text-meta text-muted">{children}</kbd>;
}
