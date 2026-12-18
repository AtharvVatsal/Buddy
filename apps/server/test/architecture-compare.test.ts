import { afterEach, describe, expect, it } from "vitest";
import { ArchitectureComparisonSchema, type ArchitectureEdge, type ArchitectureNode } from "@buddy/shared";
import { compareViews } from "../src/modules/architecture/compare";
import type { TestApp } from "./helpers";
import { drawStore, makeOverview, PROPOSAL, shopApp } from "./architecture-fixture";
import { startFakeModel, type FakeModel } from "./model-fixture";

const node = (id: string, label: string, path: string | null, kind: ArchitectureNode["kind"] = "component"): ArchitectureNode => ({
  id,
  label,
  kind,
  description: null,
  group: null,
  path,
  pathKind: path === null ? null : "folder",
  files: path === null ? 0 : 1,
  packages: [],
  role: "part",
  inside: null,
});
const edge = (from: string, to: string, origin: ArchitectureEdge["origin"] = "detected"): ArchitectureEdge => ({
  from,
  to,
  label: null,
  origin,
  addedByBuddy: false,
  imports: origin === "detected" ? 1 : 0,
  evidence: [],
});

describe("comparing two diagrams", () => {
  it("matches components by path, and pathless ones by label ignoring case", () => {
    const older = { nodes: [node("api", "API", "src/api"), node("customer", "Customer", null, "actor")], edges: [] };
    const newer = { nodes: [node("http", "HTTP API", "src/api"), node("buyer", "customer", null, "actor")], edges: [] };
    expect(compareViews(older, newer)).toEqual({ added: [], removed: [], renamed: [{ id: "http", before: "API" }], gained: [], lost: [] });
  });

  it("lists parts added and removed, and found dependencies gained and lost", () => {
    const older = { nodes: [node("api", "API", "src/api"), node("store", "Store", "src/store")], edges: [edge("api", "store")] };
    const newer = { nodes: [node("api", "API", "src/api"), node("jobs", "Jobs", "src/jobs")], edges: [edge("api", "jobs"), edge("jobs", "api", "inferred")] };
    const diff = compareViews(older, newer);
    expect(diff.added).toEqual(["jobs"]);
    expect(diff.removed.map((n) => [n.id, n.label])).toEqual([["gone:store", "Store"]]);
    expect(diff.renamed).toEqual([]);
    expect(diff.gained).toEqual([{ from: "api", to: "jobs" }]);
    expect(diff.lost).toEqual([{ from: "api", to: "gone:store" }]);
  });

  it("counts a dependency as kept when both ends are matched, whatever their ids", () => {
    const older = { nodes: [node("a", "A", "src/a"), node("b", "B", "src/b")], edges: [edge("a", "b")] };
    const newer = { nodes: [node("x", "A", "src/a"), node("y", "B", "src/b")], edges: [edge("x", "y")] };
    expect(compareViews(older, newer)).toEqual({ added: [], removed: [], renamed: [], gained: [], lost: [] });
  });
});

describe("comparing kept diagrams over HTTP", () => {
  let fake: FakeModel;
  let t: TestApp;
  let id: string;
  afterEach(async () => {
    await t.close();
    await fake.close();
  });
  const compare = (from: string, to: string) => t.call(`/api/projects/${id}/architecture/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);

  async function setUp() {
    fake = await startFakeModel();
    fake.answer = () => PROPOSAL;
    ({ t, id } = await shopApp(fake));
    await t.call({ method: "PUT", url: "/api/model-provider", payload: { enabled: true } });
  }

  it("compares only diagrams of the same level and project", async () => {
    await setUp();
    const overview = (await makeOverview(t, id)).diagram!.id;
    const store = (await drawStore(t, id)).diagram!.id;
    const levels = await compare(overview, store);
    expect(levels.statusCode).toBe(409);
    expect(levels.json().error.message).toBe("Only diagrams of the same level can be compared.");
    const gone = await compare(overview, "no-such-view");
    expect(gone.statusCode).toBe(404);
    expect(gone.json().error.message).toBe("That diagram isn't kept any more.");
    expect((await compare(overview, overview)).statusCode).toBe(400);
  });

  it("answers with both diagrams' summaries and what changed", async () => {
    await setUp();
    const first = (await makeOverview(t, id)).diagram!.id;
    fake.answer = () => ({ ...PROPOSAL, nodes: PROPOSAL.nodes.filter((n) => n.id !== "report").map((n) => (n.id === "api" ? { ...n, label: "Shop API" } : n)) });
    await new Promise((r) => setTimeout(r, 5));
    const second = (await makeOverview(t, id)).diagram!.id;
    const res = await compare(first, second);
    expect(res.statusCode, res.body).toBe(200);
    const diff = ArchitectureComparisonSchema.parse(res.json());
    expect(diff.from.id).toBe(first);
    expect(diff.to.id).toBe(second);
    expect(diff.renamed).toEqual([{ id: "api", before: "HTTP API" }]);
    expect(diff.removed.map((n) => n.label)).toEqual(["Report script"]);
  });
});
