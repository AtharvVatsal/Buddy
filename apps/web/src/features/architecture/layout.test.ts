import { describe, expect, it } from "vitest";
import type { ArchitectureDiagram } from "@buddy/shared";
import { layoutArchitecture, layoutLens, midOf, NODE_MIN_W, type Box } from "./layout";

type Graph = Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">;

const node = (id: string, group: string | null = null, label = id.toUpperCase()) => ({ id, label, kind: "component" as const, description: null, group, path: null, pathKind: null, files: 0, packages: [], role: "part" as const, inside: null });
const edge = (from: string, to: string, label: string | null = null) => ({ from, to, label, origin: "detected" as const, addedByBuddy: false, imports: 1, evidence: [] });

const graph: Graph = {
  groups: [
    { id: "backend", label: "Backend", description: null },
    { id: "frontend", label: "Frontend", description: null },
    { id: "unused", label: "Nobody here", description: null },
  ],
  nodes: [node("web", "frontend", "Web page"), node("api", "backend", "HTTP API"), node("store", "backend", "Order store"), { ...node("stripe", null, "Stripe"), kind: "external" as const }, node("user", "ghost-group")],
  edges: [edge("user", "web", "browses"), edge("web", "api", "calls over HTTP"), edge("api", "store"), edge("api", "stripe", "charges cards")],
};

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const inside = (inner: Box, outer: Box) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const near = (p: { x: number; y: number }, b: Box) => p.x >= b.x - 3 && p.x <= b.x + b.width + 3 && p.y >= b.y - 3 && p.y <= b.y + b.height + 3;
const ends = (path: string) => {
  const n = (path.match(/-?[\d.]+/g) ?? []).map(Number);
  return { first: { x: n[0]!, y: n[1]! }, last: { x: n.at(-2)!, y: n.at(-1)! } };
};

/** Thirty components in eight groups, with arrows running forwards, back and within groups. */
const large = (): Graph => {
  const groups = Array.from({ length: 8 }, (_, g) => ({ id: `g${g}`, label: `Group number ${g}`, description: null }));
  const nodes = Array.from({ length: 30 }, (_, i) => node(`n${i}`, `g${i % 8}`, `Component ${i} with a name`));
  const edges = Array.from({ length: 29 }, (_, i) => edge(`n${i}`, `n${(i * 7 + 3) % 30}`)).filter((e) => e.from !== e.to);
  return { groups, nodes, edges };
};

describe("the whole map", () => {
  it("places every component without overlaps, users of something left of what they use", () => {
    const l = layoutArchitecture(graph);
    expect([...l.nodes.keys()].sort()).toEqual(["api", "store", "stripe", "user", "web"]);
    const boxes = [...l.nodes.values()];
    for (const a of boxes) for (const b of boxes) if (a !== b) expect(overlaps(a, b)).toBe(false);
    // across groups the flow reads left to right
    expect(l.nodes.get("user")!.x).toBeLessThan(l.nodes.get("web")!.x);
    expect(l.nodes.get("web")!.x).toBeLessThan(l.nodes.get("api")!.x);
    expect(l.nodes.get("api")!.x).toBeLessThan(l.nodes.get("stripe")!.x);
    // inside a group, users above what they use
    expect(l.nodes.get("api")!.y).toBeLessThan(l.nodes.get("store")!.y);
  });

  it("draws a box around each group's components, with room for its name, and none for an empty or unknown group", () => {
    const l = layoutArchitecture(graph);
    expect(l.groups.map((g) => g.id).sort()).toEqual(["_outside", "backend", "frontend"]);
    const backend = l.groups.find((g) => g.id === "backend")!;
    for (const id of ["api", "store"]) {
      const n = l.nodes.get(id)!;
      expect(inside(n, backend)).toBe(true);
      expect(n.y - backend.y).toBeGreaterThanOrEqual(28);
    }
    expect(inside(l.nodes.get("stripe")!, backend)).toBe(false);
    for (const g of l.groups) for (const h of l.groups) if (g !== h) expect(overlaps(g, h)).toBe(false);
  });

  it("boxes outside systems that belong to no group as outside the project; callers stay on their own", () => {
    const withCaller: Graph = { ...graph, nodes: [...graph.nodes, { ...node("shopper"), kind: "actor" as const, label: "Shopper" }], edges: [...graph.edges, edge("shopper", "web")] };
    const l = layoutArchitecture(withCaller);
    const outside = l.groups.find((g) => g.id === "_outside")!;
    expect(outside.label).toBe("Outside the project");
    expect(inside(l.nodes.get("stripe")!, outside)).toBe(true);
    // a caller starts the flow, so it stands at the left, not in a box with what the project calls
    expect(inside(l.nodes.get("shopper")!, outside)).toBe(false);
    expect(l.nodes.get("shopper")!.x).toBeLessThan(l.nodes.get("web")!.x);
    // a component in an unknown group is still on its own, not called outside
    expect(inside(l.nodes.get("user")!, outside)).toBe(false);
  });

  it("routes each arrow from one component's edge to the other's, with a midpoint for its label", () => {
    const l = layoutArchitecture(graph);
    expect(l.edges).toHaveLength(4);
    for (const e of l.edges) {
      const { first, last } = ends(e.path);
      expect(near(first, l.nodes.get(e.from)!)).toBe(true);
      expect(near(last, l.nodes.get(e.to)!)).toBe(true);
      expect(Number.isFinite(e.mid.x) && Number.isFinite(e.mid.y)).toBe(true);
    }
  });

  it("fits everything inside its width and height, and always lays the same diagram out the same way", () => {
    const l = layoutArchitecture(graph);
    for (const b of [...l.nodes.values(), ...l.groups]) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(l.width);
      expect(b.y + b.height).toBeLessThanOrEqual(l.height);
    }
    expect(layoutArchitecture(graph)).toEqual(l);
  });

  it("lays out thirty components in eight groups, with mutual imports, without overlaps", () => {
    const g = large();
    g.edges.push(edge("n3", "n0"), edge("n0", "n3"));
    const l = layoutArchitecture(g);
    expect(l.nodes.size).toBe(30);
    const boxes = [...l.nodes.values()];
    for (const a of boxes) for (const b of boxes) if (a !== b) expect(overlaps(a, b)).toBe(false);
    for (const x of l.groups) for (const y of l.groups) if (x !== y) expect(overlaps(x, y)).toBe(false);
    for (const n of g.nodes) expect(inside(l.nodes.get(n.id)!, l.groups.find((x) => x.id === n.group)!)).toBe(true);
  });

  it("makes boxes wide enough for the name and the path below it, within a limit", () => {
    const long = { ...node("x", null, "A component"), path: "src/a/very/long/path/that/goes/on/and/on/forever", pathKind: "folder" as const };
    const l = layoutArchitecture({ groups: [], nodes: [node("a"), long], edges: [] });
    expect(l.nodes.get("a")!.width).toBe(NODE_MIN_W);
    expect(l.nodes.get("x")!.width).toBeGreaterThan(NODE_MIN_W);
    expect(l.nodes.get("x")!.width).toBeLessThanOrEqual(264);
  });

  it("stacks everything in one column on a phone, keeping the order", () => {
    const l = layoutArchitecture(graph, { narrow: true });
    const xs = new Set([...l.nodes.values()].map((b) => b.x));
    expect(xs.size).toBe(1);
    expect(l.nodes.get("user")!.y).toBeLessThan(l.nodes.get("web")!.y);
    expect(l.nodes.get("web")!.y).toBeLessThan(l.nodes.get("api")!.y);
    // arrows bend out to the sides, so the width leaves room on both
    const box = l.nodes.get("api")!;
    expect(box.x).toBeGreaterThanOrEqual(30);
    expect(l.width - (box.x + box.width)).toBeGreaterThanOrEqual(30);
    // and the column fits a phone at a readable size
    expect(l.width * 0.96).toBeLessThanOrEqual(370);
  });
});

