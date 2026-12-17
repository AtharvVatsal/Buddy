import { describe, expect, it } from "vitest";
import { checkProposal, staleness, type CodeFacts } from "../src/modules/architecture/check";
import { readProposal, type Proposal } from "../src/modules/architecture/proposal";

/** A small web shop: an API that uses a store, a web app that calls nothing in the project, payments through Stripe. */
function facts(over: Partial<CodeFacts> = {}): CodeFacts {
  const files = ["api/server.ts", "api/routes.ts", "api/pay.ts", "store/db.ts", "store/orders.ts", "web/main.ts", "lib/log.ts"];
  return {
    indexed: [...files, "README.md", "docs/guide.md"],
    files,
    imports: [
      { from: "api/server.ts", to: "store/db.ts" },
      { from: "api/routes.ts", to: "store/orders.ts" },
      { from: "store/orders.ts", to: "store/db.ts" },
      { from: "store/db.ts", to: "lib/log.ts" },
      { from: "api/routes.ts", to: "lib/log.ts" },
    ],
    packages: [
      { from: "api/pay.ts", name: "stripe" },
      { from: "store/db.ts", name: "better-sqlite3" },
    ],
    ...over,
  };
}

const node = (id: string, path: string | null, more: Record<string, unknown> = {}) => ({ id, label: id.toUpperCase(), kind: "component", description: null, group: null, path, packages: [], ...more });

function proposal(p: Partial<Record<keyof Proposal, unknown>>): Proposal {
  const r = readProposal({ explanation: "A shop.", groups: [], nodes: [], edges: [], ...p });
  if ("problems" in r) throw new Error(r.problems.join("; "));
  return r.proposal;
}

describe("reading what the model proposed", () => {
  it("turns ids into safe ids, consistently for nodes and the arrows between them", () => {
    const r = readProposal({ explanation: "x", groups: [{ id: "Core Services", label: "Core" }], nodes: [{ id: "API-Server", label: "API", group: "Core Services" }, { id: "2db", label: "DB" }], edges: [{ from: "API-Server", to: "2db" }] });
    expect("proposal" in r && r.proposal).toMatchObject({
      groups: [{ id: "core_services" }],
      nodes: [{ id: "api_server", group: "core_services", kind: "component", path: null, packages: [] }, { id: "c_2db" }],
      edges: [{ from: "api_server", to: "c_2db", label: null }],
    });
  });

  it("takes a missing id from the label, so arrows may name a component either way", () => {
    const r = readProposal({ nodes: [{ label: "Web App" }, { id: "api" }], edges: [{ from: "Web App", to: "api" }] });
    expect("proposal" in r && r.proposal.edges).toEqual([{ from: "web_app", to: "api", label: null }]);
  });

  it("fills in what a model may leave out, and reads an unknown kind as a component", () => {
    const r = readProposal({ nodes: [{ id: "a", kind: "microservice" }] });
    expect("proposal" in r && r.proposal).toEqual({ explanation: "", groups: [], nodes: [{ id: "a", label: "a", kind: "component", description: null, group: null, path: null, packages: [] }], edges: [] });
  });

  it("asks again, saying why, when there is nothing usable or two components share an id", () => {
    expect(readProposal("a diagram")).toEqual({ problems: ["The answer must be a JSON object with explanation, groups, nodes and edges."] });
    expect(readProposal({ nodes: [] })).toEqual({ problems: ["nodes: list at least one component."] });
    expect(readProposal({ nodes: [{ kind: "store" }] })).toEqual({ problems: ['nodes[0]: every component needs an "id".'] });
    expect(readProposal({ nodes: [{ id: "Api" }, { id: "api" }] })).toEqual({ problems: ['nodes: two components have the id "api"; give each its own.'] });
  });
});

