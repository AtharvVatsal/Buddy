import { describe, expect, it } from "vitest";
import { makeArchitectureDiagram } from "@/test/fakeArchitecture";
import { makeChanges, makeRisk } from "@/test/fakeApi";
import { analysisState, componentOf, fileFacts, limitsTotal, STATUS_MARK, zoneOf } from "./investigation";

describe("status marks", () => {
  it("gives every Git status a letter and a word, so colour never carries it alone", () => {
    expect(STATUS_MARK.modified).toEqual({ letter: "M", word: "Modified" });
    expect(STATUS_MARK.added).toEqual({ letter: "A", word: "Added" });
    expect(STATUS_MARK.untracked).toEqual({ letter: "U", word: "New, not tracked by Git yet" });
    expect(STATUS_MARK.deleted).toEqual({ letter: "D", word: "Deleted" });
    expect(STATUS_MARK.renamed).toEqual({ letter: "R", word: "Renamed" });
  });
});

describe("the score's zones and limits", () => {
  it("uses the server's zones: low below 25, moderate 25 to 54, high 55 and up", () => {
    expect(zoneOf(0)).toBe("low");
    expect(zoneOf(24)).toBe("low");
    expect(zoneOf(25)).toBe("moderate");
    expect(zoneOf(54)).toBe("moderate");
    expect(zoneOf(55)).toBe("high");
    expect(zoneOf(100)).toBe("high");
  });

  it("adds up the rules' own limits from the factors the server sent, not a hard-coded number", () => {
    expect(limitsTotal(makeRisk())).toBe(75);
  });
});

describe("how current the analysis is", () => {
  it("is missing without a finished analysis", () => {
    expect(analysisState(makeChanges({ analysisCompletedAt: null }))).toBe("missing");
  });

  it("is stale when a changed file was modified after the analysis finished (the server's own rule)", () => {
    const c = makeChanges({ analysisCompletedAt: "2026-10-31T09:00:00.000Z", testEvidence: { changedAt: "2026-10-31T09:10:00.000Z", testRunObserved: false, lastResult: null, lastAt: null } });
    expect(analysisState(c)).toBe("stale");
  });

  it("is current otherwise, including when no change time is known", () => {
    expect(analysisState(makeChanges({ analysisCompletedAt: "2026-10-31T09:20:00.000Z" }))).toBe("current");
    expect(analysisState(makeChanges({ testEvidence: { changedAt: null, testRunObserved: false, lastResult: null, lastAt: null } }))).toBe("current");
  });
});

describe("what the analysis says about one file", () => {
  it("collects what it reaches, its tests, its notes and decisions", () => {
    const c = makeChanges({
      decisionChecks: [
        { id: "d1", title: "Tokens expire", category: "restriction", status: "active", verified: true, excerpt: "x", paths: ["src/auth.ts"], deletedPaths: [] },
        { id: "d2", title: "Elsewhere", category: "decision", status: "active", verified: true, excerpt: "y", paths: ["src/other.ts"], deletedPaths: [] },
      ],
    });
    const f = fileFacts(c, "src/auth.ts");
    expect(f.direct.map((a) => a.path)).toEqual(["src/routes.ts", "src/auth.test.ts"]);
    expect(f.further.map((a) => a.path)).toEqual(["src/server.ts"]);
    expect(f.tests.map((t) => t.path)).toEqual(["src/auth.test.ts"]);
    expect(f.notes.map((m) => m.id)).toEqual(["m1"]);
    expect(f.decisions.map((d) => d.id)).toEqual(["d1"]);
  });

  it("names the rules whose evidence names this file, and only those", () => {
    const f = fileFacts(makeChanges(), "src/auth.ts");
    expect(f.namedBy.map((r) => r.id)).toEqual(["sensitive"]);
    expect(f.namedBy[0]!.evidence).toEqual(["src/auth.ts (authentication)"]);
    // a path that is only a prefix of a named one isn't named
    expect(fileFacts(makeChanges({ risk: makeRisk({ factors: [{ id: "sensitive", label: "S", points: 12, max: 20, evidence: ["src/auth.tsx (authentication)"] }] }) }), "src/auth.ts").namedBy).toEqual([]);
  });

  it("says when a rule's evidence was cut short, so a file it doesn't name may still count", () => {
    const risk = makeRisk({ factors: [{ id: "structural", label: "Changes the database", points: 12, max: 15, evidence: ["database: a.sql, b.sql, c.sql, and 2 more"] }] });
    expect(fileFacts(makeChanges({ risk }), "d.sql").capped.map((r) => r.id)).toEqual(["structural"]);
  });
});

describe("where a file sits on the map", () => {
  const diagram = makeArchitectureDiagram();

  it("finds the component whose path holds the file, with what uses it and how that is known", () => {
    const at = componentOf(diagram, "api/routes.ts")!;
    expect(at.node.label).toBe("HTTP API");
    expect(at.usedBy).toEqual([{ label: "Web page", origin: "inferred" }]);
    expect(componentOf(diagram, "store/orders.ts")!.usedBy).toEqual([{ label: "HTTP API", origin: "detected" }]);
  });

  it("prefers the most specific component, and needs a whole path segment to match", () => {
    const nested = { ...diagram, nodes: [...diagram.nodes, { ...diagram.nodes[3]!, id: "orders", label: "Orders", path: "store/orders.ts", pathKind: "file" as const }] };
    expect(componentOf(nested, "store/orders.ts")!.node.label).toBe("Orders");
    expect(componentOf(diagram, "storefront/x.ts")).toBeNull();
    expect(componentOf(diagram, "src/auth.ts")).toBeNull();
  });
});
