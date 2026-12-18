import { Box as BoxIcon, Database, Globe, Layers, PlugZap, User, type LucideIcon } from "lucide-react";
import type { ArchitectureDiagram, ArchitectureKind, ArchitectureNode } from "@buddy/shared";
import { plural } from "@/lib/format";
import type { CompareMarks, NodeMark } from "./Compare";
import type { ToScreen } from "./Viewport";
import { NODE_H, NODE_TEXT_INSET, OPEN_MARK_W, smoothPath, textWidth, whereText, type ArchitectureLayout, type Box } from "./layout";

export const KIND_WORDS: Record<ArchitectureKind, string> = {
  component: "component",
  interface: "entry point",
  store: "store",
  queue: "queue",
  external: "outside system",
  actor: "user or caller",
};

const KIND_ICONS: Record<ArchitectureKind, LucideIcon> = {
  component: BoxIcon,
  interface: PlugZap,
  store: Database,
  queue: Layers,
  external: Globe,
  actor: User,
};

export { whereText };

export function nodeName(n: ArchitectureNode, groupLabel: string | null): string {
  if (n.role === "neighbour") return `${n.label}: around this folder. Opens the level above`;
  const kind = `${KIND_WORDS[n.kind]}${groupLabel ? ` in ${groupLabel}` : ""}`;
  const open = n.inside !== null ? "; can be opened" : "";
  if (n.path) return `${n.label}: ${kind}, ${whereText(n)}${n.pathKind === "folder" ? `, ${n.files} code ${n.files === 1 ? "file" : "files"}` : ""}${open}`;
  if (n.packages.length > 0) return `${n.label}: ${kind}, used through ${n.packages.join(", ")}`;
  return `${n.label}: ${kind}`;
}

/** The colour of a group: one of eight layer hues, in the order the groups are listed. */
export const groupHue = (groupIndex: number) => `var(--color-layer-${(groupIndex % 8) + 1})`;
const groupFill = (groupIndex: number) => `var(--color-layer-${(groupIndex % 8) + 1}-soft)`;

/** Cuts text to fit a width, keeping the end of a path (its most telling part) and the start of anything else. */
function fit(text: string, width: number, px: number, keepEnd: boolean): string {
  const max = Math.max(4, Math.floor(width / (px * 0.6)));
  if (text.length <= max) return text;
  return keepEnd ? `…${text.slice(text.length - max + 1)}` : `${text.slice(0, max - 1)}…`;
}

/** How a comparison marks a component: added and renamed by their outline, a removed one as a dashed ghost. */
const MARK_STROKE: Record<NodeMark, string> = { added: "var(--color-ok)", renamed: "var(--color-signal)", removed: "var(--color-danger)" };

/**
 * A component's group shows as a short spine of the group's colour inside its left edge, rather than a coloured
 * outline: the diagram stays calm with many groups, and the outline is left free to say "selected" or "changed".
 */
function Spine({ kind, b, hue }: { kind: ArchitectureKind; b: Box; hue: string }) {
  const pill = kind === "interface" || kind === "actor";
  // a pill's ends are half circles: the spine sits a little inside the left one, as tall as the curve allows there
  const r = b.height / 2;
  const at = pill ? 6 : 1.75;
  const x = b.x + at;
  const inset = pill ? r - Math.sqrt(r * r - (r - at) * (r - at)) + 4 : 9;
  return <path className="arch-spine" d={`M ${x} ${b.y + inset} V ${b.y + b.height - inset}`} stroke={hue} strokeWidth={3} strokeLinecap="round" />;
}

