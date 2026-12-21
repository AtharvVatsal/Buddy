import type { ArchitectureDiagram, ArchitectureKind, ArchitectureNode } from "@buddy/shared";
import { plural } from "@/lib/format";
import type { CompareMarks, NodeMark } from "./Compare";
import type { ToScreen } from "./Viewport";
import { NAME_PX, NODE_TEXT_INSET, OPEN_MARK_W, OUTSIDE, textWidth, WHERE_PX, whereText, type ArchitectureLayout, type Box, type LensLayout } from "./layout";

export const KIND_WORDS: Record<ArchitectureKind, string> = {
  component: "component",
  interface: "entry point",
  store: "store",
  queue: "queue",
  external: "outside system",
  actor: "user or caller",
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

/** The colour of a group: one of eight hues, in the order the groups are listed. Its name is set in the lighter ink. */
export const groupHue = (groupIndex: number) => `var(--color-layer-${(groupIndex % 8) + 1})`;
export const groupInk = (groupIndex: number) => `var(--color-layer-${(groupIndex % 8) + 1}-ink)`;
const groupFill = (groupIndex: number) => `var(--color-layer-${(groupIndex % 8) + 1}-soft)`;

/** Cuts text to fit a width, keeping the end of a path (its most telling part) and the start of anything else. */
function fit(text: string, width: number, px: number, keepEnd: boolean): string {
  const max = Math.max(4, Math.floor(width / (px * 0.6)));
  if (text.length <= max) return text;
  return keepEnd ? `…${text.slice(text.length - max + 1)}` : `${text.slice(0, max - 1)}…`;
}

/** How a comparison marks a component: added and renamed by their outline, a removed one as a dashed ghost. */
const MARK_STROKE: Record<NodeMark, string> = { added: "var(--color-ok)", renamed: "var(--color-signal)", removed: "var(--color-danger)" };

/** Arrow colours, each with its own arrowhead. A plain arrow the code shows is the quiet wire; lit ones are the accent. */
const ARROWS = [
  ["detected", "var(--color-wire)"],
  ["inferred", "var(--color-interp)"],
  ["active", "var(--color-accent)"],
  ["lost", "var(--color-danger)"],
  ["hi", "var(--color-fg)"],
] as const;

/**
 * One component: a box in the panel colour with its group's colour as a short spine inside the left edge, its name,
 * and where it lives. Outside systems and callers are dashed; a box around an opened folder is faint and dashed. The
 * outline is left free to say "selected" (the accent) or "changed" (a comparison's colour).
 */
function NodeBox({ n, w, h, big, selected, hue, mark, openable, files }: { n: ArchitectureNode; w: number; h: number; big: boolean; selected: boolean; hue: string | null; mark: NodeMark | undefined; openable: boolean; files: boolean }) {
  const neighbour = n.role === "neighbour";
  const outside = n.kind === "external" || n.kind === "actor";
  const fill = selected ? "var(--color-raised)" : neighbour || mark === "removed" || outside ? "var(--color-canvas)" : "var(--color-panel)";
  const stroke = selected ? "var(--color-accent)" : mark ? MARK_STROKE[mark] : outside || neighbour ? "var(--color-faint)" : "var(--color-line-strong)";
  const dash = mark === "removed" ? "4 3" : neighbour ? "3 3" : outside ? "5 4" : undefined;
  const nameAt = big ? 38 : 27;
  const whereAt = big ? 60 : 45;
  const room = w - NODE_TEXT_INSET + 12 - (openable ? OPEN_MARK_W : 0);
  return (
    <>
      <rect className="arch-shape" width={w} height={h} rx={big ? 14 : 11} fill={fill} stroke={selected || mark ? stroke : outside || neighbour ? stroke : "var(--color-line-strong)"} strokeWidth={selected || mark ? 2 : 1.2} strokeDasharray={dash} />
      {hue && !neighbour && mark !== "removed" ? <path className="arch-spine" d={`M 7.5 13 V ${h - 13}`} stroke={hue} strokeWidth={3} strokeLinecap="round" /> : null}
      <text x={20} y={nameAt} fontSize={big ? 19 : NAME_PX} fontWeight={big ? 750 : 650} fill={neighbour ? "var(--color-muted)" : "var(--color-fg)"}>
        {fit(n.label, room, big ? 19 : NAME_PX, false)}
      </text>
      {openable ? (
        <text x={w - 22} y={nameAt} fontSize={NAME_PX} fill="var(--color-muted)" aria-hidden>
          ▸
        </text>
      ) : null}
      <text x={20} y={whereAt} fontSize={WHERE_PX} fontFamily={n.path ? "var(--font-mono)" : undefined} fill="var(--color-muted)">
        {fit(whereText(n), w - NODE_TEXT_INSET + 8, WHERE_PX, !!n.path)}
      </text>
      {big && files && n.pathKind === "folder" ? (
        <text x={20} y={78} fontSize={WHERE_PX} fill="var(--color-muted)">
          {plural(n.files, "code file")}
        </text>
      ) : null}
    </>
  );
}

interface Props {
  diagram: Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">;
  layout: ArchitectureLayout;
  /** The selected component's lens; while set, only its components and arrows are shown, in its places. */
  lens?: LensLayout | null;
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
  /** An arrow pointed at in the inspector's list: drawn brighter so the two can be matched. */
  highlightEdge?: string | null;
}

/** Where each component is drawn now: in the lens, or on the whole map. */
export function placesOf(layout: ArchitectureLayout, lens: LensLayout | null | undefined): Map<string, Box> {
  if (!lens) return layout.nodes;
  return new Map([...layout.nodes, ...lens.nodes]);
}

/**
 * The diagram as SVG in the app's own colours. Arrows the imports show are the quiet wire colour (dotted when Buddy
 * added one the model left out); arrows only the model drew are dashed lavender, the colour of anything a model
 * wrote. Pointing at a component previews its arrows; selecting one opens its lens; selecting an arrow lights it and
 * its two ends.
 */
export function ArchitectureCanvas({ diagram, layout, lens = null, selected, onSelect, interactive = true, onOpen, onUp, marks, lit, hovered = null, onHover, selectedEdge = null, onSelectEdge, highlightEdge = null }: Props) {
  const groupLabel = new Map(diagram.groups.map((g) => [g.id, g.label]));
  const groupIndex = new Map(diagram.groups.map((g, i) => [g.id, i]));
  const inLens = lens !== null;
  // a preview by pointing only while nothing is chosen, so the picture doesn't jump under a selection
  const preview = selected === null && selectedEdge === null && lit === undefined ? hovered : null;
  const focus = selected ?? preview;
  const touches = (from: string, to: string) => focus !== null && (from === focus || to === focus);
  const [edgeFrom, edgeTo] = selectedEdge ? selectedEdge.split(">") : [null, null];
  const byEdge = new Map(diagram.edges.map((e) => [`${e.from}>${e.to}`, e]));
  const places = placesOf(layout, lens);
  const edges = lens ? lens.edges : layout.edges;
  const shown = (id: string) => !lens || lens.nodes.has(id);
  // components in reading order, so Tab (and the arrow keys) move left to right, top to bottom
  const order = [...diagram.nodes]
    .filter((n) => places.has(n.id))
    .sort((a, b) => {
      const p = places.get(a.id)!;
      const q = places.get(b.id)!;
      return lens?.vertical ? p.y - q.y : Math.round(p.x) - Math.round(q.x) || p.y - q.y;
    });

  const move = (ev: React.KeyboardEvent<SVGGElement>, by: 1 | -1) => {
    const all = [...(ev.currentTarget.ownerSVGElement?.querySelectorAll<SVGGElement>('[data-node][tabindex="0"]') ?? [])];
    const i = all.indexOf(ev.currentTarget);
    all[(i + by + all.length) % all.length]?.focus();
  };

  return (
    <>
      <defs>
        {ARROWS.map(([k, color]) => (
          <marker key={k} id={`arch-arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
          </marker>
        ))}
      </defs>

      <g aria-hidden className="transition-opacity duration-[320ms]" opacity={inLens ? 0 : 1}>
        {layout.groups.map((g) => {
          const i = groupIndex.get(g.id) ?? 0;
          // outside systems have no colour of their own: a dashed box, like their dashed components
          if (g.id === OUTSIDE)
            return (
              <g key={g.id}>
                <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={16} fill="none" stroke="var(--color-line-strong)" strokeDasharray="6 5" />
                <text x={g.x + 16} y={g.y + 26} fontSize={12.5} fontWeight={650} fill="var(--color-muted)">
                  {fit(g.label, g.width - 32, 12.5, false)}
                </text>
              </g>
            );
          return (
            <g key={g.id}>
              <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={16} fill={groupFill(i)} stroke={groupHue(i)} strokeOpacity={0.4} />
              <text x={g.x + 16} y={g.y + 26} fontSize={12.5} fontWeight={650} fill={groupInk(i)}>
                {fit(g.label, g.width - 32, 12.5, false)}
              </text>
            </g>
          );
        })}
      </g>

      <g aria-hidden>
        {edges.map((l) => {
          const key = `${l.from}>${l.to}`;
          const e = byEdge.get(key);
          if (!e) return null;
          const steps = lit?.edges.get(key);
          const chosen = key === selectedEdge;
          const active = touches(l.from, l.to) || steps !== undefined || chosen;
          const dim = !inLens && (selected !== null || lit !== undefined || selectedEdge !== null || preview !== null) && !active;
          const mark = marks?.edges.get(key);
          const hi = key === highlightEdge;
          const kind = hi ? "hi" : active ? "active" : mark === "lost" ? "lost" : e.origin;
          const stroke = hi ? "var(--color-fg)" : active ? "var(--color-accent)" : mark === "lost" ? "var(--color-danger)" : e.origin === "detected" ? "var(--color-wire)" : "var(--color-interp)";
          const dash = mark === "lost" ? "4 3" : e.origin === "inferred" ? "6 5" : e.addedByBuddy ? "2 4" : undefined;
          const badge = steps?.join(", ");
          // in a lens laid side by side, the model's word for an arrow sits on it; elsewhere it is in the inspector
          const label = inLens && !lens.vertical && e.label && !badge ? fit(e.label, lens.gap - 24, 12, false) : null;
          return (
            <g key={key} data-edge={key} opacity={dim ? (preview !== null ? 0.28 : 0.18) : 1} className="transition-opacity duration-150">
              <path
                d={l.path}
                fill="none"
                pointerEvents="none"
                stroke={stroke}
                strokeWidth={hi ? 3 : chosen || mark === "gained" ? 2.6 : active ? 2.2 : 1.6}
                strokeDasharray={dash}
                strokeLinecap={e.addedByBuddy ? "round" : undefined}
                markerEnd={`url(#arch-arrow-${kind})`}
                className="arch-edge"
              />
              {interactive && onSelectEdge ? (
                // a wide, invisible line over the arrow (after it, so on top), so it is easy to point at
                <path
                  d={l.path}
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
                  <rect x={l.mid.x - (textWidth(badge, 12) + 14) / 2} y={l.mid.y - 11} width={textWidth(badge, 12) + 14} height={22} rx={11} fill="var(--color-accent)" />
                  <text x={l.mid.x} y={l.mid.y + 4} fontSize={12} fontWeight={700} textAnchor="middle" fill="var(--color-accent-ink)">
                    {badge}
                  </text>
                </g>
              ) : label ? (
                <g>
                  <rect x={l.mid.x - (textWidth(label, 12) + 14) / 2} y={l.mid.y - 11} width={textWidth(label, 12) + 14} height={21} rx={5} fill="var(--color-bar)" />
                  <text x={l.mid.x} y={l.mid.y + 4} fontSize={12} textAnchor="middle" fill={e.origin === "inferred" ? "var(--color-interp)" : "var(--color-fg)"}>
                    {label}
                  </text>
                </g>
              ) : null}
            </g>
          );
        })}
      </g>

      {lens ? (
        <g aria-hidden>
          {lens.headings.map((h) => (
            <text key={h.text} x={h.x} y={h.y} fontSize={13} fontWeight={600} fill="var(--color-faint)">
              {h.text}
            </text>
          ))}
        </g>
      ) : null}

      {order.map((n) => {
        const b = places.get(n.id)!;
        const visible = shown(n.id);
        const isSelected = selected === n.id;
        const big = inLens && isSelected;
        const linked = n.id === focus || diagram.edges.some((e) => touches(e.from, e.to) && (e.from === n.id || e.to === n.id));
        const dim = !inLens && ((focus !== null && !linked) || (lit !== undefined && !isSelected && !lit.nodes.has(n.id)) || (selectedEdge !== null && n.id !== edgeFrom && n.id !== edgeTo));
        const neighbour = n.role === "neighbour";
        const hue = !neighbour && n.group !== null && groupIndex.has(n.group) ? groupHue(groupIndex.get(n.group)!) : null;
        const mark = marks?.nodes.get(n.id);
        // a removed component is drawn where it was, to read, not to use
        const ghost = mark === "removed";
        const openable = !neighbour && !ghost && n.inside !== null;
        // a box around an opened folder isn't part of this view: choosing it goes back up. Choosing the selected one
        // again keeps it, so the two clicks of a double-click (which opens it) don't close what the first one opened.
        const select = () => (neighbour ? onUp?.() : onSelect(n.id));
        const usable = interactive && !ghost && visible;
        const place = interactive ? { style: { transform: `translate(${b.x}px, ${b.y}px)` } } : { transform: `translate(${b.x} ${b.y})` };
        return (
          <g
            key={n.id}
            data-node={n.id}
            {...place}
            {...(!visible ? { "aria-hidden": true, pointerEvents: "none" } : {})}
            {...(usable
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
                  onKeyDown: (ev: React.KeyboardEvent<SVGGElement>) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      select();
                    } else if (ev.key === "ArrowRight" || ev.key === "ArrowDown") {
                      ev.preventDefault();
                      move(ev, 1);
                    } else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") {
                      ev.preventDefault();
                      move(ev, -1);
                    }
                  },
                  // a tap isn't pointing: on a touch screen the tooltip would only cover what the tap opened
                  onPointerEnter: (ev: React.PointerEvent) => ev.pointerType !== "touch" && onHover?.(n.id),
                  onPointerLeave: () => onHover?.(null),
                  onFocus: () => onHover?.(n.id),
                  onBlur: () => onHover?.(null),
                  className: "arch-node cursor-pointer outline-none",
                }
              : { className: interactive ? "arch-node" : undefined })}
            opacity={!visible ? 0 : dim ? (selected === null && preview !== null ? 0.6 : 0.45) : neighbour ? 0.75 : ghost ? 0.55 : 1}
          >
            <NodeBox n={n} w={big ? lens.nodes.get(n.id)!.width : b.width} h={big ? lens.nodes.get(n.id)!.height : b.height} big={big} selected={isSelected} hue={hue} mark={mark} openable={openable} files={big} />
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
        if (g.id === OUTSIDE) return <rect key={g.id} x={g.x} y={g.y} width={g.width} height={g.height} rx={16} fill="none" stroke="var(--color-line-strong)" strokeWidth={2} strokeDasharray="12 10" />;
        return <rect key={g.id} x={g.x} y={g.y} width={g.width} height={g.height} rx={16} fill={groupFill(i)} stroke={groupHue(i)} strokeOpacity={0.5} strokeWidth={2} />;
      })}
      {diagram.nodes.map((n) => {
        const b = layout.nodes.get(n.id);
        if (!b) return null;
        const hue = n.group !== null && groupIndex.has(n.group) ? groupHue(groupIndex.get(n.group)!) : "var(--color-edge)";
        return <rect key={n.id} x={b.x} y={b.y} width={b.width} height={b.height} rx={11} fill="var(--color-panel)" stroke={hue} strokeWidth={2} />;
      })}
    </>
  );
}

