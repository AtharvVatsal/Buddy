import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, ChevronDown, ChevronRight, ChevronUp, Copy, Download, GitCompareArrows, Loader2, Network, Search, ServerCrash, Sparkles, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toMermaid, type ArchitectureDiagram, type ArchitectureNode, type ArchitectureState, type ArchitectureTrace, type ArchitectureViewSummary } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Lead } from "@/components/ui/lead";
import { State } from "@/components/ui/state";
import { FileInspector } from "@/features/codebase/FileInspector";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { ArchitectureCanvas, MinimapShapes, NodeTooltip, placesOf } from "./ArchitectureCanvas";
import { compareMarks, WhatChanged } from "./Compare";
import { Details } from "./Details";
import { download, exportName, standaloneSvg, svgToPng } from "./export";
import { chooseLens, layoutArchitecture, READABLE } from "./layout";
import { useArchitecture, useComparison, useDeleteArchitectureView, useGenerateArchitecture, useTraces } from "./queries";
import { Traces } from "./Traces";
import { TraceSteps } from "./TraceSteps";
import { Viewport, type Insets } from "./Viewport";

/** What the Codebase page puts round this view: its header and tabs on a plain page, or its tabs on the studio's bar. */
export interface CodebaseFrame {
  /** A plain page: the page's header and tabs above `content`, for states without a diagram. */
  plain: (content: ReactNode) => ReactNode;
  /** The page's tabs and its heading, for the studio's floating bar. */
  tabs: ReactNode;
  /** Page-wide actions (Re-index). */
  actions: ReactNode;
  /** Page-wide notes (indexing in progress, or failed), shown under the studio's bar. */
  notices: ReactNode;
  /** The tab panel's attributes, for the studio. */
  panel: HTMLAttributes<HTMLElement>;
}

interface Props {
  projectId: string;
  projectName: string;
  missing: boolean;
  /** Switches the page to the module map, which needs no model. */
  onShowStructure: () => void;
  frame: CodebaseFrame;
}

const errorText = (err: unknown) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : "The Buddy service didn't answer. Try again.");

/** Where a level lives in the address: the overview has no path, a folder's inside has ?path=<folder>. */
const levelSearch = (path: string | null) => (path === null ? "" : `?${new URLSearchParams({ path })}`);

/** What a traced flow lights on the diagram: the components it passes through, and the arrows it follows by step. */
function litOf(trace: ArchitectureTrace, diagram: ArchitectureDiagram): { nodes: Set<string>; edges: Map<string, number[]> } {
  const arrows = new Set(diagram.edges.map((e) => `${e.from}>${e.to}`));
  const edges = new Map<string, number[]>();
  trace.steps.forEach((s, i) => {
    const key = `${s.from}>${s.to}`;
    // a step with no arrow in its direction (inferred, or against the imports) lights only its components
    if (s.from !== s.to && arrows.has(key)) edges.set(key, [...(edges.get(key) ?? []), i + 1]);
  });
  return { nodes: new Set(trace.steps.flatMap((s) => [s.from, s.to])), edges };
}

/** "17 Dec, 15:56": when a kept diagram was made, to tell it from the others. */
const madeOn = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Which kept diagram is shown and which older one it is compared with, both kept in the address. */
interface Kept {
  /** Shows a kept diagram by id, or the newest with null. */
  show: (id: string | null) => void;
  compareWith: string | null;
  compare: (id: string | null) => void;
}

/** How to move between levels: opening a component's inside, or going back to a level above. */
interface Levels {
  open: (node: ArchitectureNode) => void;
  /** The level above this one, or undefined on the overview. */
  up: (() => void) | undefined;
}

/**
 * The project's architecture: the overview made on request by the configured model, and the inside of any of its
 * components, each checked against the code by Buddy. The level shown is kept in the address.
 */
