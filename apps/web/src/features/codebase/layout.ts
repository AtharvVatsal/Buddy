import type { CodeModule } from "@buddy/shared";

/**
 * A layered layout for the module graph. Modules that nothing else depends on (apps, entry points) sit at the
 * top; the modules they build on sit below them, so an arrow always points downward to what is depended on.
 * Cycles are broken by ignoring the edge that closes them (the graph still shows it, as an upward arrow).
 */
export interface GraphNode {
  name: string;
  layer: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  imports: number;
  /** The edge points upward: it closes a cycle. */
  backward: boolean;
}

export interface GraphLayout {
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
}

export const NODE_W = 168;
export const NODE_H = 46;
const GAP_X = 28;
const GAP_Y = 72;
const PAD = 16;

export function layoutModules(input: CodeModule[]): GraphLayout {
  const modules = [...input].sort((a, b) => a.name.localeCompare(b.name)); // the same modules always draw the same way
  const known = new Set(modules.map((m) => m.name));
  const edges: GraphEdge[] = [];
  const adjacency = new Map<string, string[]>();
  for (const m of modules) {
    for (const d of m.dependsOn) {
      if (!known.has(d.module) || d.module === m.name) continue;
      edges.push({ from: m.name, to: d.module, imports: d.imports, backward: false });
      (adjacency.get(m.name) ?? adjacency.set(m.name, []).get(m.name)!).push(d.module);
    }
  }

  // find back edges with a depth-first search, in a stable order
  const state = new Map<string, 0 | 1 | 2>();
  const back = new Set<string>();
  const visit = (n: string) => {
    state.set(n, 1);
    for (const next of [...(adjacency.get(n) ?? [])].sort()) {
      const s = state.get(next) ?? 0;
      if (s === 1) back.add(`${n}\0${next}`);
      else if (s === 0) visit(next);
    }
    state.set(n, 2);
  };
  for (const name of [...known].sort()) if (!state.has(name)) visit(name);
  for (const e of edges) e.backward = back.has(`${e.from}\0${e.to}`);

  // layer = the longest chain of dependents above a module
  const forward = edges.filter((e) => !e.backward);
  const layer = new Map<string, number>([...known].map((n) => [n, 0]));
  for (let pass = 0; pass < known.size; pass++) {
    let changed = false;
    for (const e of forward) {
      const want = (layer.get(e.from) ?? 0) + 1;
      if (want > (layer.get(e.to) ?? 0)) {
        layer.set(e.to, want);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const rows = new Map<number, string[]>();
  for (const m of modules) (rows.get(layer.get(m.name) ?? 0) ?? rows.set(layer.get(m.name) ?? 0, []).get(layer.get(m.name) ?? 0)!).push(m.name);
  const order = (names: string[], above: Map<string, number>) =>
    [...names].sort((a, b) => (above.get(a) ?? Infinity) - (above.get(b) ?? Infinity) || a.localeCompare(b));

  // order each row by the average position of the modules above that point at it (one sweep is enough to untangle most graphs)
  const position = new Map<string, number>();
  const nodes: GraphNode[] = [];
  const layers = [...rows.keys()].sort((a, b) => a - b);
  const widest = Math.max(...layers.map((l) => rows.get(l)!.length), 1);
  const width = PAD * 2 + widest * NODE_W + (widest - 1) * GAP_X;
  for (const l of layers) {
    const incoming = new Map<string, number[]>();
    for (const e of forward) if ((layer.get(e.to) ?? 0) === l) (incoming.get(e.to) ?? incoming.set(e.to, []).get(e.to)!).push(position.get(e.from) ?? 0);
    const bary = new Map([...incoming].map(([n, ps]) => [n, ps.reduce((s, p) => s + p, 0) / ps.length]));
    const names = order(rows.get(l)!, bary);
    const rowWidth = names.length * NODE_W + (names.length - 1) * GAP_X;
    const left = (width - rowWidth) / 2;
    names.forEach((name, i) => {
      const x = left + i * (NODE_W + GAP_X);
      position.set(name, x);
      nodes.push({ name, layer: l, x, y: PAD + l * (NODE_H + GAP_Y), width: NODE_W, height: NODE_H });
    });
  }
  const height = PAD * 2 + layers.length * NODE_H + Math.max(0, layers.length - 1) * GAP_Y;
  return { nodes, edges, width, height };
}

/** An SVG path from the bottom of `from` to the top of `to` (or the reverse for an upward edge). */
export function edgePath(from: GraphNode, to: GraphNode): string {
  const downward = to.y >= from.y;
  const x1 = from.x + from.width / 2;
  const x2 = to.x + to.width / 2;
  if (to.y === from.y) {
    // same row: arc over the top
    const y = from.y;
    const lift = 26;
    return `M ${x1} ${y} C ${x1} ${y - lift}, ${x2} ${y - lift}, ${x2} ${y}`;
  }
  const y1 = downward ? from.y + from.height : from.y;
  const y2 = downward ? to.y : to.y + to.height;
  const mid = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`;
}
