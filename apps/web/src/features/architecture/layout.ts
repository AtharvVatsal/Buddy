import type { ArchitectureDiagram, ArchitectureNode } from "@buddy/shared";

/**
 * Where everything in an architecture diagram goes. The whole map reads left to right in the direction the imports
 * flow: each group is a column (groups at the same depth share one, stacked), and a component outside any group stands
 * on its own. Selecting a component switches to its lens: what uses it on the left, the component in the middle, what
 * it uses on the right; a narrow space stacks the same three bands top to bottom. Sizes come from the text, so the
 * layout needs no DOM and the same diagram always draws the same way.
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

export interface LaidEdge {
  from: string;
  to: string;
  /** SVG path data from one component's side to the other's. */
  path: string;
  /** Halfway along the path: where a label or a traced flow's step numbers go. */
  mid: Point;
}

export interface ArchitectureLayout {
  nodes: Map<string, Box>;
  groups: (Box & { id: string; label: string })[];
  edges: LaidEdge[];
  width: number;
  height: number;
}

export interface LensLayout extends ArchitectureLayout {
  selected: string;
  usedBy: string[];
  uses: string[];
  vertical: boolean;
  /** Where the "Used by" and "Uses" headings go (or the sentence that says a side is empty). */
  headings: { text: string; x: number; y: number }[];
  /** The space between the bands, where the arrows' labels go. */
  gap: number;
}

export const NODE_H = 60;
export const NODE_MIN_W = 200;
const NODE_MAX_W = 264;
/** Padding beside a component's text: its group's spine on the left, air on the right. */
export const NODE_TEXT_INSET = 40;
/** Extra room on the right of a component that can be opened, for its ▸. */
export const OPEN_MARK_W = 16;
/** The selected component in a lens is larger: its name is the page's subject. */
export const LENS_H = 88;
const LENS_MIN_W = 240;
const LENS_MAX_W = 320;

const MARGIN = 24;
const GROUP_PAD = 18;
export const GROUP_TITLE = 42;
const ROW_GAP = 26;
/** Space between two boxes stacked in one column. */
const STACK_GAP = 28;
/** Space between columns, for the arrows to bend in. */
const COLUMN_GAP = 96;
/** Space between a lens's three bands, room for an arrow's label; more when the labels are long and there is room. */
export const LENS_GAP = 132;
const LENS_GAP_MAX = 260;
const LENS_ROW = NODE_H + 36;

export const NAME_PX = 14;
export const WHERE_PX = 12.5;

/** A width for text in the diagram's fonts; generous (0.6 em a character), so a box is never too narrow for its text. */
export const textWidth = (text: string, px = 13) => Math.ceil(text.length * px * 0.6);

/** The second line of a component: where it is in the project, or how the code reaches it. */
export function whereText(n: ArchitectureNode): string {
  if (n.path) return n.pathKind === "folder" ? `${n.path}/` : n.path;
  if (n.packages.length > 0) return `via ${n.packages.join(", ")}`;
  return n.kind === "actor" ? "outside the code" : "no path";
}

type NodeText = Pick<ArchitectureNode, "label" | "path" | "pathKind" | "packages" | "kind"> & { inside?: ArchitectureNode["inside"] };

/** Wide enough for the name and the second line, within limits; a longer path is cut at its start when drawn. */
export const nodeWidth = (n: NodeText) =>
  Math.min(NODE_MAX_W, Math.max(NODE_MIN_W, Math.max(textWidth(n.label, NAME_PX) + (n.inside ? OPEN_MARK_W : 0), textWidth(whereText(n as ArchitectureNode), WHERE_PX)) + NODE_TEXT_INSET));
const lensWidth = (n: NodeText) => Math.min(LENS_MAX_W, Math.max(LENS_MIN_W, textWidth(n.label, 19) + NODE_TEXT_INSET, textWidth(whereText(n as ArchitectureNode), WHERE_PX) + NODE_TEXT_INSET));

type Graph = Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">;

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Orders items so that, wherever possible, an item comes after everything that points at it: each item's depth is the
 * longest chain of arrows leading to it. An arrow that would close a loop is ignored, so mutual imports still give a
 * stable, finite order; ties keep the order the items came in.
 */
function depths(ids: string[], links: [string, string][]): Map<string, number> {
  const next = new Map(ids.map((id) => [id, new Set<string>()]));
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const at = stack.pop()!;
      if (at === to) return true;
      if (seen.has(at)) continue;
      seen.add(at);
      for (const n of next.get(at) ?? []) stack.push(n);
    }
    return false;
  };
  for (const [a, b] of links) {
    if (a === b || !next.has(a) || !next.has(b) || next.get(a)!.has(b)) continue;
    if (reaches(b, a)) continue;
    next.get(a)!.add(b);
  }
  const depth = new Map(ids.map((id) => [id, 0]));
  // relax in rounds: the graph is acyclic now, so this settles within ids.length rounds
  for (let round = 0; round < ids.length; round++) {
    let changed = false;
    for (const a of ids)
      for (const b of next.get(a)!) {
        if (depth.get(b)! < depth.get(a)! + 1) {
          depth.set(b, depth.get(a)! + 1);
          changed = true;
        }
      }
    if (!changed) break;
  }
  return depth;
}

