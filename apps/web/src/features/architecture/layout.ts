import dagre from "@dagrejs/dagre";
import type { ArchitectureDiagram, ArchitectureNode } from "@buddy/shared";

/**
 * Where everything in an architecture diagram goes, from dagre's layered layout: users of something above what they
 * use, groups as boxes around their components. Sizes are estimated from the text, so the layout needs no DOM and
 * the same diagram always draws the same way.
 */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface ArchitectureLayout {
  nodes: Map<string, Box>;
  groups: (Box & { id: string; label: string })[];
  edges: { from: string; to: string; points: Point[]; labelAt: Point | null }[];
  width: number;
  height: number;
}

export const NODE_H = 54;
const NODE_MIN_W = 136;
const NODE_MAX_W = 260;
/** Room beside a component's text: the icon on the left and padding on the right. */
export const NODE_TEXT_INSET = 48;
/** Extra room on the right of a component that can be opened, for its ▸. */
export const OPEN_MARK_W = 14;
/** Space kept above a group's first component for the group's name. */
const GROUP_TITLE = 30;
const GROUP_PAD = 14;
const MARGIN = 24;

/** A width for text in the diagram's fonts; generous (0.6 em a character), so a box is never too narrow for its text. */
export const textWidth = (text: string, px = 13) => Math.ceil(text.length * px * 0.6);

/** The second line of a component: where it is in the project, or how the code reaches it. */
export function whereText(n: ArchitectureNode): string {
  if (n.path) return n.pathKind === "folder" ? `${n.path}/` : n.path;
  if (n.packages.length > 0) return `via ${n.packages.join(", ")}`;
  return n.kind === "actor" ? "outside the code" : "no path";
}

/** Wide enough for the name and the second line, within limits; a longer path is cut at its start when drawn. */
export const nodeWidth = (n: Pick<ArchitectureNode, "label" | "path" | "pathKind" | "packages" | "kind"> & { inside?: ArchitectureNode["inside"] }) =>
  Math.min(NODE_MAX_W, Math.max(NODE_MIN_W, Math.max(textWidth(n.label) + (n.inside ? OPEN_MARK_W : 0), textWidth(whereText(n as ArchitectureNode), 11)) + NODE_TEXT_INSET));
const edgeLabelWidth = (label: string) => Math.min(170, textWidth(label, 11.5) + 14);

type Graph = Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">;

