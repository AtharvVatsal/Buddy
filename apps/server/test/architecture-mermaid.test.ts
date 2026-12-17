import { describe, expect, it } from "vitest";
import { escapeMermaidText, toMermaid, type ArchitectureDiagram } from "@buddy/shared";

const base: Pick<ArchitectureDiagram, "groups" | "nodes" | "edges" | "createdAt" | "model"> = {
  createdAt: "2026-12-17T10:00:00.000Z",
  model: "mistral:latest",
  groups: [
    { id: "core", label: "Core", description: null },
    { id: "empty", label: "Nothing here", description: null },
  ],
  nodes: [
    { id: "api", label: "HTTP API", kind: "interface", description: null, group: "core", path: "apps/server", pathKind: "folder", files: 40, packages: [], role: "part", inside: null },
    { id: "db", label: "Database", kind: "store", description: null, group: "core", path: "packages/database", pathKind: "folder", files: 5, packages: [], role: "part", inside: null },
    { id: "sqlite", label: "SQLite", kind: "external", description: null, group: null, path: null, pathKind: null, files: 0, packages: ["better-sqlite3"], role: "part", inside: null },
    { id: "dev", label: "Developer", kind: "actor", description: null, group: null, path: null, pathKind: null, files: 0, packages: [], role: "part", inside: null },
    { id: "q", label: "Spool", kind: "queue", description: null, group: null, path: null, pathKind: null, files: 0, packages: [], role: "part", inside: null },
    { id: "w", label: "Web app", kind: "component", description: null, group: null, path: null, pathKind: null, files: 0, packages: [], role: "part", inside: null },
  ],
  edges: [
    { from: "api", to: "db", label: "reads and writes", origin: "detected", addedByBuddy: false, imports: 12, evidence: [] },
    { from: "db", to: "sqlite", label: null, origin: "detected", addedByBuddy: true, imports: 1, evidence: [] },
    { from: "dev", to: "api", label: "uses", origin: "inferred", addedByBuddy: false, imports: 0, evidence: [] },
  ],
};

describe("Mermaid text", () => {
  it("turns every character Mermaid gives a meaning to into an entity", () => {
    expect(escapeMermaidText('a "b" [c] {d} (e) <f> | g # h & i ` j \\ k')).toBe(
      "a &#34;b&#34; &#91;c&#93; &#123;d&#125; &#40;e&#41; &#60;f&#62; &#124; g &#35; h &#38; i &#96; j &#92; k",
    );
  });

  it("flattens line breaks and control characters, and never returns an empty label", () => {
    expect(escapeMermaidText("one\ntwo\r\n\tthree\u0007")).toBe("one two three");
    expect(escapeMermaidText("   ")).toBe("Unnamed");
  });

  it("can't be used to close a label and add a link or a directive", () => {
    const hostile = '"]\nclick n_x "https://evil.example"\n%%{init: {}}%%';
    const out = toMermaid({ ...base, nodes: [{ ...base.nodes[0]!, label: hostile }], edges: [] }, "shop");
    expect(out).not.toMatch(/^\s*click/m);
    expect(out).not.toMatch(/^\s*%%\{/m);
    expect(out.split("\n").filter((l) => l.includes("n_api"))).toHaveLength(1);
  });
});

describe("the diagram as Mermaid", () => {
  it("writes groups as subgraphs, each kind as its shape, solid detected and dashed inferred arrows", () => {
    expect(toMermaid(base, "shop")).toBe(
      [
        "%% Architecture of shop, made by Buddy on 2026-12-17 with mistral:latest.",
        "%% Solid arrows are imports found in the code; dashed ones are inferred and not shown in the code.",
        "flowchart TD",
        '  subgraph g_core["Core"]',
        '    n_api(["HTTP API"])',
        '    n_db[("Database")]',
        "  end",
        '  n_sqlite{{"SQLite"}}',
        '  n_dev(("Developer"))',
        '  n_q[["Spool"]]',
        '  n_w["Web app"]',
        '  n_api -->|"reads and writes"| n_db',
        "  n_db --> n_sqlite",
        '  n_dev -.->|"uses"| n_api',
        "  classDef outside stroke-dasharray: 4 3",
        "  class n_sqlite outside",
        "",
      ].join("\n"),
    );
  });

  it("puts a component whose group doesn't exist outside any group, and leaves out empty groups", () => {
    const out = toMermaid({ ...base, nodes: [{ ...base.nodes[0]!, group: "gone" }], edges: [] }, "shop");
    expect(out).toContain('  n_api(["HTTP API"])');
    expect(out).not.toContain("subgraph");
  });

  it("draws neighbour boxes like outside systems", () => {
    const neighbour = { ...base.nodes[0]!, id: "nb_api", label: "HTTP API", group: null, role: "neighbour" as const };
    const out = toMermaid({ ...base, nodes: [...base.nodes, neighbour] }, "shop");
    expect(out).toContain("  class n_sqlite,n_nb_api outside");
  });

  it("says when Buddy drew it from the files, without a model", () => {
    const out = toMermaid({ ...base, model: null }, "shop");
    expect(out.split("\n")[0]).toBe("%% Architecture of shop, made by Buddy on 2026-12-17 from the files and the imports between them.");
  });

  it("keeps a project or model name from breaking out of its comment line", () => {
    const out = toMermaid({ ...base, model: "m\nclick x" }, "a\nflowchart LR");
    expect(out.split("\n")[0]).toBe("%% Architecture of a flowchart LR, made by Buddy on 2026-12-17 with m click x.");
  });
});