/** The box round outside systems the model put in no group: services and packages the project calls. */
export const OUTSIDE = "_outside";
const OUTSIDE_LABEL = "Outside the project";

interface Unit {
  id: string;
  /** The group, or null for a component in no (known) group, which stands alone. */
  group: { id: string; label: string } | null;
  members: ArchitectureNode[];
}

/** The whole map. `narrow` puts everything in one column, in the same order, for a phone. */
export function layoutArchitecture(d: Graph, { narrow = false }: { narrow?: boolean } = {}): ArchitectureLayout {
  const known = new Map(d.groups.map((g) => [g.id, g]));
  const units: Unit[] = [];
  const unitOf = new Map<string, Unit>();
  const outside = { id: OUTSIDE, label: OUTSIDE_LABEL, description: null };
  for (const n of d.nodes) {
    const g = n.group !== null && known.has(n.group) ? known.get(n.group) : n.kind === "external" && n.role === "part" ? outside : undefined;
    let u = g ? units.find((x) => x.group?.id === g.id) : undefined;
    if (!u) {
      u = { id: g ? `g:${g.id}` : `n:${n.id}`, group: g ? { id: g.id, label: g.label } : null, members: [] };
      units.push(u);
    }
    u.members.push(n);
    unitOf.set(n.id, u);
  }
  const edges = d.edges.filter((e) => unitOf.has(e.from) && unitOf.has(e.to) && e.from !== e.to);

  // columns: how deep each group sits in the flow of imports
  const unitDepth = depths(
    units.map((u) => u.id),
    edges.map((e) => [unitOf.get(e.from)!.id, unitOf.get(e.to)!.id]),
  );
  // inside a group, the same: users above what they use
  const memberDepth = new Map<string, number>();
  for (const u of units) {
    const ids = new Set(u.members.map((m) => m.id));
    const inner = depths(
      u.members.map((m) => m.id),
      edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => [e.from, e.to]),
    );
    for (const [id, v] of inner) memberDepth.set(id, v);
  }
  for (const u of units) u.members.sort((a, b) => memberDepth.get(a.id)! - memberDepth.get(b.id)!);

  const levels = [...new Set(units.map((u) => unitDepth.get(u.id)!))].sort((a, b) => a - b);
  const byLevel = (level: number) => units.filter((u) => unitDepth.get(u.id) === level);
  const columns: Unit[][] = narrow ? [levels.flatMap(byLevel)] : levels.map(byLevel);

  const width = new Map(d.nodes.map((n) => [n.id, nodeWidth(n)]));
  const unitHeight = (u: Unit) => u.members.length * NODE_H + (u.members.length - 1) * ROW_GAP + (u.group ? GROUP_TITLE + GROUP_PAD : 0);
  const columnHeight = (c: Unit[]) => c.reduce((s, u) => s + unitHeight(u), 0) + (c.length - 1) * STACK_GAP;
  const columnWidth = (c: Unit[]) => Math.max(...c.flatMap((u) => u.members.map((m) => width.get(m.id)!))) + 2 * GROUP_PAD;
  const tallest = Math.max(...columns.map(columnHeight));

  const nodes = new Map<string, Box>();
  const groups: ArchitectureLayout["groups"] = [];
  // a phone's single column leaves room on both sides for the arrows that run down them, and little else
  const side = narrow ? 30 : 0;
  const margin = narrow ? 8 : MARGIN;
  let x = margin + side;
  for (const c of columns) {
    const cw = columnWidth(c);
    let y = margin + (tallest - columnHeight(c)) / 2;
    for (const u of c) {
      const top = y;
      let my = u.group ? y + GROUP_TITLE : y;
      for (const m of u.members) {
        nodes.set(m.id, { x: round(x + GROUP_PAD), y: round(my), width: width.get(m.id)!, height: NODE_H });
        my += NODE_H + ROW_GAP;
      }
      if (u.group) groups.push({ id: u.group.id, label: u.group.label, x: round(x), y: round(top), width: cw, height: round(unitHeight(u)) });
      y += unitHeight(u) + STACK_GAP;
    }
    x += cw + COLUMN_GAP;
  }

  const laid: LaidEdge[] = edges.map((e, i) => {
    const a = nodes.get(e.from)!;
    const b = nodes.get(e.to)!;
    // in one column, arrows between components that aren't neighbours run down alternate sides, so they don't all pile up
    const stacked = Math.abs(a.x - b.x) < 1 && Math.abs(b.y - a.y) > NODE_H + ROW_GAP + 1;
    const path = narrow && stacked ? sidePath(a, b, i % 2 ? -1 : 1, 16 + (i % 3) * 6) : edgePath(a, b);
    return { from: e.from, to: e.to, path, mid: midOf(path) };
  });

  const all = [...nodes.values(), ...groups];
  // arrows that loop round a column bulge past its right edge: keep room for them
  return {
    nodes,
    groups,
    edges: laid,
    width: Math.ceil(Math.max(...all.map((b) => b.x + b.width)) + margin + (narrow ? side : 64)),
    height: Math.ceil(Math.max(...all.map((b) => b.y + b.height)) + margin),
  };
}

