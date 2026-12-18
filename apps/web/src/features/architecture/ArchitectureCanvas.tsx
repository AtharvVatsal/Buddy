import { Box as BoxIcon, Database, Globe, Layers, PlugZap, User, type LucideIcon } from "lucide-react";
import type { ArchitectureDiagram, ArchitectureKind, ArchitectureNode } from "@buddy/shared";
import type { CompareMarks, NodeMark } from "./Compare";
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
const MARK_STROKE: Record<NodeMark, string> = { added: "var(--color-teal)", renamed: "var(--color-warn)", removed: "var(--color-danger)" };

function Shape({ kind, b, selected, hue, neighbour, mark }: { kind: ArchitectureKind; b: Box; selected: boolean; hue: string | null; neighbour: boolean; mark: NodeMark | undefined }) {
  const fill = selected ? "var(--color-accent-soft)" : neighbour || mark === "removed" ? "var(--color-canvas)" : "var(--color-raised)";
  const stroke = selected ? "var(--color-accent)" : mark ? MARK_STROKE[mark] : (hue ?? "var(--color-line-strong)");
  const common = { fill, stroke, strokeWidth: selected || mark ? 1.6 : 1, className: "arch-shape" };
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
}

/**
 * The diagram as SVG in the app's own colours. Arrows the imports show are solid teal; arrows only the model drew are
 * dashed and grey. Selecting a component lights its arrows and dims the rest.
 */
export function ArchitectureCanvas({ diagram, layout, selected, onSelect, interactive = true, onOpen, onUp, marks, lit }: Props) {
  const groupLabel = new Map(diagram.groups.map((g) => [g.id, g.label]));
  const groupIndex = new Map(diagram.groups.map((g, i) => [g.id, i]));
  const touches = (from: string, to: string) => selected !== null && (from === selected || to === selected);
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
            ["detected", "var(--color-teal)"],
            ["inferred", "var(--color-faint)"],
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
              <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={12} fill={groupFill(i)} stroke={groupHue(i)} strokeOpacity={0.45} />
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
          const steps = lit?.edges.get(`${l.from}>${l.to}`);
          const active = touches(l.from, l.to) || steps !== undefined;
          const dim = (selected !== null || lit !== undefined) && !active;
          const mark = marks?.edges.get(`${l.from}>${l.to}`);
          const kind = active ? "active" : mark === "lost" ? "lost" : e.origin;
          const stroke = active ? "var(--color-accent-strong)" : mark === "lost" ? "var(--color-danger)" : e.origin === "detected" ? "var(--color-teal)" : "var(--color-faint)";
          // the step numbers sit where the arrow's label would, or halfway along it
          const badgeAt = l.labelAt ?? l.points[Math.floor(l.points.length / 2)]!;
          const badge = steps?.join(", ");
          return (
            <g key={`${l.from}>${l.to}`} data-edge={`${l.from}>${l.to}`} opacity={dim ? 0.18 : 1}>
              <path
                d={smoothPath(l.points)}
                fill="none"
                stroke={stroke}
                strokeWidth={mark === "gained" ? 2.6 : e.origin === "detected" ? Math.min(2.6, 1.3 + Math.log2(Math.max(1, e.imports)) / 3) : 1.3}
                strokeDasharray={mark === "lost" ? "4 3" : e.origin === "inferred" ? "5 4" : undefined}
                opacity={active || mark ? 1 : e.origin === "detected" ? 0.75 : 0.85}
                markerEnd={`url(#arch-arrow-${kind})`}
              />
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
        const dim =
          (selected !== null && !isSelected && !diagram.edges.some((e) => touches(e.from, e.to) && (e.from === n.id || e.to === n.id))) || (lit !== undefined && !isSelected && !lit.nodes.has(n.id));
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
                  className: "arch-node cursor-pointer outline-none",
                }
              : {})}
            opacity={dim ? 0.45 : neighbour ? 0.75 : ghost ? 0.55 : 1}
          >
            <Shape kind={n.kind} b={b} selected={isSelected} hue={hue} neighbour={neighbour} mark={mark} />
            <Icon
              x={b.x + 12}
              y={b.y + 11}
              width={14}
              height={14}
              color={neighbour || n.kind === "external" || n.kind === "actor" ? "var(--color-muted)" : (hue ?? "var(--color-accent-strong)")}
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
