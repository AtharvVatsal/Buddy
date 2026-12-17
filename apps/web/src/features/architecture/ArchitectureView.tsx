import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, Copy, Download, Loader2, Network, ServerCrash, Sparkles, TriangleAlert, Workflow, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toMermaid, type ArchitectureDiagram, type ArchitectureState } from "@buddy/shared";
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

/** The project's architecture diagram: made on request by the configured model, checked against the code by Buddy. */
export function ArchitectureView({ projectId, projectName, missing, onShowStructure }: Props) {
  const q = useArchitecture(projectId);

  if (q.isError)
    return (
      <State
        tone="danger"
        icon={ServerCrash}
        title="Couldn't load the architecture diagram"
        action={
          <Button size="sm" onClick={() => void q.refetch()}>
            Try again
          </Button>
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
  if (!s.diagram) return <NoDiagram state={s} projectId={projectId} missing={missing} onShowStructure={onShowStructure} />;
  return <WithDiagram state={s} diagram={s.diagram} projectId={projectId} projectName={projectName} missing={missing} />;
}

function NoDiagram({ state: s, projectId, missing, onShowStructure }: { state: ArchitectureState; projectId: string; missing: boolean; onShowStructure: () => void }) {
  if (s.generating) return <Generating startedAt={s.generating.startedAt} />;
  if (s.blocked)
    return (
      <State
        icon={Workflow}
        title="A diagram can't be made yet"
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
      <State icon={Network} title="No architecture diagram yet">
        The model you set up names the project's main parts from its folders and imports. Buddy then checks every arrow against the code: arrows the imports show are drawn solid, the rest are marked inferred.
      </State>
      <Generate projectId={projectId} label="Make a diagram" disabled={missing} />
    </div>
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
function Generate({ projectId, label, disabled, compact = false }: { projectId: string; label: string; disabled: boolean; compact?: boolean }) {
  const generate = useGenerateArchitecture(projectId);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  return (
    <div className={compact ? "flex flex-col items-end gap-2" : "max-w-xl space-y-3"}>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={compact ? "secondary" : "primary"} disabled={disabled || generate.isPending} onClick={() => generate.mutate(text.trim() || null)}>
          {generate.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
          {label}
        </Button>
        {!open ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
            Add instructions
          </Button>
        ) : null}
      </div>
      {open ? (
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

function WithDiagram({ state: s, diagram, projectId, projectName, missing }: { state: ArchitectureState; diagram: ArchitectureDiagram; projectId: string; projectName: string; missing: boolean }) {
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
      <ArchitectureCanvas diagram={diagram} layout={layout} selected={valid} onSelect={setSelected} />
    </Viewport>
  );
  const details = <Details diagram={diagram} selected={valid} onSelect={setSelected} onOpenFile={setInspect} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="pt-1.5 text-[13px] text-muted">
          Made {timeAgo(diagram.createdAt)} {diagram.model === null ? "by Buddy from the files" : `with ${diagram.model}`}
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <Exports diagram={diagram} projectName={projectName} layout={layout} />
          {s.generating ? null : <Generate projectId={projectId} label="Make a new diagram" disabled={missing} compact />}
        </div>
      </div>

      {s.generating ? <Generating startedAt={s.generating.startedAt} /> : null}
      {s.failure && !s.generating ? <Failure message={s.failure.message} again /> : null}
      {diagram.stale ? (
        <p className="flex items-start gap-2.5 rounded-panel border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span>Out of date: {diagram.stale} Make a new diagram to match the code.</span>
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