/**
 * The selected component's lens: the components that use it, the component, and the components it uses, with only
 * the arrows that meet it. A component that both uses it and is used by it is shown once, among its users.
 */
export function layoutLens(d: Graph, selected: string, { vertical = false, gap = LENS_GAP }: { vertical?: boolean; gap?: number } = {}): LensLayout | null {
  const sel = d.nodes.find((n) => n.id === selected);
  if (!sel) return null;
  const known = new Set(d.nodes.map((n) => n.id));
  const touching = d.edges.filter((e) => e.from !== e.to && known.has(e.from) && known.has(e.to) && (e.from === selected || e.to === selected));
  const usedBy = [...new Set(touching.filter((e) => e.to === selected).map((e) => e.from))];
  const uses = [...new Set(touching.filter((e) => e.from === selected && !usedBy.includes(e.to)).map((e) => e.to))];
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const w = (id: string) => nodeWidth(byId.get(id)!);
  const sw = lensWidth(sel);
  const nodes = new Map<string, Box>();
  const headings: LensLayout["headings"] = [];
  const HEAD = 30;

  if (vertical) {
    const cw = Math.max(sw, ...[...usedBy, ...uses].map(w));
    const left = MARGIN + 64;
    let y = MARGIN + HEAD;
    if (usedBy.length === 0) headings.push({ text: "Nothing on the map uses it.", x: left, y: y - 10 });
    else headings.push({ text: "Used by", x: left, y: y - 10 });
    for (const id of usedBy) {
      nodes.set(id, { x: left + (cw - w(id)) / 2, y, width: w(id), height: NODE_H });
      y += NODE_H + ROW_GAP;
    }
    y += usedBy.length ? 12 : 0;
    nodes.set(selected, { x: left + (cw - sw) / 2, y, width: sw, height: LENS_H });
    y += LENS_H + 12 + HEAD;
    if (uses.length) headings.push({ text: "Uses", x: left, y: y - 10 });
    for (const id of uses) {
      nodes.set(id, { x: left + (cw - w(id)) / 2, y, width: w(id), height: NODE_H });
      y += NODE_H + ROW_GAP;
    }
    const laid = touching
      .filter((e) => nodes.has(e.from) && nodes.has(e.to))
      .map((e) => {
        const path = sidePath(nodes.get(e.from)!, nodes.get(e.to)!, e.from === selected ? 1 : -1, 64);
        return { from: e.from, to: e.to, path, mid: midOf(path) };
      });
    return { nodes, groups: [], edges: laid, width: Math.ceil(left + cw + 64 + MARGIN), height: Math.ceil(y - ROW_GAP + MARGIN), selected, usedBy, uses, vertical, headings, gap: 0 };
  }

  // with nothing using it, the left column is left out: the sentence that says so goes above the component instead
  const lw = usedBy.length ? Math.max(...usedBy.map(w)) : 0;
  const rw = uses.length ? Math.max(...uses.map(w)) : 0;
  const rows = Math.max(usedBy.length, uses.length, 1);
  const centre = MARGIN + HEAD + Math.max((rows * LENS_ROW - 36) / 2, LENS_H / 2);
  const column = (ids: string[], x: number, cw: number) =>
    ids.forEach((id, i) => nodes.set(id, { x: x + (cw - w(id)), y: round(centre - ((ids.length - 1) * LENS_ROW) / 2 + i * LENS_ROW - NODE_H / 2), width: w(id), height: NODE_H }));
  const lx = MARGIN;
  const sx = usedBy.length ? lx + lw + gap : lx;
  const rx = sx + sw + gap;
  column(usedBy, lx, lw);
  nodes.set(selected, { x: sx, y: round(centre - LENS_H / 2), width: sw, height: LENS_H });
  // the users' column is right-aligned against the gap; what it uses is left-aligned
  uses.forEach((id, i) => nodes.set(id, { x: rx, y: round(centre - ((uses.length - 1) * LENS_ROW) / 2 + i * LENS_ROW - NODE_H / 2), width: w(id), height: NODE_H }));
  const top = Math.min(...[...nodes.values()].map((b) => b.y));
  headings.push(usedBy.length ? { text: "Used by", x: lx, y: top - 14 } : { text: "Nothing on the map uses it.", x: sx, y: top - 14 });
  if (uses.length) headings.push({ text: "Uses", x: rx, y: top - 14 });
  const laid = touching.map((e) => {
    const path = edgePath(nodes.get(e.from)!, nodes.get(e.to)!);
    return { from: e.from, to: e.to, path, mid: midOf(path) };
  });
  const right = uses.length ? rx + rw : sx + sw;
  const bottom = Math.max(...[...nodes.values()].map((b) => b.y + b.height));
  return { nodes, groups: [], edges: laid, width: Math.ceil(right + MARGIN), height: Math.ceil(bottom + MARGIN), selected, usedBy, uses, vertical, headings, gap };
}