describe("checking a proposal against the code", () => {
  it("makes an arrow solid only when the imports show it, with the imports as evidence", () => {
    const c = checkProposal(
      proposal({
        nodes: [node("api", "api"), node("store", "store"), node("web", "web")],
        edges: [
          { from: "api", to: "store", label: "saves orders" },
          { from: "web", to: "api", label: "calls over HTTP" },
        ],
      }),
      facts(),
    );
    expect(c.edges).toEqual([
      { from: "api", to: "store", label: "saves orders", origin: "detected", addedByBuddy: false, imports: 2, evidence: [{ from: "api/routes.ts", to: "store/orders.ts", package: false }, { from: "api/server.ts", to: "store/db.ts", package: false }] },
      { from: "web", to: "api", label: "calls over HTTP", origin: "inferred", addedByBuddy: false, imports: 0, evidence: [] },
    ]);
  });

  it("keeps paths that are in the project, matching their case, and removes the rest with a reason", () => {
    const c = checkProposal(proposal({ nodes: [node("api", "./API/"), node("ghost", "services/ghost"), node("docs", "docs"), node("readme", "README.md")] }), facts());
    expect(c.nodes.map((n) => [n.id, n.path, n.pathKind, n.files])).toEqual([
      ["api", "api", "folder", 3],
      ["ghost", null, null, 0],
      ["docs", "docs", "folder", 0], // in the project, but no code in it
      ["readme", "README.md", "file", 0],
    ]);
    expect(c.adjustments).toContain('GHOST: "services/ghost" isn\'t in the project, so it was removed.');
  });

  it("never keeps a path the data controls or the secret rules leave out", () => {
    const c = checkProposal(proposal({ nodes: [node("cfg", ".env"), node("api", "api")] }), facts({ indexed: [...facts().indexed, ".env"], pathAllowed: (p) => p !== ".env" }));
    expect(c.nodes[0]).toMatchObject({ id: "cfg", path: null });
  });

  it("confirms an outside system by the packages the code imports, and drops the ones it doesn't", () => {
    const c = checkProposal(
      proposal({
        nodes: [node("api", "api"), node("stripe", null, { kind: "external", packages: ["Stripe", "stripe-js"] }), node("redis", null, { kind: "external", packages: ["ioredis"] })],
        edges: [
          { from: "api", to: "stripe", label: "charges cards" },
          { from: "api", to: "redis", label: "caches" },
        ],
      }),
      facts(),
    );
    expect(c.nodes.find((n) => n.id === "stripe")!.packages).toEqual(["stripe"]);
    expect(c.edges[0]).toMatchObject({ from: "api", to: "stripe", origin: "detected", imports: 1, evidence: [{ from: "api/pay.ts", to: "stripe", package: true }] });
    expect(c.edges[1]).toMatchObject({ from: "api", to: "redis", origin: "inferred" });
    expect(c.adjustments).toContain("REDIS: no file imports ioredis, so nothing in the code confirms it.");
    expect(c.adjustments).toContain("STRIPE: no file imports stripe-js, so it was removed.");
  });

  it("turns an arrow around when the code shows it pointing the other way", () => {
    const c = checkProposal(proposal({ nodes: [node("api", "api"), node("store", "store")], edges: [{ from: "store", to: "api", label: "serves" }] }), facts());
    expect(c.edges).toMatchObject([{ from: "api", to: "store", label: "serves", origin: "detected" }]);
    expect(c.adjustments).toContain("The arrow between STORE and API was turned around: the code shows API importing STORE.");
  });

  it("adds the dependencies the code shows and the model left out, most imports first", () => {
    const c = checkProposal(proposal({ nodes: [node("api", "api"), node("store", "store"), node("log", "lib"), node("sqlite", null, { kind: "external", packages: ["better-sqlite3"] })] }), facts());
    expect(c.edges.map((e) => [e.from, e.to, e.imports, e.addedByBuddy, e.origin])).toEqual([
      ["api", "store", 2, true, "detected"],
      ["api", "log", 1, true, "detected"],
      ["store", "log", 1, true, "detected"],
      ["store", "sqlite", 1, true, "detected"],
    ]);
    expect(c.adjustments).toContain("Buddy added 4 arrows the code shows and the model left out.");
  });

  it("drops arrows to components that don't exist, arrows to themselves, and repeats", () => {
    const c = checkProposal(
      proposal({
        nodes: [node("api", "api"), node("store", "store")],
        edges: [
          { from: "api", to: "nowhere" },
          { from: "api", to: "api" },
          { from: "api", to: "store", label: "first" },
          { from: "api", to: "store", label: "again" },
        ],
      }),
      facts(),
    );
    expect(c.edges).toMatchObject([{ from: "api", to: "store", label: "first" }]);
    expect(c.adjustments).toContain('An arrow to "nowhere", which isn\'t a component, was left out.');
  });

  it("gives files to the most specific component, and counts how much of the code the components cover", () => {
    const c = checkProposal(proposal({ nodes: [node("api", "api"), node("pay", "api/pay.ts"), node("store", "store")] }), facts());
    expect(c.nodes.map((n) => [n.id, n.files, n.pathKind])).toEqual([
      ["api", 2, "folder"],
      ["pay", 1, "file"],
      ["store", 2, "folder"],
    ]);
    expect(c.coverage).toEqual({ codeFiles: 7, inComponents: 5 });
  });

  it("keeps to the limits, saying what was cut", () => {
    const many = Array.from({ length: 30 }, (_, i) => node(`n${i}`, null));
    const c = checkProposal(proposal({ nodes: many }), facts());
    expect(c.nodes).toHaveLength(24);
    expect(c.adjustments).toContain("The model proposed 30 components; the first 24 are shown.");
  });
});

describe("whether a diagram still matches the code", () => {
  const made = () => checkProposal(proposal({ nodes: [node("api", "api"), node("store", "store"), node("log", "lib"), node("web", "web")], edges: [{ from: "api", to: "store" }] }), facts());

  it("does while the code still shows what it drew", () => {
    const c = made();
    expect(staleness({ nodes: c.nodes, edges: c.edges, basis: c.basis }, facts())).toBeNull();
  });

  it("doesn't when a component's folder is gone, an arrow's imports are gone, or a new dependency appeared", () => {
    const c = made();
    const d = { nodes: c.nodes, edges: c.edges, basis: c.basis };
    expect(staleness(d, facts({ files: facts().files.filter((f) => !f.startsWith("lib/")), indexed: facts().indexed.filter((f) => !f.startsWith("lib/")) }))).toBe('"lib" is no longer in the project (and 2 more changes).');
    expect(staleness(d, facts({ imports: facts().imports.filter((i) => !i.to.startsWith("store/") || i.from.startsWith("store/")) }))).toBe("API no longer imports STORE.");
    expect(staleness(d, facts({ imports: [...facts().imports, { from: "web/main.ts", to: "api/server.ts" }] }))).toBe("WEB now imports API.");
    // a connection already drawn the other way is the same pair of components: one arrow, not a change
    expect(staleness(d, facts({ imports: [...facts().imports, { from: "lib/log.ts", to: "api/server.ts" }] }))).toBeNull();
  });
});