export function layoutArchitecture(d: Graph): ArchitectureLayout {
  const g = new dagre.graphlib.Graph({ compound: true, multigraph: false });
  g.setGraph({ rankdir: "TB", nodesep: 36, ranksep: 54, edgesep: 18, marginx: MARGIN, marginy: MARGIN });
  g.setDefaultEdgeLabel(() => ({}));

  const used = new Set(d.nodes.map((n) => n.group).filter((x): x is string => x !== null));
  const groups = d.groups.filter((x) => used.has(x.id));
  const groupIds = new Set(groups.map((x) => x.id));
  // group ids and node ids are separate namespaces in the diagram, so the layout graph prefixes them
  for (const x of groups) g.setNode(`g:${x.id}`, { width: 0, height: 0 });
  // a group of one is only as wide as its component, so that component makes room for the group's name
  const titleRoom = new Map<string, number>();
  for (const x of groups) {
    const members = d.nodes.filter((n) => n.group === x.id);
    if (members.length === 1) titleRoom.set(members[0]!.id, Math.min(NODE_MAX_W, textWidth(x.label, 12)));
  }
  for (const n of d.nodes) {
    g.setNode(`n:${n.id}`, { width: Math.max(nodeWidth(n), titleRoom.get(n.id) ?? 0), height: NODE_H });
    if (n.group !== null && groupIds.has(n.group)) g.setParent(`n:${n.id}`, `g:${n.group}`);
  }
  const known = new Set(d.nodes.map((n) => n.id));
  for (const e of d.edges) {
    if (!known.has(e.from) || !known.has(e.to) || e.from === e.to) continue;
    g.setEdge(`n:${e.from}`, `n:${e.to}`, e.label ? { width: edgeLabelWidth(e.label), height: 18, labelpos: "c" } : { width: 0, height: 0 });
  }
  dagre.layout(g);

  // dagre gives centres; the diagram uses top-left corners
  const nodes = new Map<string, Box>();
  for (const n of d.nodes) {
    const v = g.node(`n:${n.id}`);
    nodes.set(n.id, { x: v.x - v.width / 2, y: v.y - v.height / 2, width: v.width, height: v.height });
  }

  // a group's box is drawn around its components, with room for its name, so it never depends on dagre's padding
  const boxes = groups.map((x) => {
    const members = d.nodes.filter((n) => n.group === x.id).map((n) => nodes.get(n.id)!);
    const left = Math.min(...members.map((b) => b.x)) - GROUP_PAD;
    const top = Math.min(...members.map((b) => b.y)) - GROUP_TITLE;
    const right = Math.max(...members.map((b) => b.x + b.width)) + GROUP_PAD;
    const bottom = Math.max(...members.map((b) => b.y + b.height)) + GROUP_PAD;
    return { id: x.id, label: x.label, x: left, y: top, width: right - left, height: bottom - top };
  });

  const edges: ArchitectureLayout["edges"] = g.edges().map((ref) => {
    const v = g.edge(ref) as { points?: Point[]; x?: number; y?: number; width?: number };
    const label = v.width && v.x !== undefined && v.y !== undefined ? { x: v.x, y: v.y } : null;
    return { from: ref.v.slice(2), to: ref.w.slice(2), points: (v.points ?? []).map((p) => ({ x: p.x, y: p.y })), labelAt: label };
  });

  // shift everything so the top-left corner of the drawing is at the margin
  const all: Box[] = [...nodes.values(), ...boxes];
  const minX = Math.min(...all.map((b) => b.x), ...edges.flatMap((e) => e.points.map((p) => p.x))) - MARGIN;
  const minY = Math.min(...all.map((b) => b.y), ...edges.flatMap((e) => e.points.map((p) => p.y))) - MARGIN;
  const move = <T extends Point>(p: T): T => ({ ...p, x: round(p.x - minX), y: round(p.y - minY) });
  for (const [id, b] of nodes) nodes.set(id, { ...move(b), width: b.width, height: b.height });
  const movedGroups = boxes.map((b) => ({ ...move(b), width: round(b.width), height: round(b.height) }));
  const movedEdges = edges.map((e) => ({ ...e, points: e.points.map(move), labelAt: e.labelAt && move(e.labelAt) }));
  const extent: Box[] = [...nodes.values(), ...movedGroups];
  const width = Math.ceil(Math.max(...extent.map((b) => b.x + b.width), ...movedEdges.flatMap((e) => e.points.map((p) => p.x))) + MARGIN);
  const height = Math.ceil(Math.max(...extent.map((b) => b.y + b.height), ...movedEdges.flatMap((e) => e.points.map((p) => p.y))) + MARGIN);
  return { nodes, groups: movedGroups, edges: movedEdges, width, height };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** A path through the points with rounded corners: straight runs, and a curve through each bend. */
export function smoothPath(points: Point[]): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  if (rest.length === 1) return `M ${first!.x} ${first!.y} L ${rest[0]!.x} ${rest[0]!.y}`;
  const mid = (a: Point, b: Point) => ({ x: round((a.x + b.x) / 2), y: round((a.y + b.y) / 2) });
  let d = `M ${first!.x} ${first!.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = mid(points[i - 1]!, points[i]!);
    const b = mid(points[i]!, points[i + 1]!);
    d += ` L ${a.x} ${a.y} Q ${points[i]!.x} ${points[i]!.y} ${b.x} ${b.y}`;
  }
  const last = points.at(-1)!;
  return `${d} L ${last.x} ${last.y}`;
}