function Shape({ kind, b, selected, hue, neighbour, mark }: { kind: ArchitectureKind; b: Box; selected: boolean; hue: string | null; neighbour: boolean; mark: NodeMark | undefined }) {
  const fill = selected ? "var(--color-accent-soft)" : neighbour || mark === "removed" ? "var(--color-canvas)" : "var(--color-raised)";
  const stroke = selected ? "var(--color-accent)" : mark ? MARK_STROKE[mark] : "var(--color-line-strong)";
  const common = { fill, stroke, strokeWidth: selected || mark ? 1.6 : 1, className: "arch-shape" };
  const spine = hue && !neighbour && mark !== "removed" ? <Spine kind={kind} b={b} hue={hue} /> : null;
  return (
    <g>
      <Outline kind={kind} b={b} neighbour={neighbour} mark={mark} common={common} stroke={stroke} />
      {spine}
    </g>
  );
}

function Outline({
  kind,
  b,
  neighbour,
  mark,
  common,
  stroke,
}: {
  kind: ArchitectureKind;
  b: Box;
  neighbour: boolean;
  mark: NodeMark | undefined;
  common: { fill: string; stroke: string; strokeWidth: number; className: string };
  stroke: string;
}) {
  if (mark === "removed") return <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={8} {...common} strokeDasharray="4 3" />;
  // a box around an opened folder stands for a component of the level above: drawn faint and dashed, whatever it is
  if (neighbour) return <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={8} {...common} strokeDasharray="3 3" />;
  switch (kind) {
    case "interface":
    case "actor":
      return <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={b.height / 2} {...common} strokeDasharray={kind === "actor" ? "4 3" : undefined} />;
    case "external":
      return <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={6} {...common} strokeDasharray="5 3" />;
    case "store":
      // a cylinder: the box with an arc across its top
      return (
        <g>
          <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={10} {...common} />
          <path d={`M ${b.x + 1} ${b.y + 8} Q ${b.x + b.width / 2} ${b.y + 17} ${b.x + b.width - 1} ${b.y + 8}`} fill="none" stroke={stroke} strokeWidth={1} opacity={0.8} />
        </g>
      );
    case "queue":
      return (
        <g>
          <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={4} {...common} />
          <path d={`M ${b.x + 7} ${b.y} V ${b.y + b.height} M ${b.x + b.width - 7} ${b.y} V ${b.y + b.height}`} stroke={stroke} strokeWidth={1} opacity={0.8} />
        </g>
      );
    default:
      return <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={8} {...common} />;
  }
}

interface Props {
  diagram: Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">;
  layout: ArchitectureLayout;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Static drawings (exports) leave out the buttons' focus behaviour. */
  interactive?: boolean;
  /** Opens a component that has an inside (double-click). */
  onOpen?: (node: ArchitectureNode) => void;
  /** Goes to the level above (a box around an opened folder). */
  onUp?: () => void;
  /** While comparing with an older diagram: what was added, renamed or removed, and which dependencies came or went. */
  marks?: CompareMarks;
  /** A traced flow: the components it passes through, and the arrows it follows with their step numbers. */
  lit?: { nodes: Set<string>; edges: Map<string, number[]> };
  /** The component under the pointer or keyboard focus: its arrows are previewed while nothing is selected. */
  hovered?: string | null;
  onHover?: (id: string | null) => void;
  /** The arrow being inspected, as "from>to". */
  selectedEdge?: string | null;
  onSelectEdge?: (key: string | null) => void;
}

/**
 * The diagram as SVG in the app's own colours. Arrows the imports show are solid green; arrows only the model drew are
 * dashed periwinkle, the colour of the model's reading. Selecting a component (or pointing at one, while nothing is
 * selected) lights its arrows and dims the rest; selecting an arrow lights it and its two ends.
 */