/** The smallest scale at which the drawing's smallest text (12.5px) still reads at 12px. */
export const READABLE = 0.96;

/**
 * The lens for the room it will be shown in: side by side when that fits across at a readable size, otherwise the
 * three bands stacked, so no component of it is ever pushed under a panel.
 */
export function chooseLens(d: Graph, selected: string, room: number): LensLayout | null {
  const labels = d.edges.filter((e) => (e.from === selected || e.to === selected) && e.label).map((e) => textWidth(e.label!, 12) + 40);
  const wanted = Math.min(LENS_GAP_MAX, Math.max(LENS_GAP, ...labels));
  for (const gap of wanted > LENS_GAP ? [wanted, LENS_GAP] : [LENS_GAP]) {
    const across = layoutLens(d, selected, { gap });
    if (!across || across.width * READABLE <= room) return across;
  }
  return layoutLens(d, selected, { vertical: true });
}

/**
 * An arrow from one box to another: side to side when one is left of the other, straight down or up between
 * neighbours in a column, and otherwise looping round the right of the column.
 */
export function edgePath(a: Box, b: Box): string {
  const ay = a.y + a.height / 2;
  const by = b.y + b.height / 2;
  if (b.x >= a.x + a.width + 8) {
    const x1 = a.x + a.width;
    const x2 = b.x - 2;
    const m = (x1 + x2) / 2;
    return `M${round(x1)} ${round(ay)}C${round(m)} ${round(ay)} ${round(m)} ${round(by)} ${round(x2)} ${round(by)}`;
  }
  if (b.x + b.width <= a.x - 8) {
    const x1 = a.x;
    const x2 = b.x + b.width + 2;
    const m = (x1 + x2) / 2;
    return `M${round(x1)} ${round(ay)}C${round(m)} ${round(ay)} ${round(m)} ${round(by)} ${round(x2)} ${round(by)}`;
  }
  const down = b.y > a.y;
  const gap = down ? b.y - (a.y + a.height) : a.y - (b.y + b.height);
  if (gap >= 0 && gap <= ROW_GAP + 4) {
    const cx = round(Math.max(a.x, b.x) + Math.min(a.width, b.width) / 2);
    return down ? `M${cx} ${round(a.y + a.height)}L${cx} ${round(b.y - 2)}` : `M${cx} ${round(a.y)}L${cx} ${round(b.y + b.height + 2)}`;
  }
  return sidePath(a, b, 1);
}

/** An arrow that leaves one box from a side and comes back into the other on the same side. */
export function sidePath(a: Box, b: Box, side: 1 | -1, cap = Infinity): string {
  const ya = a.y + a.height / 2;
  const yb = b.y + b.height / 2;
  const bulge = Math.min(cap, 30 + Math.abs(yb - ya) * 0.14);
  if (side < 0) {
    const x = Math.min(a.x, b.x) - bulge;
    return `M${round(a.x)} ${round(ya)}C${round(x)} ${round(ya)} ${round(x)} ${round(yb)} ${round(b.x - 2)} ${round(yb)}`;
  }
  const ax = a.x + a.width;
  const bx = b.x + b.width;
  const x = Math.max(ax, bx) + bulge;
  return `M${round(ax)} ${round(ya)}C${round(x)} ${round(ya)} ${round(x)} ${round(yb)} ${round(bx + 2)} ${round(yb)}`;
}

/** The point halfway along a straight line or a cubic curve written by the functions above. */
export function midOf(path: string): Point {
  const n = (path.match(/-?[\d.]+/g) ?? []).map(Number);
  if (n.length === 4) return { x: round((n[0]! + n[2]!) / 2), y: round((n[1]! + n[3]!) / 2) };
  const [x0, y0, c1x, c1y, c2x, c2y, x1, y1] = n as [number, number, number, number, number, number, number, number];
  return { x: round((x0 + 3 * c1x + 3 * c2x + x1) / 8), y: round((y0 + 3 * c1y + 3 * c2y + y1) / 8) };
}
