import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, ChevronRight, Copy, Download, Loader2, Network, ServerCrash, Sparkles, TriangleAlert, Workflow, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toMermaid, type ArchitectureDiagram, type ArchitectureNode, type ArchitectureState } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { FileInspector } from "@/features/codebase/FileInspector";
import { ApiClientError } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { ArchitectureCanvas } from "./ArchitectureCanvas";
import { Details } from "./Details";
import { download, exportName, standaloneSvg, svgToPng } from "./export";
import { layoutArchitecture } from "./layout";
import { useArchitecture, useGenerateArchitecture } from "./queries";
import { Viewport } from "./Viewport";

interface Props {
  projectId: string;
  projectName: string;
  missing: boolean;
  /** Switches the page to the module map, which needs no model. */
  onShowStructure: () => void;
}

const errorText = (err: unknown) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : "The Buddy service didn't answer. Try again.");

/** Where a level lives in the address: the overview has no path, a folder's inside has ?path=<folder>. */
const levelSearch = (path: string | null) => (path === null ? "" : `?${new URLSearchParams({ path })}`);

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
export function ArchitectureView({ projectId, projectName, missing, onShowStructure }: Props) {
  const [params, setParams] = useSearchParams();
  const scope = params.get("path") || null;
  const q = useArchitecture(projectId, scope);
  const go = (path: string | null) => setParams(path === null ? {} : { path });

  if (q.isError)
    return (
      <State
        tone="danger"
        icon={ServerCrash}
        title={scope === null ? "Couldn't load the architecture diagram" : `Couldn't open ${scope}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void q.refetch()}>
              Try again
            </Button>
            {scope !== null ? (
              <Button size="sm" variant="secondary" onClick={() => go(null)}>
                Back to the overview
              </Button>
            ) : null}
          </div>
        }
      >
        {errorText(q.error)}
      </State>
    );
  if (q.isPending)
    return (
      <div aria-busy="true" aria-label="Loading the architecture diagram" className="space-y-3">
        <Skeleton className="h-5 w-72" />
        <Skeleton className="h-[28rem] w-full" />
      </div>
    );

  const s = q.data;
  const parent = s.trail.length >= 2 ? s.trail[s.trail.length - 2]!.path : null;
  const levels: Levels = { open: (n) => n.path !== null && go(n.path), up: s.scope === null ? undefined : () => go(parent) };
  return (
    <div className="space-y-4">
      {s.trail.length > 0 ? <Trail trail={s.trail} /> : null}
      {s.diagram ? (
        <WithDiagram key={s.scope ?? ""} state={s} diagram={s.diagram} projectId={projectId} projectName={projectName} missing={missing} levels={levels} />
      ) : (
        <NoDiagram key={s.scope ?? ""} state={s} projectId={projectId} missing={missing} onShowStructure={onShowStructure} />
      )}
    </div>
  );
}

/** The levels above this one, as links back up; the last is where you are. */
function Trail({ trail }: { trail: ArchitectureState["trail"] }) {
  return (
    <nav aria-label="Architecture levels">
      <ol className="flex flex-wrap items-center gap-1 text-[13px]">
        {trail.map((t, i) => {
          const last = i === trail.length - 1;
          return (
            <li key={t.path ?? ""} className="flex min-w-0 items-center gap-1">
              {i > 0 ? <ChevronRight aria-hidden className="size-3.5 shrink-0 text-faint" /> : null}
              {last ? (
                <span aria-current="page" className="truncate font-medium text-fg">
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
      <State
        icon={Workflow}
        title={place === null ? "A diagram can't be made yet" : `The inside of ${place} can't be drawn yet`}
        action={
          <div className="flex flex-wrap gap-2">
            {/Settings/.test(s.blocked) ? (
              <Link to="/settings" className="inline-flex h-8 items-center rounded-control bg-accent px-3 text-[13px] font-medium text-canvas hover:bg-accent-strong">
                Open Settings
              </Link>
            ) : null}
            <Button size="sm" onClick={onShowStructure}>
              See the module map
            </Button>
          </div>
        }
      >
        <p>{s.blocked}</p>
        <p className="mt-2">The module map on the other tab is drawn from the code alone and needs no model.</p>
      </State>
    );
  return (
    <div className="space-y-5">
      {s.failure ? <Failure message={s.failure.message} again={false} /> : null}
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
    <p role="status" className="flex items-center gap-2.5 rounded-panel border border-line bg-surface px-4 py-3 text-sm text-muted">
      <Loader2 className="size-4 shrink-0 animate-spin text-accent-strong" />
      Drawing the files in {scope}/ and the imports between them.
    </p>
  );
}

function Generating({ startedAt }: { startedAt: string }) {
  return (
    <p role="status" className="flex items-start gap-2.5 rounded-panel border border-line bg-surface px-4 py-3 text-sm text-muted">
      <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-accent-strong" />
      <span>
        Making the diagram, started {timeAgo(startedAt)}. A model on this computer can take a few minutes; you can leave this page and come back.
      </span>
    </p>
  );
}

function Failure({ message, again }: { message: string; again: boolean }) {
  return (
    <p role="alert" className="flex items-start gap-2.5 rounded-panel border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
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
    <div className={compact ? "flex flex-col items-end gap-2" : "max-w-xl space-y-3"}>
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
        <label className={compact ? "block w-80 text-left" : "block"}>
          <span className="text-[13px] text-muted">Instructions for the model (optional)</span>
          <textarea
            value={text}
            maxLength={500}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            placeholder="For example: focus on how a payment flows through the system."
            className="mt-1 w-full resize-y rounded-control border border-line-strong bg-raised px-2.5 py-2 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
          />
        </label>
      ) : null}
      {generate.isError ? (
        <p role="alert" className="text-[13px] text-danger">
          {errorText(generate.error)}
        </p>
      ) : null}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-col gap-1 rounded-control border border-line bg-surface/90 px-2.5 py-1.5 text-[11.5px] text-muted">
      <span className="flex items-center gap-2">
        <svg aria-hidden width="22" height="6">
          <line x1="0" y1="3" x2="22" y2="3" stroke="var(--color-teal)" strokeWidth="2" />
        </svg>
        Imports found in the code
      </span>
      <span className="flex items-center gap-2">
        <svg aria-hidden width="22" height="6">
          <line x1="0" y1="3" x2="22" y2="3" stroke="var(--color-faint)" strokeWidth="1.5" strokeDasharray="5 4" />
        </svg>
        Inferred, not in the code
      </span>
    </div>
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
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        size="sm"
        variant="ghost"
        onClick={run(async () => {
          await navigator.clipboard.writeText(toMermaid(diagram, projectName));
          setCopied(true);
        })}
      >
        {copied ? <Check className="size-3.5 text-teal" /> : <Copy className="size-3.5" />}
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
        <span role="alert" className="text-[12px] text-danger">
          {problem}
        </span>
      ) : null}
    </div>
  );
}

