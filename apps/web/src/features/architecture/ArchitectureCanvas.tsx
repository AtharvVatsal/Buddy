import { Box as BoxIcon, Database, Globe, Layers, PlugZap, User, type LucideIcon } from "lucide-react";
import type { ArchitectureDiagram, ArchitectureKind, ArchitectureNode } from "@buddy/shared";
import { NODE_H, NODE_TEXT_INSET, smoothPath, textWidth, whereText, type ArchitectureLayout, type Box } from "./layout";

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
  const kind = `${KIND_WORDS[n.kind]}${groupLabel ? ` in ${groupLabel}` : ""}`;
  if (n.path) return `${n.label}: ${kind}, ${whereText(n)}${n.pathKind === "folder" ? `, ${n.files} code ${n.files === 1 ? "file" : "files"}` : ""}`;
  if (n.packages.length > 0) return `${n.label}: ${kind}, used through ${n.packages.join(", ")}`;
  return `${n.label}: ${kind}`;
}

/** Cuts text to fit a width, keeping the end of a path (its most telling part) and the start of anything else. */
function fit(text: string, width: number, px: number, keepEnd: boolean): string {
  const max = Math.max(4, Math.floor(width / (px * 0.6)));
  if (text.length <= max) return text;
  return keepEnd ? `…${text.slice(text.length - max + 1)}` : `${text.slice(0, max - 1)}…`;
}

function Shape({ kind, b, selected }: { kind: ArchitectureKind; b: Box; selected: boolean }) {
  const fill = selected ? "var(--color-accent-soft)" : "var(--color-raised)";
  const stroke = selected ? "var(--color-accent)" : "var(--color-line-strong)";
  const common = { fill, stroke, strokeWidth: selected ? 1.6 : 1, className: "arch-shape" };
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
}

/**
 * The diagram as SVG in the app's own colours. Arrows the imports show are solid teal; arrows only the model drew are
 * dashed and grey. Selecting a component lights its arrows and dims the rest.
 */
export function ArchitectureCanvas({ diagram, layout, selected, onSelect, interactive = true }: Props) {
  const groupLabel = new Map(diagram.groups.map((g) => [g.id, g.label]));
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
          ] as const
        ).map(([k, color]) => (
          <marker key={k} id={`arch-arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
          </marker>
        ))}
      </defs>

      <g aria-hidden>
        {layout.groups.map((g) => (
          <g key={g.id}>
            <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={12} fill="var(--color-surface)" fillOpacity={0.7} stroke="var(--color-line)" />
            <text x={g.x + 14} y={g.y + 20} fontSize={12} fontWeight={500} fill="var(--color-muted)">
              {fit(g.label, g.width - 28, 12, false)}
            </text>
          </g>
        ))}
      </g>

      <g aria-hidden>
        {layout.edges.map((l) => {
          const e = byEdge.get(`${l.from}>${l.to}`);
          if (!e || l.points.length < 2) return null;
          const lit = touches(l.from, l.to);
          const dim = selected !== null && !lit;
          const kind = lit ? "active" : e.origin;
          return (
            <g key={`${l.from}>${l.to}`} opacity={dim ? 0.18 : 1}>
              <path
                d={smoothPath(l.points)}
                fill="none"
                stroke={lit ? "var(--color-accent-strong)" : e.origin === "detected" ? "var(--color-teal)" : "var(--color-faint)"}
                strokeWidth={e.origin === "detected" ? Math.min(2.6, 1.3 + Math.log2(Math.max(1, e.imports)) / 3) : 1.3}
                strokeDasharray={e.origin === "inferred" ? "5 4" : undefined}
                opacity={lit ? 1 : e.origin === "detected" ? 0.75 : 0.85}
                markerEnd={`url(#arch-arrow-${kind})`}
              />
              {e.label && l.labelAt ? (
                <g>
                  <rect x={l.labelAt.x - (textWidth(e.label, 11.5) + 10) / 2} y={l.labelAt.y - 9} width={textWidth(e.label, 11.5) + 10} height={18} rx={4} fill="var(--color-canvas)" opacity={0.92} />
                  <text x={l.labelAt.x} y={l.labelAt.y + 4} fontSize={11.5} textAnchor="middle" fill={lit ? "var(--color-fg)" : "var(--color-muted)"}>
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
        const dim = selected !== null && !isSelected && !diagram.edges.some((e) => touches(e.from, e.to) && (e.from === n.id || e.to === n.id));
        const select = () => onSelect(isSelected ? null : n.id);
        return (
          <g
            key={n.id}
            data-node={n.id}
            {...(interactive
              ? {
                  role: "button",
                  tabIndex: 0,
                  "aria-pressed": isSelected,
                  "aria-label": nodeName(n, n.group ? (groupLabel.get(n.group) ?? null) : null),
                  onClick: (ev: React.MouseEvent) => {
                    ev.stopPropagation();
                    select();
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
            opacity={dim ? 0.45 : 1}
          >
            <Shape kind={n.kind} b={b} selected={isSelected} />
            <Icon x={b.x + 12} y={b.y + 11} width={14} height={14} color={n.kind === "external" || n.kind === "actor" ? "var(--color-muted)" : "var(--color-accent-strong)"} strokeWidth={1.8} aria-hidden />
            <text x={b.x + 34} y={b.y + 23} fontSize={13} fontWeight={600} fill="var(--color-fg)">
              {fit(n.label, b.width - NODE_TEXT_INSET, 13, false)}
            </text>
            <text x={b.x + 34} y={b.y + NODE_H - 14} fontSize={11} fontFamily="var(--font-mono)" fill="var(--color-faint)">
              {fit(whereText(n), b.width - NODE_TEXT_INSET, 11, !!n.path)}
            </text>
          </g>
        );
      })}
    </>
  );
}