/**
 * What a component is, shown beside it while it is pointed at or focused: its kind, where it lives, and how many arrows
 * meet it, split by whether the code shows them. Visual only; the component's own name says the same to a screen reader.
 */
export function NodeTooltip({ diagram, places, id, toScreen, boxWidth }: { diagram: Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">; places: Map<string, Box>; id: string; toScreen: ToScreen; boxWidth: number }) {
  const n = diagram.nodes.find((x) => x.id === id);
  const b = places.get(id);
  if (!n || !b) return null;
  const group = n.group ? diagram.groups.find((g) => g.id === n.group) : undefined;
  const out = diagram.edges.filter((e) => e.from === id);
  const into = diagram.edges.filter((e) => e.to === id);
  const inferred = [...out, ...into].filter((e) => e.origin === "inferred").length;
  const top = toScreen(b.x + b.width / 2, b.y);
  const bottom = toScreen(b.x + b.width / 2, b.y + b.height);
  const above = top.y > 170;
  const x = Math.min(Math.max(top.x, 150), Math.max(150, boxWidth - 150));
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-10 w-max max-w-[18rem] rounded-row bg-raised px-3 py-2.5 text-meta shadow-pop animate-[fade-in_120ms_ease-out]"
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
        {n.role === "neighbour" ? "Choose it to go up a level." : n.inside !== null ? "Click to see what it uses and what uses it. Double-click to go inside." : "Click to see what it uses and what uses it."}
      </p>
    </div>
  );
}
