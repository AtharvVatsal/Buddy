import { describe, expect, it } from "vitest";
import type { CodeModule } from "@buddy/shared";
import { edgePath, layoutModules, NODE_H, NODE_W } from "./layout";

const mod = (name: string, dependsOn: string[] = []): CodeModule => ({
  name,
  files: 3,
  codeFiles: 3,
  lines: 100,
  symbols: 10,
  testFiles: 0,
  dependsOn: dependsOn.map((module) => ({ module, imports: 2 })),
  usedBy: [],
  packages: [],
});

const at = (layout: ReturnType<typeof layoutModules>, name: string) => layout.nodes.find((n) => n.name === name)!;

describe("layoutModules", () => {
  it("puts what depends on others above what it depends on", () => {
    const l = layoutModules([mod("web", ["shared"]), mod("server", ["shared", "db"]), mod("db", ["shared"]), mod("shared")]);
    expect(at(l, "web").layer).toBe(0);
    expect(at(l, "server").layer).toBe(0);
    expect(at(l, "db").layer).toBe(1);
    expect(at(l, "shared").layer).toBe(2); // below both web and db
    expect(at(l, "shared").y).toBeGreaterThan(at(l, "db").y);
    expect(l.edges.every((e) => !e.backward)).toBe(true);
  });

  it("never overlaps two modules, and stays inside the drawing", () => {
    const names = Array.from({ length: 14 }, (_, i) => `m${i}`);
    const l = layoutModules(names.map((n, i) => mod(n, i > 3 ? [names[i % 4]!] : [])));
    for (const a of l.nodes) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x + a.width).toBeLessThanOrEqual(l.width);
      expect(a.y + a.height).toBeLessThanOrEqual(l.height);
      for (const b of l.nodes) {
        if (a === b) continue;
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap, `${a.name} / ${b.name}`).toBe(false);
      }
    }
  });

  it("copes with a cycle by marking the closing edge as backward, and still lays everything out", () => {
    const l = layoutModules([mod("a", ["b"]), mod("b", ["c"]), mod("c", ["a"])]);
    expect(l.nodes).toHaveLength(3);
    expect(l.edges.filter((e) => e.backward)).toHaveLength(1);
    expect(new Set(l.nodes.map((n) => n.layer)).size).toBe(3);
  });

  it("ignores edges to modules that are not shown and self edges", () => {
    const l = layoutModules([mod("a", ["a", "elsewhere", "b"]), mod("b")]);
    expect(l.edges).toEqual([{ from: "a", to: "b", imports: 2, backward: false }]);
  });

  it("handles no modules, one module, and modules with no edges", () => {
    expect(layoutModules([]).nodes).toEqual([]);
    const one = layoutModules([mod("only")]);
    expect(one.nodes).toHaveLength(1);
    expect(one.width).toBeGreaterThanOrEqual(NODE_W);
    expect(one.height).toBeGreaterThanOrEqual(NODE_H);
    const flat = layoutModules([mod("a"), mod("b"), mod("c")]);
    expect(new Set(flat.nodes.map((n) => n.y)).size).toBe(1);
  });

  it("is deterministic", () => {
    const input = [mod("web", ["shared"]), mod("server", ["shared"]), mod("shared")];
    expect(layoutModules(input)).toEqual(layoutModules([...input].reverse()));
  });
});

describe("edgePath", () => {
  it("runs from the bottom of the upper node to the top of the lower one", () => {
    const l = layoutModules([mod("a", ["b"]), mod("b")]);
    const d = edgePath(at(l, "a"), at(l, "b"));
    expect(d.startsWith(`M ${at(l, "a").x + NODE_W / 2} ${at(l, "a").y + NODE_H}`)).toBe(true);
    expect(d.endsWith(`${at(l, "b").x + NODE_W / 2} ${at(l, "b").y}`)).toBe(true);
  });

  it("arcs over the top for two modules in the same row", () => {
    const l = layoutModules([mod("a"), mod("b")]);
    expect(edgePath(at(l, "a"), at(l, "b"))).toMatch(/^M [\d.]+ [\d.]+ C /);
  });
});