export function ArchitectureView({ projectId, projectName, missing, onShowStructure, frame }: Props) {
  const [params, setParams] = useSearchParams();
  const scope = params.get("path") || null;
  // "view" is taken by the page's tabs; an older diagram is "diagram", the one it's compared with "compare"
  const shown = params.get("diagram") || null;
  const q = useArchitecture(projectId, scope, shown);
  const go = (path: string | null) => setParams(path === null ? {} : { path });
  const set = (changes: Record<string, string | null>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(changes)) {
        if (v === null) next.delete(k);
        else next.set(k, v);
      }
      return next;
    });
  const kept: Kept = { show: (id) => set({ diagram: id, compare: null }), compareWith: params.get("compare") || null, compare: (id) => set({ compare: id }) };

  if (q.isError)
    return frame.plain(
      <State
        tone="danger"
        icon={ServerCrash}
        title={shown !== null ? "Couldn't open that diagram" : scope === null ? "Couldn't load the architecture diagram" : `Couldn't open ${scope}`}
        action={
          <div className="flex flex-wrap gap-2">
            {shown !== null ? (
              <Button size="sm" onClick={() => kept.show(null)}>
                Show the newest
              </Button>
            ) : (
              <Button size="sm" onClick={() => void q.refetch()}>
                Try again
              </Button>
            )}
            {scope !== null && shown === null ? (
              <Button size="sm" variant="secondary" onClick={() => go(null)}>
                Back to the overview
              </Button>
            ) : null}
          </div>
        }
      >
        {errorText(q.error)}
      </State>,
    );
  if (q.isPending)
    // the studio's frame while the diagram loads, so the page doesn't change shape when it arrives
    return (
      <section {...frame.panel} className="canvas-grid relative h-[calc(100dvh-3.5rem)] min-h-[30rem] overflow-hidden">
        <div className="absolute left-4 right-4 top-4 flex flex-wrap items-center gap-3 rounded-row bg-panel/95 p-1.5 shadow-panel md:right-[372px] roomy:right-[436px]">
          {frame.tabs}
          <div className="ml-auto">{frame.actions}</div>
        </div>
        <div aria-busy="true" aria-label="Loading the architecture diagram" className="absolute inset-x-4 bottom-4 top-24 grid gap-4 md:grid-cols-[minmax(0,1fr)_340px] roomy:grid-cols-[minmax(0,1fr)_404px]">
          <Skeleton className="hidden h-full md:block md:opacity-40" />
          <Skeleton className="h-full rounded-panel" />
        </div>
      </section>
    );

  const s = q.data;
  const parent = s.trail.length >= 2 ? s.trail[s.trail.length - 2]!.path : null;
  const levels: Levels = { open: (n) => n.path !== null && go(n.path), up: s.scope === null ? undefined : () => go(parent) };
  if (s.diagram) return <WithDiagram key={s.scope ?? ""} state={s} diagram={s.diagram} projectId={projectId} projectName={projectName} missing={missing} levels={levels} kept={kept} frame={frame} />;
  return frame.plain(
    <div className="space-y-4">
      {s.trail.length > 0 ? <Trail trail={s.trail} /> : null}
      <NoDiagram key={s.scope ?? ""} state={s} projectId={projectId} missing={missing} onShowStructure={onShowStructure} />
    </div>,
  );
}

