import { describe, expect, it } from "vitest";
import type { ArchitectureDiagram } from "@buddy/shared";
import { chooseLens, layoutArchitecture, READABLE } from "./layout";
import { fitView, OVERLAY_ROOM, type Insets } from "./Viewport";

describe("fitting a drawing to its view", () => {
  it("keeps the drawing clear of the legend and the zoom controls along the bottom", () => {
    const v = fitView(600, 600, 1200, 1200);
    expect(v.y + 1200 * v.k).toBeLessThanOrEqual(600 - OVERLAY_ROOM);
    expect(v.y).toBeGreaterThanOrEqual(0);
    // centred across
    expect(v.x).toBeCloseTo((600 - 1200 * v.k) / 2);
  });

  it("never enlarges a small drawing past its real size", () => {
    const v = fitView(800, 600, 200, 100);
    expect(v.k).toBe(1);
    expect(v.y + 100).toBeLessThanOrEqual(600 - OVERLAY_ROOM);
  });

  it("shows the drawing at its real size when the view has no size yet", () => {
    expect(fitView(0, 0, 500, 500)).toEqual({ x: 0, y: 0, k: 1 });
  });

  it("fits inside what the panels leave free", () => {
    const insets: Insets = { top: 80, right: 420, bottom: 72, left: 16 };
    const v = fitView(1440, 844, 900, 500, insets);
    expect(v.x).toBeGreaterThanOrEqual(16);
    expect(v.x + 900 * v.k).toBeLessThanOrEqual(1440 - 420);
    expect(v.y).toBeGreaterThanOrEqual(80);
    expect(v.y + 500 * v.k).toBeLessThanOrEqual(844 - 72);
  });

  it("keeps text readable when asked: a large drawing opens at its top left, not shrunk to fit", () => {
    const insets: Insets = { top: 80, right: 420, bottom: 72, left: 16 };
    const v = fitView(1440, 844, 3000, 2000, insets, { readable: true });
    expect(v.k).toBe(READABLE);
    expect(v.x).toBe(16);
    expect(v.y).toBe(80);
    // a tall, narrow drawing is fitted across and shown from its top
    const tall = fitView(1440, 844, 600, 3000, insets, { readable: true });
    expect(tall.k).toBe(1);
    expect(tall.y).toBe(80);
  });
});

const node = (id: string, label: string, path: string | null = `src/${id}`) => ({
  id,
  label,
  kind: "component" as const,
  description: null,
  group: null,
  path,
  pathKind: path ? ("folder" as const) : null,
  files: 3,
  packages: [],
  role: "part" as const,
  inside: null,
});
const edge = (from: string, to: string, label: string | null = null) => ({ from, to, label, origin: "detected" as const, addedByBuddy: false, imports: 4, evidence: [] });

/** A server used by two things that uses four, with long paths: the case that once slid under the inspector. */
const busy: Pick<ArchitectureDiagram, "groups" | "nodes" | "edges"> = {
  groups: [],
  nodes: [
    node("server", "Server", "apps/server/src"),
    node("svc", "Project Service", "apps/server/src/modules"),
    node("web", "Web App", "apps/web/src"),
    node("cli", "Command-line interface", "packages/cli/src"),
    node("db", "Database", "packages/database"),
    node("shared", "Shared contracts", "packages/shared/src"),
    node("hook", "Hook", "packages/hook/src"),
    node("mcp", "MCP server", "packages/mcp/src"),
  ],
  edges: [edge("server", "svc", "Handles core logic"), edge("web", "svc"), edge("svc", "db", "Stores data"), edge("svc", "shared"), edge("svc", "hook"), edge("svc", "mcp"), edge("server", "cli"), edge("server", "db"), edge("server", "shared")],
};

/** The studio's free area at each width the design is checked at: the inspector beside it, or a sheet below it. */
const STUDIOS: { name: string; w: number; h: number; insets: Insets }[] = [
  { name: "1440", w: 1440, h: 844, insets: { top: 76, right: 436, bottom: 72, left: 16 } },
  { name: "1280", w: 1280, h: 744, insets: { top: 76, right: 436, bottom: 72, left: 16 } },
  { name: "1024", w: 1024, h: 712, insets: { top: 76, right: 372, bottom: 72, left: 16 } },
  { name: "390", w: 390, h: 790, insets: { top: 116, right: 10, bottom: 196, left: 10 } },
];

describe("the lens is never under a panel", () => {
  for (const s of STUDIOS) {
    it(`keeps every component of the lens inside the free area at ${s.name}px, at a readable size`, () => {
      const room = s.w - s.insets.left - s.insets.right;
      const lens = chooseLens(busy, "svc", room)!;
      const v = fitView(s.w, s.h, lens.width, lens.height, s.insets, { readable: true });
      expect(v.k).toBeGreaterThanOrEqual(READABLE);
      for (const b of lens.nodes.values()) {
        const left = v.x + b.x * v.k;
        const right = v.x + (b.x + b.width) * v.k;
        expect(left).toBeGreaterThanOrEqual(s.insets.left);
        expect(right).toBeLessThanOrEqual(s.w - s.insets.right);
      }
    });
  }

  it("lays out side by side at 1440 a component nothing uses, with four it uses", () => {
    expect(chooseLens(busy, "server", 1440 - 436 - 16)!.vertical).toBe(false);
  });

  it("lays the lens side by side where there is room, and stacks it where there isn't", () => {
    expect(chooseLens(busy, "svc", 1440 - 436 - 16)!.vertical).toBe(false);
    expect(chooseLens(busy, "svc", 1024 - 372 - 16)!.vertical).toBe(true);
  });

  it("opens a whole map too large for the room at a readable size, from its top left", () => {
    const l = layoutArchitecture(busy);
    const v = fitView(1024, 712, l.width * 2, l.height * 2, STUDIOS[2]!.insets, { readable: true });
    expect(v.k).toBeGreaterThanOrEqual(READABLE);
  });
});
