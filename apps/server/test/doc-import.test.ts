import { describe, expect, it } from "vitest";
import { adrStatus, extractCandidates, guessCategory, splitSections } from "../src/modules/memory/doc-import";

describe("splitting markdown into sections", () => {
  it("splits at headings, ignoring '#' lines inside fenced code and HTML comments", () => {
    const md = ["# Title", "intro", "## Rules", "Never push.", "```sh", "# not a heading", "```", "<!-- ## hidden -->", "### Sub", "deeper text"].join("\n");
    expect(splitSections(md)).toEqual([
      { level: 1, heading: "Title", body: "intro" },
      { level: 2, heading: "Rules", body: "Never push.\n```sh\n# not a heading\n```" },
      { level: 3, heading: "Sub", body: "deeper text" },
    ]);
  });

  it("strips markdown from headings", () => {
    expect(splitSections("## **Safety** rules (`non-negotiable`) [link](x)\nbody")[0]!.heading).toBe("Safety rules (non-negotiable) link");
  });
});

describe("guessing a category from a heading", () => {
  it.each([
    ["Safety rules (non-negotiable)", "restriction"],
    ["Things you must never do", "restriction"],
    ["Code conventions", "convention"],
    ["Naming and style", "convention"],
    ["Architecture rules", "restriction"],
    ["Architecture", "architecture"],
    ["Project structure", "architecture"],
    ["Known issues", "known_issue"],
    ["Gotchas", "known_issue"],
    ["Debugging lessons", "debugging_lesson"],
    ["Why we chose SQLite", "decision"],
    ["Workflow", "convention"],
  ])("%s → %s", (heading, category) => {
    expect(guessCategory(heading)).toBe(category);
  });
});

describe("candidates from instruction files", () => {
  const claude = [
    "# CLAUDE.md — how to work on Shop",
    "Short intro that is not a section of its own.",
    "## Safety rules",
    "* Never log card numbers.",
    "* Payments go through the PaymentService only.",
    "## Code conventions",
    "Use named exports everywhere; no default exports in src/.",
    "## Commands",
    "```",
    "pnpm install",
    "pnpm test",
    "```",
    "## License",
    "MIT, see LICENSE file for the full text of it.",
    "## Tiny",
    "ok",
  ].join("\n");

  it("makes one candidate per substantial section, with a category, the source in the reason, and a stable key", () => {
    const c = extractCandidates([{ path: "CLAUDE.md", text: claude }]);
    expect(c.map((x) => [x.title, x.category])).toEqual([
      ["Safety rules", "restriction"],
      ["Code conventions", "convention"],
      ["Commands", "convention"],
    ]);
    expect(c[0]).toMatchObject({ source: "CLAUDE.md", content: "* Never log card numbers.\n* Payments go through the PaymentService only.", reason: "Suggested from CLAUDE.md, section “Safety rules”." });
    expect(extractCandidates([{ path: "CLAUDE.md", text: claude }])[0]!.key).toBe(c[0]!.key);
    expect(new Set(c.map((x) => x.key)).size).toBe(3);
  });

  it("takes only design-type sections from a README", () => {
    const readme = ["# Shop", "An online shop.", "## Installation", "Run npm install and then start the server with npm start.", "## Architecture", "A React app talks to an Express API that owns the Postgres database.", "## Usage", "Open the browser at localhost and log in with your account."].join("\n");
    expect(extractCandidates([{ path: "README.md", text: readme }]).map((x) => x.title)).toEqual(["Architecture"]);
  });

  it("clips content and titles to what a note can hold", () => {
    const long = `## ${"T".repeat(300)}\n${"word ".repeat(3000)}`;
    const [c] = extractCandidates([{ path: "AGENTS.md", text: long }]);
    expect(c!.title.length).toBeLessThanOrEqual(200);
    expect(c!.content.length).toBeLessThanOrEqual(10_000);
  });
});

describe("candidates from decision records (ADRs)", () => {
  const adr = (status: string) =>
    ["# 3. Use PostgreSQL for orders", "", "## Status", status, "", "## Context", "We need transactions across order lines.", "", "## Decision", "Orders live in PostgreSQL; no document store.", "", "## Consequences", "Migrations are required."].join("\n");

  it("makes one decision per record: the Decision section as content, the Context as reason", () => {
    const [c] = extractCandidates([{ path: "docs/adr/0003-postgres.md", text: adr("Accepted") }]);
    expect(c).toMatchObject({
      source: "docs/adr/0003-postgres.md",
      category: "decision",
      title: "3. Use PostgreSQL for orders",
      content: "Orders live in PostgreSQL; no document store.",
      reason: "We need transactions across order lines. (Suggested from docs/adr/0003-postgres.md.)",
    });
  });

  it("skips superseded, deprecated and rejected records", () => {
    for (const status of ["Superseded by ADR-7", "Deprecated", "Rejected"]) expect(extractCandidates([{ path: "docs/adr/x.md", text: adr(status) }])).toEqual([]);
  });

  it("uses the whole text when a record has no Decision section, and reads 'Status: x' lines too", () => {
    const [c] = extractCandidates([{ path: "doc/adr/1.md", text: "# Record decisions\nStatus: accepted\n\nWe will keep lightweight ADRs in doc/adr." }]);
    expect(c).toMatchObject({ category: "decision", title: "Record decisions", content: "We will keep lightweight ADRs in doc/adr." });
    expect(extractCandidates([{ path: "doc/adr/2.md", text: "# Old\nStatus: Superseded\n\nText of the old decision here." }])).toEqual([]);
  });
});

describe("a decision record's status", () => {
  it("reads a Status section or a Status: line, and gives null when there is none", () => {
    expect(adrStatus("# Use SQLite\n\n## Status\n\nAccepted\n\n## Context\nWe need storage.")).toBe("Accepted");
    expect(adrStatus("# Old\nStatus: Superseded by ADR-0012\n\nText.")).toBe("Superseded by ADR-0012");
    expect(adrStatus("# Plain\n\nNo status here.")).toBeNull();
    expect(adrStatus(`# Long\nStatus: ${"x".repeat(200)}`)).toHaveLength(80);
  });
});
