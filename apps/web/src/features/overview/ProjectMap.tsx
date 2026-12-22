import { useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import type { ArchitectureDiagram, Project } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { groupHue, groupInk } from "@/features/architecture/ArchitectureCanvas";
import { layoutArchitecture, OUTSIDE } from "@/features/architecture/layout";
import { useArchitecture } from "@/features/architecture/queries";
import { useCodeSummary } from "@/features/codebase/queries";
import { useIndex } from "@/features/indexing/useIndex";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { useElementSize } from "@/lib/useElementSize";
import { fitPreview, type PreviewFit } from "./preview";
import { diagramNote, isRead, readingSteps, type DiagramNote, type ReadingStep, type StepState } from "./setup";

const LINK = "font-medium text-accent underline-offset-2 hover:underline";

/**
 * The right of the Overview: the project's architecture as a small map when one has been drawn; until then, what
 * Buddy is doing for the project and what each step needs from the developer.
 */
export function ProjectMap({ project }: { project: Project }) {
  const arch = useArchitecture(project.id, null);
  if (arch.isPending) {
    return (
      <div aria-busy="true" className="space-y-3">
        <LoadingNote>Loading the map…</LoadingNote>
        <Skeleton className="h-[330px] w-full rounded-panel" />
      </div>
    );
  }
  const d = arch.data?.diagram;
  if (d) return <MapPreview diagram={d} />;
  const a = arch.data;
  const note: DiagramNote = a
    ? diagramNote({ generating: a.generating !== null, failure: a.failure?.message ?? null, blocked: a.blocked })
    : { title: "Couldn't load the architecture map", detail: "Buddy couldn't read whether one exists. The Codebase page shows it if it does.", action: { label: "Open Codebase", to: "/codebase" }, tone: "danger" };
  return <WithoutMap project={project} note={note} />;
}

function captionOf(d: ArchitectureDiagram): string {
  const parts = d.nodes.filter((n) => n.role === "part").length;
  const found = d.edges.filter((e) => e.origin === "detected").length;
  const arrows = d.edges.length === 0 ? "no arrows" : found === d.edges.length ? `${plural(d.edges.length, "arrow")}, all found in the imports` : `${plural(d.edges.length, "arrow")}, ${found} found in the imports and ${d.edges.length - found} inferred`;
  const by = d.madeBy === "model" ? `drawn by ${d.model ?? "a model"}` : "drawn by Buddy from the files";
  return `The map: ${plural(parts, "component")}, ${arrows}. ${by[0]!.toUpperCase()}${by.slice(1)} ${timeAgo(d.createdAt)}.`;
}

function MapPreview({ diagram }: { diagram: ArchitectureDiagram }) {
  const box = useRef<HTMLDivElement>(null);
  const { w } = useElementSize(box);
  const H = w < 640 ? 330 : 440;
  const layout = useMemo(() => layoutArchitecture(diagram), [diagram]);
  const fit = w > 0 ? fitPreview(diagram, layout, w, H) : null;
  const caption = captionOf(diagram);

  return (
    <section aria-labelledby="map-heading" className="min-w-0">
      <h2 id="map-heading" className="sr-only">
        Architecture
      </h2>
      <div ref={box} className="w-full" style={fit?.mode === "map" ? { height: H } : undefined}>
        {fit?.mode === "map" ? (
          <Link to="/codebase" aria-label={`Open the map. ${caption}`} className="block h-full rounded-panel transition-colors hover:bg-surface/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <MapDrawing diagram={diagram} layout={layout} fit={fit} width={w} height={H} />
          </Link>
        ) : fit?.mode === "list" ? (
          <MapList diagram={diagram} layout={layout} />
        ) : null}
      </div>
      <p className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-meta text-faint">
        <span>{caption}</span>
        <Link to="/codebase" className={cn(LINK, "text-ui")}>
          Open the map
        </Link>
      </p>
    </section>
  );
}

function MapDrawing({ diagram: d, layout, fit, width, height }: { diagram: ArchitectureDiagram; layout: ReturnType<typeof layoutArchitecture>; fit: Extract<PreviewFit, { mode: "map" }>; width: number; height: number }) {
  const s = fit.scale;
  const groupIndex = new Map(d.groups.map((g, i) => [g.id, i]));
  return (
    <svg aria-hidden width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block">
      <defs>
        <marker id="ov-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth={8 / s} markerHeight={8 / s} orient="auto">
          <path d="M0 0l10 5-10 5z" fill="var(--color-wire)" />
        </marker>
      </defs>
      <g transform={`translate(${fit.dx} ${fit.dy}) scale(${s})`}>
        {layout.groups.map((g) => {
          const outside = g.id === OUTSIDE;
          const i = groupIndex.get(g.id) ?? 0;
          return (
            <g key={g.id}>
              <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={16} fill={outside ? "none" : groupHue(i)} fillOpacity={outside ? undefined : 0.06} stroke={outside ? "var(--color-line-strong)" : groupHue(i)} strokeOpacity={outside ? 1 : 0.35} strokeWidth={1 / s} strokeDasharray={outside ? `${6 / s} ${5 / s}` : undefined} />
              {fit.title ? (
                <text x={g.x + 16} y={g.y + fit.title.baseline} fontSize={fit.title.size} fontWeight={650} fill={outside ? "var(--color-muted)" : groupInk(i)}>
                  {g.label}
                </text>
              ) : null}
            </g>
          );
        })}
        {layout.edges.map((e) => {
          const edge = d.edges.find((x) => x.from === e.from && x.to === e.to);
          const dash = edge?.origin === "inferred" ? `${6 / s} ${5 / s}` : edge?.addedByBuddy ? `${2 / s} ${4 / s}` : undefined;
          return <path key={`${e.from}>${e.to}`} d={e.path} fill="none" stroke={edge?.origin === "inferred" ? "var(--color-interp)" : "var(--color-wire)"} strokeWidth={1.6 / s} strokeDasharray={dash} markerEnd="url(#ov-arrow)" />;
        })}
        {d.nodes.map((n) => {
          const b = layout.nodes.get(n.id);
          const label = fit.labels.get(n.id);
          if (!b || !label) return null;
          const external = n.kind === "external" || n.kind === "actor";
          const gi = n.group !== null ? groupIndex.get(n.group) : undefined;
          const lineH = label.size * 1.15;
          const y0 = b.y + b.height / 2 - ((label.lines.length - 1) * lineH) / 2 + label.size * 0.36;
          return (
            <g key={n.id}>
              <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={11} fill={external ? "var(--color-canvas)" : "var(--color-panel)"} stroke={external ? "var(--color-faint)" : "var(--color-line-strong)"} strokeWidth={1 / s} strokeDasharray={external ? `${5 / s} ${4 / s}` : undefined} />
              {gi !== undefined ? <rect x={b.x + 6} y={b.y + 12} width={3 / Math.min(1, s * 1.4)} height={b.height - 24} rx={1.5} fill={groupHue(gi)} /> : null}
              <text fontSize={label.size} fontWeight={650} fill="var(--color-fg)">
                {label.lines.map((line, i) => (
                  <tspan key={i} x={b.x + 20} y={y0 + i * lineH}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

/** On a narrow screen a drawing can't be read: the same components, grouped, as text. */
function MapList({ diagram: d, layout }: { diagram: ArchitectureDiagram; layout: ReturnType<typeof layoutArchitecture> }) {
  const groupIndex = new Map(d.groups.map((g, i) => [g.id, i]));
  const boxed = new Set<string>();
  const rows = layout.groups.map((g) => {
    const members = d.nodes.filter((n) => {
      const b = layout.nodes.get(n.id);
      const inside = b && b.x >= g.x && b.y >= g.y && b.x + b.width <= g.x + g.width && b.y + b.height <= g.y + g.height;
      if (inside) boxed.add(n.id);
      return inside;
    });
    return { id: g.id, label: g.label, colour: g.id === OUTSIDE ? "var(--color-muted)" : groupInk(groupIndex.get(g.id) ?? 0), members };
  });
  const loose = d.nodes.filter((n) => !boxed.has(n.id));
  if (loose.length > 0) rows.push({ id: "_loose", label: "Not in a group", colour: "var(--color-muted)", members: loose });
  return (
    <ul aria-label="Components on the map" className="space-y-3">
      {rows.map((r) => (
        <li key={r.id}>
          <p className="text-meta font-semibold" style={{ color: r.colour }}>
            {r.label}
          </p>
          <p className="mt-1 flex flex-wrap gap-1.5">
            {r.members.map((n) => (
              <span key={n.id} className="rounded-control bg-raised px-2.5 py-1 text-ui text-fg">
                {n.label}
              </span>
            ))}
          </p>
        </li>
      ))}
    </ul>
  );
}

const GLYPH: Record<StepState, string> = {
  done: "bg-ok",
  running: "bg-[linear-gradient(90deg,var(--color-signal)_50%,transparent_50%)] shadow-[inset_0_0_0_2px_var(--color-signal)]",
  todo: "shadow-[inset_0_0_0_2px_var(--color-faint)]",
  failed: "bg-danger",
};
const STATE_WORD: Record<StepState, string> = { done: "Done", running: "In progress", todo: "Not started", failed: "Failed" };

/**
 * No diagram. While the project is being read, the two indexing steps lead, because the rest of the Overview waits on
 * them; once it is read they go away. The map itself is an optional enhancement, said in one quiet line either way.
 * Agents and project history are offered where they belong: the latest session and the timeline.
 */
function WithoutMap({ project, note }: { project: Project; note: DiagramNote }) {
  const index = useIndex(project.id);
  const code = useCodeSummary(project.id);
  const steps = readingSteps({ run: index.run, fileCount: index.summary?.fileCount ?? 0, analysis: code.data?.analysis ?? null });
  const read = isRead(steps);
  const reading = steps.some((s) => s.state === "running");
  return (
    <div className="space-y-7">
      {read ? null : (
        <section aria-labelledby="setup-heading" className="max-w-[560px]">
          <h2 id="setup-heading" className="text-lead font-bold">
            {reading ? `Reading ${project.name}` : `${project.name} hasn't been read yet`}
          </h2>
          <p className="mt-1 text-ui text-muted">The Overview fills in from the index: files, languages, imports, what your changes affect.</p>
          <ol aria-label="Indexing" className="mt-4">
            {steps.map((s) => (
              <Step key={s.key} step={s} onIndex={() => index.start.mutate()} indexing={index.start.isPending || index.isRunning || project.pathStatus === "missing"} />
            ))}
          </ol>
        </section>
      )}
      <section aria-labelledby="map-heading" className="rounded-panel border border-dashed border-line-strong px-5 py-4">
        <h2 id="map-heading" className="sr-only">
          Architecture
        </h2>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className={cn("text-ui font-semibold", note.tone === "danger" ? "text-danger" : "text-fg")}>{note.title}</p>
          {note.action ? (
            <Link to={note.action.to} className="text-meta font-medium text-accent underline-offset-2 hover:underline">
              {note.action.label}
            </Link>
          ) : null}
        </div>
        <p className="mt-1 text-meta leading-relaxed text-muted">{note.detail}</p>
      </section>
    </div>
  );
}

function Step({ step, onIndex, indexing }: { step: ReadingStep; onIndex: () => void; indexing: boolean }) {
  const a = step.action;
  return (
    <li className="grid grid-cols-[22px_minmax(0,1fr)] items-start gap-x-3 border-t border-line py-3 sm:grid-cols-[22px_minmax(0,1fr)_auto]">
      <span aria-hidden className={cn("mt-[3px] size-3.5 rounded-full", GLYPH[step.state])} />
      <div className="min-w-0">
        <p className="text-ui font-semibold text-fg">
          {step.title}
          <span className="sr-only">: {STATE_WORD[step.state]}.</span>
        </p>
        <p className={cn("mt-0.5 text-meta leading-relaxed", step.state === "failed" ? "text-danger" : "text-muted")}>{step.detail}</p>
      </div>
      {a ? (
        <div className="col-start-2 mt-2 sm:col-start-3 sm:mt-0">
          <Button size="sm" variant="primary" onClick={onIndex} disabled={indexing}>
            {a.label}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