export function ArchitectureCanvas({ diagram, layout, selected, onSelect, interactive = true, onOpen, onUp, marks, lit, hovered = null, onHover, selectedEdge = null, onSelectEdge }: Props) {
  const groupLabel = new Map(diagram.groups.map((g) => [g.id, g.label]));
  const groupIndex = new Map(diagram.groups.map((g, i) => [g.id, i]));
  // a preview by pointing only while nothing is chosen, so the picture doesn't jump under a selection
  const preview = selected === null && selectedEdge === null && lit === undefined ? hovered : null;
  const focus = selected ?? preview;
  const touches = (from: string, to: string) => focus !== null && (from === focus || to === focus);
  const [edgeFrom, edgeTo] = selectedEdge ? selectedEdge.split(">") : [null, null];
  const byEdge = new Map(diagram.edges.map((e) => [`${e.from}>${e.to}`, e]));
  // components in reading order, so Tab moves through them top to bottom, left to right
  const order = [...diagram.nodes].sort((a, b) => {
    const p = layout.nodes.get(a.id)!;
    const q = layout.nodes.get(b.id)!;
    return Math.round(p.y) - Math.round(q.y) || p.x - q.x;
  });

  return (
    <>
      <defs>
        {(
          [
            ["detected", "var(--color-ok)"],
            ["inferred", "var(--color-interp)"],
            ["active", "var(--color-accent-strong)"],
            ["lost", "var(--color-danger)"],
          ] as const
        ).map(([k, color]) => (
          <marker key={k} id={`arch-arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
          </marker>
        ))}
      </defs>

      <g aria-hidden>
        {layout.groups.map((g) => {
          const i = groupIndex.get(g.id) ?? 0;
          return (
            <g key={g.id}>
              <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={12} fill="var(--color-surface)" fillOpacity={0.7} stroke="var(--color-line)" />
              <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={12} fill={groupFill(i)} stroke={groupHue(i)} strokeOpacity={0.3} />
              <text x={g.x + 14} y={g.y + 20} fontSize={12} fontWeight={600} fill={groupHue(i)}>
                {fit(g.label, g.width - 28, 12, false)}
              </text>
            </g>
          );
        })}
      </g>

      <g aria-hidden>
        {layout.edges.map((l) => {
          const e = byEdge.get(`${l.from}>${l.to}`);
          if (!e || l.points.length < 2) return null;
          const key = `${l.from}>${l.to}`;
          const steps = lit?.edges.get(key);
          const chosen = key === selectedEdge;
          const active = touches(l.from, l.to) || steps !== undefined || chosen;
          const dim = (selected !== null || lit !== undefined || selectedEdge !== null || preview !== null) && !active;
          const mark = marks?.edges.get(key);
          const kind = active ? "active" : mark === "lost" ? "lost" : e.origin;
          const stroke = active ? "var(--color-accent-strong)" : mark === "lost" ? "var(--color-danger)" : e.origin === "detected" ? "var(--color-ok)" : "var(--color-interp)";
          // the step numbers sit where the arrow's label would, or halfway along it
          const badgeAt = l.labelAt ?? l.points[Math.floor(l.points.length / 2)]!;
          const badge = steps?.join(", ");
          return (
            <g key={key} data-edge={key} opacity={dim ? (preview !== null ? 0.28 : 0.18) : 1} className="transition-opacity duration-150">
              <path
                d={smoothPath(l.points)}
                fill="none"
                pointerEvents="none"
                stroke={stroke}
                strokeWidth={chosen || mark === "gained" ? 2.6 : e.origin === "detected" ? Math.min(2.6, 1.3 + Math.log2(Math.max(1, e.imports)) / 3) : 1.4}
                strokeDasharray={mark === "lost" ? "4 3" : e.origin === "inferred" ? "5 4" : undefined}
                opacity={active || mark ? 1 : e.origin === "detected" ? 0.62 : 0.85}
                markerEnd={`url(#arch-arrow-${kind})`}
              />
              {interactive && onSelectEdge ? (
                // a wide, invisible line over the arrow (after it, so on top), so it is easy to point at
                <path
                  d={smoothPath(l.points)}
                  fill="none"
                  data-hit
                  stroke="transparent"
                  strokeWidth={14}
                  pointerEvents="stroke"
                  className="cursor-pointer"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onSelectEdge(chosen ? null : key);
                  }}
                />
              ) : null}
              {badge ? (
                <g>
                  <rect x={badgeAt.x - (textWidth(badge, 11) + 12) / 2} y={badgeAt.y - 10} width={textWidth(badge, 11) + 12} height={20} rx={10} fill="var(--color-accent-strong)" />
                  <text x={badgeAt.x} y={badgeAt.y + 4} fontSize={11} fontWeight={700} textAnchor="middle" fill="var(--color-canvas)">
                    {badge}
                  </text>
                </g>
              ) : e.label && l.labelAt ? (
                <g>
                  <rect x={l.labelAt.x - (textWidth(e.label, 11.5) + 10) / 2} y={l.labelAt.y - 9} width={textWidth(e.label, 11.5) + 10} height={18} rx={4} fill="var(--color-canvas)" opacity={0.92} />
                  <text x={l.labelAt.x} y={l.labelAt.y + 4} fontSize={11.5} textAnchor="middle" fill={active ? "var(--color-fg)" : "var(--color-muted)"}>
                    {e.label}
                  </text>
                </g>
              ) : null}
            </g>
          );
        })}
      </g>

      {order.map((n) => {
        const b = layout.nodes.get(n.id)!;
        const isSelected = selected === n.id;
        const Icon = KIND_ICONS[n.kind];
        const linked = n.id === focus || diagram.edges.some((e) => touches(e.from, e.to) && (e.from === n.id || e.to === n.id));
        const dim =
          (focus !== null && !linked) || (lit !== undefined && !isSelected && !lit.nodes.has(n.id)) || (selectedEdge !== null && n.id !== edgeFrom && n.id !== edgeTo);
        const neighbour = n.role === "neighbour";
        const hue = !neighbour && n.group !== null && groupIndex.has(n.group) ? groupHue(groupIndex.get(n.group)!) : null;
        const mark = marks?.nodes.get(n.id);
        // a removed component is drawn where it was, to read, not to use
        const ghost = mark === "removed";
        const openable = !neighbour && !ghost && n.inside !== null;
        // a box around an opened folder isn't part of this view: choosing it goes back up
        const select = () => (neighbour ? onUp?.() : onSelect(isSelected ? null : n.id));
        return (
          <g
            key={n.id}
            data-node={n.id}
            {...(interactive && !ghost
              ? {
                  role: "button",
                  tabIndex: 0,
                  ...(neighbour ? {} : { "aria-pressed": isSelected }),
                  "aria-label": nodeName(n, n.group ? (groupLabel.get(n.group) ?? null) : null),
                  onClick: (ev: React.MouseEvent) => {
                    ev.stopPropagation();
                    select();
                  },
                  onDoubleClick: (ev: React.MouseEvent) => {
                    ev.stopPropagation();
                    if (openable) onOpen?.(n);
                  },
                  onKeyDown: (ev: React.KeyboardEvent) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      select();
                    }
                  },
                  onPointerEnter: () => onHover?.(n.id),
                  onPointerLeave: () => onHover?.(null),
                  onFocus: () => onHover?.(n.id),
                  onBlur: () => onHover?.(null),
                  className: "arch-node cursor-pointer outline-none",
                }
              : {})}
            opacity={dim ? (selected === null && preview !== null ? 0.6 : 0.45) : neighbour ? 0.75 : ghost ? 0.55 : 1}
          >
            <Shape kind={n.kind} b={b} selected={isSelected} hue={hue} neighbour={neighbour} mark={mark} />
            <Icon
              x={b.x + 12}
              y={b.y + 11}
              width={14}
              height={14}
              color={neighbour || n.kind === "external" || n.kind === "actor" ? "var(--color-muted)" : (hue ?? "var(--color-fg)")}
              strokeWidth={1.8}
              aria-hidden
            />
            <text x={b.x + 34} y={b.y + 23} fontSize={13} fontWeight={600} fill={neighbour ? "var(--color-muted)" : "var(--color-fg)"}>
              {fit(n.label, b.width - NODE_TEXT_INSET - (openable ? OPEN_MARK_W : 0), 13, false)}
            </text>
            {openable ? (
              <text x={b.x + b.width - 20} y={b.y + 23} fontSize={13} fill="var(--color-muted)" aria-hidden>
                ▸
              </text>
            ) : null}
            <text x={b.x + 34} y={b.y + NODE_H - 14} fontSize={11} fontFamily="var(--font-mono)" fill="var(--color-faint)">
              {fit(whereText(n), b.width - NODE_TEXT_INSET, 11, !!n.path)}
            </text>
          </g>
        );
      })}
    </>
  );
}