describe("the lens", () => {
  it("puts what uses a component on its left and what it uses on its right, with only the arrows that meet it", () => {
    const l = layoutLens(graph, "api")!;
    expect(l.usedBy).toEqual(["web"]);
    expect(l.uses).toEqual(["store", "stripe"]);
    expect([...l.nodes.keys()].sort()).toEqual(["api", "store", "stripe", "web"]);
    const api = l.nodes.get("api")!;
    expect(l.nodes.get("web")!.x + l.nodes.get("web")!.width).toBeLessThan(api.x);
    for (const id of ["store", "stripe"]) expect(l.nodes.get(id)!.x).toBeGreaterThan(api.x + api.width);
    expect(l.edges.map((e) => `${e.from}>${e.to}`).sort()).toEqual(["api>store", "api>stripe", "web>api"]);
    expect(l.headings.map((h) => h.text)).toEqual(["Used by", "Uses"]);
    for (const b of l.nodes.values()) expect(b.x + b.width).toBeLessThanOrEqual(l.width);
  });

  it("says when nothing uses it, and shows a component used both ways once", () => {
    const g: Graph = { ...graph, edges: [...graph.edges, edge("store", "api")] };
    const l = layoutLens(g, "api")!;
    expect(l.usedBy).toEqual(["web", "store"]);
    expect(l.uses).toEqual(["stripe"]);
    const alone = layoutLens(graph, "user")!;
    expect(alone.headings.map((h) => h.text)).toEqual(["Nothing on the map uses it.", "Uses"]);
    // no empty column is kept for users that aren't there
    expect(alone.nodes.get("user")!.x).toBe(24);
  });

  it("stacks the three bands when asked, users above, inside its width", () => {
    const l = layoutLens(graph, "api", { vertical: true })!;
    expect(l.nodes.get("web")!.y).toBeLessThan(l.nodes.get("api")!.y);
    expect(l.nodes.get("store")!.y).toBeGreaterThan(l.nodes.get("api")!.y);
    for (const b of l.nodes.values()) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(l.width);
      expect(b.y + b.height).toBeLessThanOrEqual(l.height);
    }
    expect(l.width).toBeLessThan(layoutLens(graph, "api")!.width);
  });

  it("widens the space between the bands for long labels when there is room, and keeps it tight when there isn't", async () => {
    const { chooseLens } = await import("./layout");
    const wordy: Graph = { ...graph, edges: graph.edges.map((e) => (e.from === "api" && e.to === "store" ? { ...e, label: "writes every order it takes to the store" } : e)) };
    expect(chooseLens(wordy, "api", 2000)!.gap).toBeGreaterThan(200);
    const tight = chooseLens(wordy, "api", 960)!;
    expect(tight.vertical).toBe(false);
    expect(tight.gap).toBe(132);
  });

  it("is null for a component that isn't in the diagram", () => {
    expect(layoutLens(graph, "nope")).toBeNull();
  });
});

describe("midOf", () => {
  it("finds the middle of a line and of a curve", () => {
    expect(midOf("M0 0L10 20")).toEqual({ x: 5, y: 10 });
    expect(midOf("M0 0C10 0 10 20 20 20")).toEqual({ x: 10, y: 10 });
  });
});