function WithDiagram({
  state: s,
  diagram,
  projectId,
  projectName,
  missing,
  levels,
}: {
  state: ArchitectureState;
  diagram: ArchitectureDiagram;
  projectId: string;
  projectName: string;
  missing: boolean;
  levels: Levels;
}) {
  const layout = useMemo(() => layoutArchitecture(diagram), [diagram]);
  const [selected, setSelected] = useState<string | null>(null);
  const [inspect, setInspect] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const valid = selected !== null && diagram.nodes.some((n) => n.id === selected) ? selected : null;

  // Escape clears the selection, unless a dialog is open (it closes the dialog instead)
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !full && inspect === null) setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full, inspect]);

  const view = (className: string, fullScreen: boolean) => (
    <Viewport width={layout.width} height={layout.height} label="Architecture diagram" onBackground={() => setSelected(null)} onFullScreen={fullScreen ? undefined : () => setFull(true)} className={className} legend={<Legend />}>
      <ArchitectureCanvas diagram={diagram} layout={layout} selected={valid} onSelect={setSelected} onOpen={levels.open} onUp={levels.up} />
    </Viewport>
  );
  const navigate = useNavigate();
  const openCode = (n: ArchitectureNode) => {
    if (n.path === null) return;
    if (n.pathKind === "file") setInspect(n.path);
    else navigate({ pathname: "/codebase", search: `?${new URLSearchParams({ view: "structure", path: n.path })}` });
  };
  const details = <Details projectId={projectId} diagram={diagram} selected={valid} onSelect={setSelected} onOpenFile={setInspect} onOpen={levels.open} onOpenCode={openCode} />;
  const place = placeName(s);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="pt-1.5 text-[13px] text-muted">
          Made {timeAgo(diagram.createdAt)} {diagram.model === null ? "by Buddy from the files" : `with ${diagram.model}`}
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <Exports diagram={diagram} projectName={projectName} layout={layout} />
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
        </div>
      </div>

      {s.generating ? <Generating startedAt={s.generating.startedAt} /> : null}
      {s.failure && !s.generating ? <Failure message={s.failure.message} again /> : null}
      {diagram.stale ? (
        <p className="flex items-start gap-2.5 rounded-panel border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span>
            Out of date: {diagram.stale} {s.drawnBy === "buddy" ? "Draw it again to match the code." : "Make a new diagram to match the code."}
          </span>
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
        {view("h-[38rem]", false)}
        {details}
      </div>

      <FileInspector projectId={projectId} path={inspect} onClose={() => setInspect(null)} />

      <DialogPrimitive.Root open={full} onOpenChange={setFull}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-canvas/85 backdrop-blur-[2px]" />
          <DialogPrimitive.Content className="fixed inset-3 z-50 flex flex-col rounded-panel border border-line-strong bg-surface p-4 shadow-2xl shadow-black/50 focus:outline-none">
            <div className="flex items-center justify-between gap-3 pb-3">
              <DialogPrimitive.Title className="text-sm font-semibold">Architecture diagram</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">The diagram at full size. Escape closes it.</DialogPrimitive.Description>
              <DialogPrimitive.Close aria-label="Close" className="grid size-8 place-items-center rounded-control text-faint transition-colors hover:bg-raised hover:text-fg">
                <X className="size-4" />
              </DialogPrimitive.Close>
            </div>
            <div className="grid min-h-0 flex-1 gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
              {view("h-full min-h-[20rem]", true)}
              <div className="min-h-0 overflow-y-auto">{details}</div>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}