/** The diagram reduced to its boxes, for the map in the corner. */
export function MinimapShapes({ diagram, layout }: { diagram: Pick<ArchitectureDiagram, "groups" | "nodes">; layout: ArchitectureLayout }) {
  const groupIndex = new Map(diagram.groups.map((g, i) => [g.id, i]));
  return (
    <>
      {layout.groups.map((g) => {
        const i = groupIndex.get(g.id) ?? 0;
        return <rect key={g.id} x={g.x} y={g.y} width={g.width} height={g.height} rx={12} fill={groupFill(i)} stroke={groupHue(i)} strokeOpacity={0.5} strokeWidth={2} />;
      })}
      {diagram.nodes.map((n) => {
        const b = layout.nodes.get(n.id);
        if (!b) return null;
        const hue = n.group !== null && groupIndex.has(n.group) ? groupHue(groupIndex.get(n.group)!) : "var(--color-edge)";
        return <rect key={n.id} x={b.x} y={b.y} width={b.width} height={b.height} rx={8} fill="var(--color-raised)" stroke={hue} strokeWidth={2} />;
      })}
    </>
  );
}

/**
 * What a component is, shown beside it while it is pointed at or focused: its kind, where it lives, and how many arrows
 * meet it, split by whether the code shows them. Visual only; the component's own name says the same to a screen reader.
 */