/** The levels above this one, as links back up; the last is where you are. */
function Trail({ trail }: { trail: ArchitectureState["trail"] }) {
  return (
    <nav aria-label="Architecture levels" className="min-w-0">
      <ol className="flex flex-wrap items-center gap-1 text-ui">
        {trail.map((t, i) => {
          const last = i === trail.length - 1;
          return (
            <li key={t.path ?? ""} className="flex min-w-0 items-center gap-1">
              {i > 0 ? <ChevronRight aria-hidden className="size-3.5 shrink-0 text-faint" /> : null}
              {last ? (
                <span aria-current="page" className="truncate font-semibold text-fg">
                  {t.label}
                </span>
              ) : (
                <Link to={{ search: levelSearch(t.path) }} className="truncate text-muted underline-offset-2 hover:text-fg hover:underline">
                  {t.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** The name of the place a state is about, for its buttons: the folder's label, or nothing for the overview. */
const placeName = (s: ArchitectureState) => (s.scope === null ? null : (s.trail.at(-1)?.label ?? s.scope));

function NoDiagram({ state: s, projectId, missing, onShowStructure }: { state: ArchitectureState; projectId: string; missing: boolean; onShowStructure: () => void }) {
  const place = placeName(s);
  if (s.generating) return <Generating startedAt={s.generating.startedAt} />;
  if (s.scope !== null && s.drawnBy === "buddy" && !s.blocked) return <DrawFromFiles scope={s.scope} place={place!} projectId={projectId} />;
  if (s.blocked)
    return (
      <Lead
        id="diagram-blocked"
        label="Needs your attention"
        tone="danger"
        title={place === null ? "A diagram can't be made yet" : `The inside of ${place} can't be drawn yet`}
        actions={
          <>
            {/Settings/.test(s.blocked) ? (
              <Link to="/settings" className="inline-flex h-9 items-center rounded-control bg-primary px-4 text-ui font-semibold text-primary-ink transition-colors hover:bg-primary-strong">
                Open Settings
              </Link>
            ) : null}
            <Button variant="secondary" onClick={onShowStructure}>
              See the module map
            </Button>
          </>
        }
      >
        <p>{s.blocked}</p>
        <p className="mt-2">The module map on the other tab is drawn from the code alone and needs no model.</p>
      </Lead>
    );
  return (
    <div className="space-y-5">
      {s.failure ? (
        <div role="alert">
          <Lead id="diagram-failed" label="Needs your attention" tone="danger" title="The last attempt to make a diagram failed:">
            <p>{s.failure.message}</p>
          </Lead>
        </div>
      ) : null}
      {place === null ? (
        <State icon={Network} title="No architecture diagram yet">
          The model you set up names the project's main parts from its folders and imports. Buddy then checks every arrow against the code: arrows the imports show are drawn solid, the rest are marked inferred.
        </State>
      ) : (
        <State icon={Network} title={`The inside of ${place} hasn't been drawn yet`}>
          {s.scope}/ holds too many files to draw one by one, so the model you set up names its parts from its folders and imports. Buddy then checks every arrow against the code, as it does for the overview.
        </State>
      )}
      <Generate projectId={projectId} scope={s.scope} label={place === null ? "Make a diagram" : `Make a diagram of ${place}`} disabled={missing} />
    </div>
  );
}

/** A small folder opened for the first time: Buddy draws its files at once, with no model. */
function DrawFromFiles({ scope, place, projectId }: { scope: string; place: string; projectId: string }) {
  const draw = useGenerateArchitecture(projectId);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    draw.mutate({ path: scope, instructions: null });
  }, [draw, scope]);
  if (draw.isError)
    return (
      <State
        tone="danger"
        icon={ServerCrash}
        title={`Couldn't draw the inside of ${place}`}
        action={
          <Button size="sm" onClick={() => draw.mutate({ path: scope, instructions: null })}>
            Try again
          </Button>
        }
      >
        {errorText(draw.error)}
      </State>
    );
  return (
    <p role="status" className="flex items-center gap-2.5 rounded-r-panel border-l-2 border-line-strong bg-surface px-4 py-3 text-ui text-muted">
      <Loader2 className="size-4 shrink-0 animate-spin text-muted" />
      Drawing the files in {scope}/ and the imports between them.
    </p>
  );
}

function Generating({ startedAt }: { startedAt: string }) {
  return (
    <p role="status" className="flex items-start gap-2.5 rounded-r-panel border-l-2 border-line-strong bg-surface px-4 py-3 text-ui text-muted">
      <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-muted" />
      <span>
        Making the diagram, started {timeAgo(startedAt)}. A model on this computer can take a few minutes; you can leave this page and come back.
      </span>
    </p>
  );
}

function Failure({ message, again }: { message: string; again: boolean }) {
  return (
    <p role="alert" className="flex items-start gap-2.5 rounded-r-panel border-l-2 border-danger bg-danger-soft px-4 py-3 text-ui text-danger">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <span>
        The last attempt to make {again ? "a new" : "a"} diagram failed: {message}
      </span>
    </p>
  );
}

/** The button that asks for a diagram, with optional instructions for the model behind a disclosure. */
function Generate({
  projectId,
  scope,
  label,
  disabled,
  instructions = true,
  compact = false,
}: {
  projectId: string;
  scope: string | null;
  label: string;
  disabled: boolean;
  /** Whether the model is asked, so instructions for it can be added. */
  instructions?: boolean;
  compact?: boolean;
}) {
  const generate = useGenerateArchitecture(projectId);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  return (
    <div className={compact ? "flex flex-col items-start gap-2" : "max-w-xl space-y-3"}>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={compact ? "secondary" : "primary"} disabled={disabled || generate.isPending} onClick={() => generate.mutate({ path: scope, instructions: text.trim() || null })}>
          {generate.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          {label}
        </Button>
        {instructions && !open ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
            Add instructions
          </Button>
        ) : null}
      </div>
      {instructions && open ? (
        <label className={compact ? "block w-full text-left" : "block"}>
          <span className="text-meta text-muted">Instructions for the model (optional)</span>
          <textarea
            value={text}
            maxLength={500}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            placeholder="For example: focus on how a payment flows through the system."
            className="mt-1 w-full resize-y rounded-control border border-edge bg-canvas px-2.5 py-2 text-ui placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
          />
        </label>
      ) : null}
      {generate.isError ? (
        <p role="alert" className="text-meta text-danger">
          {errorText(generate.error)}
        </p>
      ) : null}
    </div>
  );
}

/** The line that stands for one kind of arrow, as the canvas draws it. */
const Line = ({ stroke, dash, width = 1.6 }: { stroke: string; dash?: string; width?: number }) => (
  <svg aria-hidden width="24" height="8" className="shrink-0">
    <line x1="1" y1="4" x2="23" y2="4" stroke={stroke} strokeWidth={width} strokeDasharray={dash} strokeLinecap={dash === "2 4" ? "round" : undefined} />
  </svg>
);
const Outline = ({ stroke, dash }: { stroke: string; dash?: string }) => (
  <svg aria-hidden width="24" height="12" className="shrink-0">
    <rect x="1" y="1" width="22" height="10" rx="3" fill="none" stroke={stroke} strokeWidth="1.6" strokeDasharray={dash} />
  </svg>
);

function Legend({ comparing }: { comparing: boolean }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-row bg-panel/95 px-3 py-2.5 text-meta text-muted shadow-panel">
      <span className="flex items-center gap-2.5">
        <Line stroke="var(--color-wire)" />
        Imports found in the code
      </span>
      <span className="flex items-center gap-2.5">
        <Line stroke="var(--color-wire)" dash="2 4" width={2} />
        Found in the code, added by Buddy
      </span>
      <span className="flex items-center gap-2.5">
        <Line stroke="var(--color-interp)" dash="6 5" />
        Inferred, not in the code
      </span>
      {comparing ? (
        <>
          <span className="flex items-center gap-2.5">
            <Outline stroke="var(--color-ok)" />
            Added since the older diagram
          </span>
          <span className="flex items-center gap-2.5">
            <Outline stroke="var(--color-signal)" />
            Renamed
          </span>
          <span className="flex items-center gap-2.5">
            <Outline stroke="var(--color-danger)" dash="4 3" />
            Removed, or a dependency lost
          </span>
        </>
      ) : null}
    </div>
  );
}

/** Picks which kept diagram of this level is shown. */
function Picker({ views, shown, onPick }: { views: ArchitectureViewSummary[]; shown: string; onPick: (id: string | null) => void }) {
  if (views.length < 2) return null;
  return (
    <select
      aria-label="Diagram shown"
      value={shown}
      onChange={(e) => onPick(e.target.value === views[0]!.id ? null : e.target.value)}
      className="h-8 w-full rounded-control border border-line-strong bg-canvas px-2 text-meta text-fg transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
    >
      {views.map((v, i) => (
        <option key={v.id} value={v.id}>
          Made {madeOn(v.createdAt)} {v.model === null ? "by Buddy from the files" : `with ${v.model}`}
          {i === 0 ? " (newest)" : ""}
        </option>
      ))}
    </select>
  );
}

/** Picks an older kept diagram to compare the shown one with; nothing when there is none. */
function ComparePicker({ older, value, onPick }: { older: ArchitectureViewSummary[]; value: string | null; onPick: (id: string | null) => void }) {
  if (older.length === 0) return null;
  return (
    <select
      aria-label="Compare with an older diagram"
      value={value ?? ""}
      onChange={(e) => onPick(e.target.value || null)}
      className="h-8 w-full rounded-control border border-line-strong bg-canvas px-2 text-meta text-fg transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
    >
      <option value="">Compare with…</option>
      {older.map((v) => (
        <option key={v.id} value={v.id}>
          Made {madeOn(v.createdAt)} {v.model === null ? "by Buddy from the files" : `with ${v.model}`}
        </option>
      ))}
    </select>
  );
}

/** Deletes the shown diagram after asking. */
function DeleteDiagram({ projectId, diagram, onDeleted }: { projectId: string; diagram: ArchitectureDiagram; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteArchitectureView(projectId);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) remove.reset();
      }}
    >
      <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" />
        Delete this diagram
      </Button>
      <DialogContent title="Delete this diagram?" description={`The diagram made ${timeAgo(diagram.createdAt)} and the flows traced on it are deleted for good. The code isn't touched. This can't be undone.`}>
        {remove.isError ? (
          <p role="alert" className="mb-3 text-meta text-danger">
            {errorText(remove.error)}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(diagram.id, {
                onSuccess: () => {
                  setOpen(false);
                  onDeleted();
                },
              })
            }
          >
            {remove.isPending ? "Deleting…" : "Delete diagram"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Exports({ diagram, projectName, layout }: { diagram: ArchitectureDiagram; projectName: string; layout: ReturnType<typeof layoutArchitecture> }) {
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(t);
  }, [copied]);
  const run = (work: () => Promise<void>) => () => {
    setProblem(null);
    work().catch((err: unknown) => setProblem(err instanceof Error ? err.message : "That didn't work."));
  };
  return (
    <div className="-ml-2.5 flex flex-wrap items-center gap-1">
      <Button
        size="sm"
        variant="ghost"
        onClick={run(async () => {
          await navigator.clipboard.writeText(toMermaid(diagram, projectName));
          setCopied(true);
        })}
      >
        {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
        {copied ? "Copied" : "Copy Mermaid"}
      </Button>
      <Button size="sm" variant="ghost" onClick={run(async () => download(new Blob([await standaloneSvg(diagram, layout)], { type: "image/svg+xml" }), exportName(projectName, "svg")))}>
        <Download className="size-3.5" />
        Download SVG
      </Button>
      <Button size="sm" variant="ghost" onClick={run(async () => download(await svgToPng(await standaloneSvg(diagram, layout), layout.width, layout.height), exportName(projectName, "png")))}>
        <Download className="size-3.5" />
        Download PNG
      </Button>
      {problem ? (
        <span role="alert" className="text-micro text-danger">
          {problem}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Finds a component by name or path, then selects it and brings it into view. Enter takes the first match; the list
 * is buttons, so Tab reaches each match.
 */
function FindComponent({ diagram, onPick, inputRef }: { diagram: ArchitectureDiagram; onPick: (id: string) => void; inputRef?: RefObject<HTMLInputElement | null> | undefined }) {
  const [text, setText] = useState("");
  const q = text.trim().toLowerCase();
  const matches = q ? diagram.nodes.filter((n) => n.role === "part" && (n.label.toLowerCase().includes(q) || (n.path ?? "").toLowerCase().includes(q))).slice(0, 8) : [];
  const pick = (id: string) => {
    onPick(id);
    setText("");
  };
  return (
    <div className="relative min-w-[11rem] max-w-[17rem] flex-1">
      <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
      <input
        ref={inputRef}
        type="search"
        aria-label="Find a component"
        placeholder="Find a component"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && matches[0]) {
            e.preventDefault();
            pick(matches[0].id);
          } else if (e.key === "Escape" && text) {
            // the first Escape empties the box; the next one reaches the canvas
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setText("");
          }
        }}
        className="h-8 w-full rounded-control border border-line-strong bg-canvas pl-8 pr-2.5 text-meta text-fg placeholder:text-faint transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 [&::-webkit-search-cancel-button]:hidden"
      />
      {q ? (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-row bg-raised p-1 shadow-pop">
          {matches.length === 0 ? (
            <p className="px-2.5 py-1.5 text-meta text-faint">No component matches.</p>
          ) : (
            <ul aria-label="Matching components">
              {matches.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => pick(n.id)} className="block w-full rounded-control px-2.5 py-1.5 text-left hover:bg-hover focus-visible:bg-hover">
                    <span className="block truncate text-meta font-medium text-fg">{n.label}</span>
                    {n.path ? <span className="block truncate font-mono text-micro text-faint">{n.path}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The size of an element, followed as it changes; zero where it can't be watched (tests). */
function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize((s) => (s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/**
 * Below this width the inspector becomes a sheet along the bottom, and the map a single column: a panel beside the
 * drawing would leave it too little room. The same width at which the top bar folds its pages into a menu.
 */
const NARROW = 920;
/** How much of the sheet shows while it is lowered: the selection's name and the start of what follows. */
const SHEET_PEEK = 132;
/** Room kept along the bottom for the zoom controls and the legend. */
const CONTROLS = 72;
/**
 * How long after a component is chosen its lens opens. The component moves when the lens opens; until then it stays
 * under the pointer, so the second click of a double-click (which goes inside) still lands on it.
 */
const LENS_DELAY = 280;

interface StudioProps {
  /** The diagram as drawn: with a comparison's removed components and lost arrows when comparing. */
  drawn: ArchitectureDiagram;
  selected: string | null;
  edge: string | null;
  hovered: string | null;
  highlight: string | null;
  marks: ReturnType<typeof compareMarks>["marks"] | undefined;
  lit: ReturnType<typeof litOf> | undefined;
  levels: Levels;
  onSelect: (id: string | null) => void;
  onSelectEdge: (key: string | null) => void;
  onHover: (id: string | null) => void;
  onBackground: () => void;
  /** The left of the floating bar: the page's tabs, or the full-screen view's title. */
  lead: ReactNode;
  /** The right of the floating bar. */
  actions: ReactNode;
  trail: ArchitectureState["trail"];
  /** Notes under the bar: an older diagram, a comparison, work in progress, failures, staleness. */
  bands: ReactNode[];
  inspector: ReactNode;
  comparing: boolean;
  onFullScreen?: () => void;
  findRef?: RefObject<HTMLInputElement | null>;
  className: string;
  panel?: HTMLAttributes<HTMLElement>;
}

/**
 * The architecture studio: the drawing fills the space, with a bar of tools floating at its top left, the inspector
 * along its right (a sheet along the bottom on a narrow screen), and the zoom and legend along its bottom. The drawing
 * is always fitted into the part of the space those leave free, so nothing that matters sits under a panel.
 */
function Studio(p: StudioProps) {
  const box = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const studio = useSize(box);
  const barSize = useSize(bar);
  const sideSize = useSize(side);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [lensOf, setLensOf] = useState<string | null>(p.selected);
  useEffect(() => {
    if (p.selected === null) return setLensOf(null);
    const t = setTimeout(() => setLensOf(p.selected), LENS_DELAY);
    return () => clearTimeout(t);
  }, [p.selected]);
  const narrow = studio.w > 0 && studio.w < NARROW;
  const edge = narrow ? 10 : 16;

  const insets: Insets = narrow
    ? { top: edge + barSize.h + edge, right: edge, bottom: SHEET_PEEK + CONTROLS, left: edge }
    : { top: edge + barSize.h + 12, right: edge + sideSize.w + edge, bottom: CONTROLS, left: edge };
  const room = (studio.w || 1440) - insets.left - insets.right;

  // on a narrow screen the map becomes one column, unless its columns fit across at a readable size anyway
  const wide = useMemo(() => layoutArchitecture(p.drawn), [p.drawn]);
  const column = narrow && wide.width * READABLE > room;
  const narrowMap = useMemo(() => (column ? layoutArchitecture(p.drawn, { narrow: true }) : null), [p.drawn, column]);
  const layout = narrowMap ?? wide;
  const lens = useMemo(() => (lensOf !== null && lensOf === p.selected ? chooseLens(p.drawn, lensOf, room) : null), [p.drawn, lensOf, p.selected, room]);
  const drawing = lens ?? layout;
  const places = placesOf(layout, lens);
  const fitKey = `${lens ? `lens:${lens.selected}:${lens.vertical}` : "map"}:${narrow}:${column}`;

  return (
    <section ref={box} data-studio {...p.panel} className={cn("relative overflow-hidden bg-bar", p.className)}>
      <Viewport
        width={drawing.width}
        height={drawing.height}
        label="Architecture diagram"
        onBackground={p.onBackground}
        onFullScreen={p.onFullScreen}
        className="absolute inset-0"
        legend={narrow ? undefined : <Legend comparing={p.comparing} />}
        minimap={lens || column ? undefined : <MinimapShapes diagram={p.drawn} layout={layout} />}
        insets={insets}
        fitKey={fitKey}
        readable
        overlay={(toScreen, boxWidth) => (p.hovered && p.hovered !== p.selected ? <NodeTooltip diagram={p.drawn} places={places} id={p.hovered} toScreen={toScreen} boxWidth={boxWidth} /> : null)}
      >
        <ArchitectureCanvas
          diagram={p.drawn}
          layout={layout}
          lens={lens}
          selected={p.selected}
          onSelect={p.onSelect}
          onOpen={p.levels.open}
          onUp={p.levels.up}
          hovered={p.hovered}
          onHover={p.onHover}
          selectedEdge={p.edge}
          onSelectEdge={p.onSelectEdge}
          highlightEdge={p.highlight}
          {...(p.marks ? { marks: p.marks } : {})}
          {...(p.lit ? { lit: p.lit } : {})}
        />
      </Viewport>

      <div ref={bar} className="pointer-events-none absolute space-y-2" style={{ left: edge, top: edge, right: narrow ? edge : edge + sideSize.w + edge }}>
        <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-2 rounded-row bg-panel/95 p-1.5 shadow-panel">
          {p.lead}
          {p.trail.length > 0 ? <Trail trail={p.trail} /> : null}
          <FindComponent diagram={p.drawn} onPick={p.onSelect} inputRef={p.findRef} />
          {p.actions ? <div className="ml-auto flex items-center gap-1">{p.actions}</div> : null}
        </div>
        {p.bands.filter(Boolean).map((b, i) => (
          <div key={i} className="pointer-events-auto max-w-[52rem] overflow-hidden rounded-r-panel bg-panel shadow-panel">
            {b}
          </div>
        ))}
      </div>

      {narrow ? (
        <div
          ref={side}
          className={cn(
            "absolute inset-x-0 bottom-0 flex flex-col rounded-t-sheet bg-panel shadow-pop transition-[height] duration-[240ms] ease-[var(--ease-move)] motion-reduce:transition-none",
            sheetOpen ? "h-[62%]" : "h-[132px]",
          )}
        >
          <button
            type="button"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen((o) => !o)}
            className="flex h-8 shrink-0 items-center justify-center gap-1.5 text-meta text-muted transition-colors hover:text-fg"
          >
            {sheetOpen ? <ChevronDown aria-hidden className="size-4" /> : <ChevronUp aria-hidden className="size-4" />}
            {sheetOpen ? "Show less" : "Show the details"}
          </button>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6">{p.inspector}</div>
        </div>
      ) : (
        <div ref={side} className="absolute bottom-4 right-4 top-4 w-[340px] overflow-y-auto overscroll-contain rounded-panel bg-panel p-5 shadow-panel roomy:w-[404px]">
          {p.inspector}
        </div>
      )}
    </section>
  );
}

function WithDiagram({
  state: s,
  diagram,
  projectId,
  projectName,
  missing,
  levels,
  kept,
  frame,
}: {
  state: ArchitectureState;
  diagram: ArchitectureDiagram;
  projectId: string;
  projectName: string;
  missing: boolean;
  levels: Levels;
  kept: Kept;
  frame: CodebaseFrame;
}) {
  const layout = useMemo(() => layoutArchitecture(diagram), [diagram]);
  const at = s.views.findIndex((v) => v.id === diagram.id);
  const older = at >= 0 ? s.views.slice(at + 1) : [];
  const compareWith = older.some((v) => v.id === kept.compareWith) ? kept.compareWith : null;
  const comparison = useComparison(projectId, compareWith, diagram.id);
  const compared = useMemo(() => (compareWith !== null && comparison.data ? compareMarks(diagram, comparison.data) : null), [compareWith, comparison.data, diagram]);
  const drawn = compared ? compared.diagram : diagram;
  const [selected, setSelectedNode] = useState<string | null>(null);
  const [edge, setEdge] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  // choosing a component and inspecting an arrow are one selection: either replaces the other
  const setSelected = (id: string | null) => {
    setSelectedNode(id);
    setHighlight(null);
    if (id !== null) setEdge(null);
  };
  const selectEdge = (key: string | null) => {
    setEdge(key);
    setHighlight(null);
    if (key !== null) setSelectedNode(null);
  };
  const [inspect, setInspect] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [flow, setFlow] = useState<string | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const flows = useTraces(projectId, diagram.id);
  const chosen = flow !== null ? flows.data?.traces.find((t) => t.id === flow) : undefined;
  const lit = useMemo(() => (chosen ? litOf(chosen, drawn) : undefined), [chosen, drawn]);
  const valid = selected !== null && diagram.nodes.some((n) => n.id === selected) ? selected : null;
  const validEdge = edge !== null && diagram.edges.some((e) => `${e.from}>${e.to}` === edge) ? edge : null;
  const shownHover = hovered !== null && drawn.nodes.some((n) => n.id === hovered) ? hovered : null;

  // Escape clears the selection, then closes the flow, unless a dialog is open (it closes the dialog instead);
  // "/" goes to the search box, as long as nothing else is being typed into
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (full || inspect !== null || document.querySelector('[role="dialog"]')) return;
      if (ev.key === "/") {
        const t = ev.target as HTMLElement | null;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        ev.preventDefault();
        findRef.current?.focus();
        return;
      }
      if (ev.key !== "Escape") return;
      if (valid !== null) setSelected(null);
      else if (validEdge !== null) setEdge(null);
      else setFlow(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full, inspect, valid, validEdge]);

  const navigate = useNavigate();
  const openCode = (n: ArchitectureNode) => {
    if (n.path === null) return;
    if (n.pathKind === "file") setInspect(n.path);
    else navigate({ pathname: "/codebase", search: `?${new URLSearchParams({ view: "structure", path: n.path })}` });
  };
  const place = placeName(s);
  const olderShown = at > 0;
  const comparedMade = older.find((v) => v.id === compareWith)?.createdAt;
  const whole = valid === null && validEdge === null;

  const inspector = (
    <div className="space-y-5">
      {compared ? <WhatChanged diagram={diagram} diff={comparison.data!} /> : null}
      <Details
        projectId={projectId}
        diagram={diagram}
        selected={valid}
        onSelect={setSelected}
        onOpenFile={setInspect}
        onOpen={levels.open}
        onOpenCode={openCode}
        selectedEdge={validEdge}
        onSelectEdge={selectEdge}
        onHighlightEdge={setHighlight}
        made={
          <p className="text-meta text-muted">
            Made {timeAgo(diagram.createdAt)} {diagram.model === null ? "by Buddy from the files" : `with ${diagram.model}`}
          </p>
        }
        instead={chosen ? <TraceSteps trace={chosen} diagram={diagram} onOpenFile={setInspect} onSelect={setSelected} onClose={() => setFlow(null)} /> : undefined}
      />
      {whole ? (
        <>
          <Traces projectId={projectId} viewId={diagram.id} state={flows.data} loadError={flows.error} chosen={chosen ? chosen.id : null} onChoose={setFlow} />
          <section aria-labelledby="this-diagram" className="space-y-3 border-t border-line pt-5">
            <h3 id="this-diagram" className="text-ui font-semibold">
              This diagram
            </h3>
            <Picker views={s.views} shown={diagram.id} onPick={kept.show} />
            <ComparePicker older={older} value={compareWith} onPick={kept.compare} />
            {s.generating ? null : (
              <Generate
                projectId={projectId}
                scope={s.scope}
                label={s.drawnBy === "buddy" ? "Draw again from the files" : place === null ? "Make a new diagram" : `Make a new diagram of ${place}`}
                disabled={missing}
                instructions={s.drawnBy === "model"}
                compact
              />
            )}
            <Exports diagram={diagram} projectName={projectName} layout={layout} />
            <div className="-ml-2.5">
              <DeleteDiagram projectId={projectId} diagram={diagram} onDeleted={() => kept.show(null)} />
            </div>
          </section>
          <p className="border-t border-line pt-4 text-meta text-faint">
            Drag the background to move. Ctrl or ⌘ with the wheel zooms. / finds a component; the arrow keys move between components. Double-click a component with ▸ to go inside.
          </p>
        </>
      ) : null}
    </div>
  );

  const bands: ReactNode[] = [
    frame.notices,
    olderShown ? (
      <div className="flex flex-wrap items-center gap-3 border-l-2 border-line-strong px-4 py-2.5 text-ui text-muted">
        <span>An older diagram, made {timeAgo(diagram.createdAt)}.</span>
        <Button size="sm" variant="secondary" onClick={() => kept.show(null)}>
          Show the newest
        </Button>
      </div>
    ) : null,
    compareWith !== null ? (
      <div className="flex flex-wrap items-center gap-3 border-l-2 border-accent px-4 py-2.5 text-ui">
        <GitCompareArrows aria-hidden className="size-4 shrink-0 text-muted" />
        <span>Comparing with the diagram made {comparedMade ? timeAgo(comparedMade) : "earlier"}.</span>
        {comparison.isPending ? (
          <span role="status" className="flex items-center gap-1.5 text-muted">
            <Loader2 className="size-3.5 animate-spin" /> Comparing…
          </span>
        ) : null}
        {comparison.isError ? (
          <span role="alert" className="text-danger">
            {errorText(comparison.error)}
          </span>
        ) : null}
        <Button size="sm" variant="secondary" onClick={() => kept.compare(null)}>
          Stop comparing
        </Button>
      </div>
    ) : null,
    s.generating ? <Generating startedAt={s.generating.startedAt} /> : null,
    s.failure && !s.generating ? <Failure message={s.failure.message} again /> : null,
    diagram.stale ? (
      <p className="flex items-start gap-2.5 border-l-2 border-signal bg-signal-soft px-4 py-3 text-ui text-signal">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
        <span>
          Out of date: {diagram.stale} {s.drawnBy === "buddy" ? "Draw it again to match the code." : "Make a new diagram to match the code."}
        </span>
      </p>
    ) : null,
  ];

  const shared = {
    drawn,
    selected: valid,
    edge: validEdge,
    hovered: shownHover,
    highlight,
    marks: compared?.marks,
    lit,
    levels,
    onSelect: setSelected,
    onSelectEdge: selectEdge,
    onHover: setHovered,
    onBackground: () => {
      setSelected(null);
      setEdge(null);
    },
    trail: s.trail,
    comparing: compared !== null,
  };

  return (
    <>
      <Studio
        {...shared}
        lead={frame.tabs}
        actions={frame.actions}
        bands={bands}
        inspector={inspector}
        onFullScreen={() => setFull(true)}
        findRef={findRef}
        panel={frame.panel}
        className="h-[calc(100dvh-3.5rem)] min-h-[30rem]"
      />

      <FileInspector projectId={projectId} path={inspect} onClose={() => setInspect(null)} />

      <DialogPrimitive.Root open={full} onOpenChange={setFull}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-scrim/80" />
          <DialogPrimitive.Content className="fixed inset-0 z-[60] flex flex-col focus:outline-none">
            <DialogPrimitive.Description className="sr-only">The diagram on the whole screen. Escape closes it.</DialogPrimitive.Description>
            <Studio
              {...shared}
              lead={<DialogPrimitive.Title className="px-1.5 text-ui font-semibold">Architecture diagram</DialogPrimitive.Title>}
              actions={
                <DialogPrimitive.Close aria-label="Close" className="grid size-8 place-items-center rounded-control text-muted transition-colors hover:bg-raised hover:text-fg">
                  <X className="size-4" />
                </DialogPrimitive.Close>
              }
              bands={[]}
              inspector={inspector}
              className="h-full"
            />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
