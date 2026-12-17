import { describe, expect, it } from "vitest";
import type { ArchitectureDiagram } from "@buddy/shared";
import { layoutArchitecture, smoothPath, type Box } from "./layout";

type Graph = Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">;

const node = (id: string, group: string | null = null, label = id.toUpperCase()) => ({ id, label, kind: "component" as const, description: null, group, path: null, pathKind: null, files: 0, packages: [], role: "part" as const, inside: null });
const edge = (from: string, to: string, label: string | null = null) => ({ from, to, label, origin: "detected" as const, addedByBuddy: false, imports: 1, evidence: [] });

const graph: Graph = {
  groups: [
    { id: "backend", label: "Backend", description: null },
    { id: "frontend", label: "Frontend", description: null },
    { id: "unused", label: "Nobody here", description: null },
  ],
  nodes: [node("web", "frontend", "Web page"), node("api", "backend", "HTTP API"), node("store", "backend", "Order store"), node("stripe", null, "Stripe"), node("user", "ghost-group")],
  edges: [edge("user", "web", "browses"), edge("web", "api", "calls over HTTP"), edge("api", "store"), edge("api", "stripe", "charges cards")],
};

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const inside = (inner: Box, outer: Box) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

describe("architecture layout", () => {
  it("places every component without overlaps, users of something above what they use", () => {
    const l = layoutArchitecture(graph);
    expect([...l.nodes.keys()].sort()).toEqual(["api", "store", "stripe", "user", "web"]);
    const boxes = [...l.nodes.values()];
    for (const a of boxes) for (const b of boxes) if (a !== b) expect(overlaps(a, b)).toBe(false);
    expect(l.nodes.get("web")!.y).toBeLessThan(l.nodes.get("api")!.y);
    expect(l.nodes.get("api")!.y).toBeLessThan(l.nodes.get("store")!.y);
  });

  it("draws a box around each group's components, with room for its name, and none for an empty or unknown group", () => {
    const l = layoutArchitecture(graph);
    expect(l.groups.map((g) => g.id).sort()).toEqual(["backend", "frontend"]);
    const backend = l.groups.find((g) => g.id === "backend")!;
    for (const id of ["api", "store"]) {
      const n = l.nodes.get(id)!;
      expect(inside(n, backend)).toBe(true);
      expect(n.y - backend.y).toBeGreaterThanOrEqual(28);
    }
    expect(inside(l.nodes.get("stripe")!, backend)).toBe(false);
    for (const g of l.groups) for (const h of l.groups) if (g !== h) expect(overlaps(g, h)).toBe(false);
  });

  it("routes each arrow from one component's edge to the other's, with its label between", () => {
    const l = layoutArchitecture(graph);
    for (const e of l.edges) {
      const from = l.nodes.get(e.from)!;
      const to = l.nodes.get(e.to)!;
      const first = e.points[0]!;
      const last = e.points.at(-1)!;
      const near = (p: { x: number; y: number }, b: Box) => p.x >= b.x - 2 && p.x <= b.x + b.width + 2 && p.y >= b.y - 2 && p.y <= b.y + b.height + 2;
      expect(near(first, from)).toBe(true);
      expect(near(last, to)).toBe(true);
    }
    expect(l.edges.find((e) => e.from === "web")!.labelAt).not.toBeNull();
    expect(l.edges.find((e) => e.to === "store")!.labelAt).toBeNull();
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

  it("keeps group boxes clear of other groups and of components outside them, in a larger diagram", () => {
    const ids = ["ui", "cli", "api", "auth", "jobs", "orders", "billing", "db", "cache", "mail", "queue", "s3"];
    const groupOf: Record<string, string | null> = { ui: "front", cli: "front", api: "core", auth: "core", jobs: "core", orders: "domain", billing: "domain", db: "data", cache: "data", queue: "data", mail: null, s3: null };
    const big: Graph = {
      groups: ["front", "core", "domain", "data"].map((id) => ({ id, label: id, description: null })),
      nodes: ids.map((id) => node(id, groupOf[id]!)),
      edges: [edge("ui", "api", "calls"), edge("cli", "api"), edge("api", "auth"), edge("api", "orders"), edge("api", "billing"), edge("jobs", "queue"), edge("orders", "db"), edge("billing", "db", "writes"), edge("billing", "mail"), edge("auth", "cache"), edge("orders", "s3"), edge("jobs", "orders"), edge("queue", "jobs")],
    };
    const l = layoutArchitecture(big);
    for (const g of l.groups) {
      for (const [id, b] of l.nodes) if (groupOf[id] !== g.id) expect(overlaps(b, g), `${id} in ${g.id}`).toBe(false);
      for (const h of l.groups) if (g !== h) expect(overlaps(g, h), `${g.id} and ${h.id}`).toBe(false);
    }
  });

  it("lays out thirty components in eight groups without overlaps", () => {
    const groups = Array.from({ length: 8 }, (_, i) => ({ id: `g${i}`, label: `Group ${i}`, description: null }));
    const nodes = Array.from({ length: 30 }, (_, i) => node(`n${i}`, i < 28 ? `g${i % 8}` : null, `Component ${i}`));
    const edges = Array.from({ length: 29 }, (_, i) => edge(`n${i}`, `n${(i * 7 + 3) % 30}`)).filter((e) => e.from !== e.to);
    const l = layoutArchitecture({ groups, nodes, edges });
    const boxes = [...l.nodes.entries()];
    for (const [a, p] of boxes) for (const [b, q] of boxes) if (a !== b) expect(overlaps(p, q), `${a} and ${b}`).toBe(false);
    for (const g of l.groups) {
      for (const [id, b] of l.nodes) if (nodes.find((n) => n.id === id)!.group !== g.id) expect(overlaps(b, g), `${id} in ${g.id}`).toBe(false);
    }
  });

  it("makes boxes wide enough for the name and the path below it, within a limit", () => {
    const l = layoutArchitecture({
      groups: [],
      nodes: [
        node("a", null, "A"),
        node("b", null, "A much longer component name than usual, really"),
        { ...node("c", null, "History"), path: "apps/web/src/pages", pathKind: "folder" as const },
      ],
      edges: [],
    });
    expect(l.nodes.get("a")!.width).toBe(136);
    expect(l.nodes.get("b")!.width).toBe(260);
    // the path, at 11px, decides this one: "apps/web/src/pages/" is 19 characters
    expect(l.nodes.get("c")!.width).toBe(Math.ceil(19 * 11 * 0.6) + 48);
  });
});

describe("group names", () => {
  it("makes a group of one component wide enough for its name, within a limit", () => {
    const named = (label: string) =>
      layoutArchitecture({ groups: [{ id: "cli", label, description: null }], nodes: [node("c", "cli", "CLI")], edges: [] });
    // the canvas fits a group's name into its width less 28 px, at 12 px
    expect(named("Command Line Interface").groups[0]!.width - 28).toBeGreaterThanOrEqual(Math.ceil(22 * 12 * 0.6));
    expect(named("A".repeat(80)).nodes.get("c")!.width).toBe(260);
    expect(named("Tools").nodes.get("c")!.width).toBe(136);
  });
});

describe("smoothPath", () => {
  it("draws a straight line for two points and rounded corners for more", () => {
    expect(smoothPath([{ x: 0, y: 0 }, { x: 0, y: 50 }])).toBe("M 0 0 L 0 50");
    expect(smoothPath([{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 50, y: 50 }])).toBe("M 0 0 L 0 25 Q 0 50 25 50 L 50 50");
  });
});