export function NodeTooltip({ diagram, layout, id, toScreen, boxWidth }: { diagram: Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">; layout: ArchitectureLayout; id: string; toScreen: ToScreen; boxWidth: number }) {
  const n = diagram.nodes.find((x) => x.id === id);
  const b = layout.nodes.get(id);
  if (!n || !b) return null;
  const group = n.group ? diagram.groups.find((g) => g.id === n.group) : undefined;
  const out = diagram.edges.filter((e) => e.from === id);
  const into = diagram.edges.filter((e) => e.to === id);
  const inferred = [...out, ...into].filter((e) => e.origin === "inferred").length;
  const top = toScreen(b.x + b.width / 2, b.y);
  const bottom = toScreen(b.x + b.width / 2, b.y + b.height);
  const above = top.y > 150;
  const x = Math.min(Math.max(top.x, 150), Math.max(150, boxWidth - 150));
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-10 w-max max-w-[18rem] rounded-control border border-line-strong bg-raised px-3 py-2.5 text-meta shadow-pop animate-[fade-in_120ms_ease-out]"
      style={{ left: x, top: above ? top.y - 10 : bottom.y + 10, transform: `translate(-50%, ${above ? "-100%" : "0"})` }}
    >
      <p className="font-semibold text-fg">{n.label}</p>
      <p className="text-muted">
        {n.role === "neighbour" ? "Around this folder" : `${KIND_WORDS[n.kind].charAt(0).toUpperCase()}${KIND_WORDS[n.kind].slice(1)}${group ? ` in ${group.label}` : ""}`}
      </p>
      <p className="mt-1 font-mono text-micro text-faint [overflow-wrap:anywhere]">
        {whereText(n)}
        {n.pathKind === "folder" ? `, ${plural(n.files, "code file")}` : ""}
      </p>
      {n.role === "part" ? (
        <p className="mt-1.5 text-muted">
          Uses {out.length}, used by {into.length}
          {inferred > 0 ? <span className="text-interp">, {inferred} inferred</span> : null}
        </p>
      ) : null}
      <p className="mt-1.5 text-micro text-faint">
        {n.role === "neighbour" ? "Choose it to go up a level." : n.inside !== null ? "Click to select. Double-click to go inside." : "Click to select."}
      </p>
    </div>
  );
}
