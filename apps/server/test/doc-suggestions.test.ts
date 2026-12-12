import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApplyDocSuggestionsResultSchema, DocSuggestionPreviewSchema, type DocSuggestionPreview, type Memory } from "@buddy/shared";
import { createTestApp, TEST_TOKEN, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let id: string;

const CLAUDE = ["# How to work here", "## Safety rules", "* Never log card numbers or tokens.", "## Code conventions", "Named exports only; no default exports in src/."].join("\n");
const ADR = ["# 1. Use PostgreSQL", "## Status", "Accepted", "## Context", "Orders need transactions.", "## Decision", "Orders live in PostgreSQL."].join("\n");

beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "proj");
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, { "CLAUDE.md": CLAUDE, "docs/adr/0001-postgres.md": ADR, "docs/adr/template.md": "# Title\n## Decision\nWhat we decided goes here in full.", "src/a.ts": "export const a = 1;\n" });
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
  await waitForIndexDone(t, id);
});
afterEach(() => t.close());

const preview = async (): Promise<DocSuggestionPreview> => {
  const res = await t.call(`/api/projects/${id}/doc-suggestions`);
  expect(res.statusCode, res.body).toBe(200);
  return DocSuggestionPreviewSchema.parse(res.json());
};
const apply = (body: unknown) => t.call({ method: "POST", url: `/api/projects/${id}/doc-suggestions`, payload: body as object });

describe("suggesting notes from the project's docs", () => {
  it("lists what it found in each place it looked, and skips templates", async () => {
    const p = await preview();
    expect(p.suggestions.map((s) => [s.source, s.title, s.category])).toEqual([
      ["CLAUDE.md", "Safety rules", "restriction"],
      ["CLAUDE.md", "Code conventions", "convention"],
      ["docs/adr/0001-postgres.md", "1. Use PostgreSQL", "decision"],
    ]);
    expect(p.sources.find((s) => s.path === "CLAUDE.md")).toEqual({ path: "CLAUDE.md", found: true, suggestions: 2, note: null });
    expect(p.sources.find((s) => s.path === "AGENTS.md")).toMatchObject({ found: false, suggestions: 0 });
    expect(p.sources.find((s) => s.path === "docs/adr")).toMatchObject({ found: true, suggestions: 1 });
    expect(p.suggestions.every((s) => s.existing === null)).toBe(true);
  });

  it("adds the chosen ones as suggestions awaiting review, credited to the docs, invisible to agents until verified", async () => {
    const p = await preview();
    const res = await apply({ keys: [p.suggestions[0]!.key, p.suggestions[2]!.key] });
    expect(res.statusCode, res.body).toBe(201);
    expect(ApplyDocSuggestionsResultSchema.parse(res.json())).toEqual({ created: 2, skipped: 0 });
    const pending = (await t.call(`/api/projects/${id}/memories?verified=false`)).json() as Memory[];
    expect(pending.map((m) => [m.title, m.sourceAgent, m.verified])).toEqual(
      expect.arrayContaining([
        ["Safety rules", "buddy-docs", false],
        ["1. Use PostgreSQL", "buddy-docs", false],
      ]),
    );
    expect(pending.find((m) => m.title === "1. Use PostgreSQL")).toMatchObject({ content: "Orders live in PostgreSQL.", reason: "Orders need transactions. (Suggested from docs/adr/0001-postgres.md.)" });
    const agent = await t.call({ url: `/api/agent/projects/${id}/memories/search?q=card`, headers: { authorization: `Bearer ${TEST_TOKEN}` } });
    expect(agent.json().memories).toEqual([]);
  });

  it("marks suggestions whose title already exists, and never adds them twice", async () => {
    await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { title: "safety  RULES", category: "restriction", content: "mine" } });
    const p = await preview();
    const dup = p.suggestions.find((s) => s.title === "Safety rules")!;
    expect(dup.existing).toMatchObject({ title: "safety  RULES" });
    expect((await apply({ keys: [dup.key] })).json()).toEqual({ created: 0, skipped: 1 });
    const again = p.suggestions.find((s) => s.title === "Code conventions")!;
    await apply({ keys: [again.key] });
    expect((await apply({ keys: [again.key] })).json()).toEqual({ created: 0, skipped: 1 });
  });

  it("takes only keys: unknown keys are skipped and text in the request is refused", async () => {
    expect((await apply({ keys: ["0123456789abcdef"] })).json()).toEqual({ created: 0, skipped: 1 });
    expect((await apply({ keys: [(await preview()).suggestions[0]!.key], title: "Injected" })).statusCode).toBe(400);
    expect((await apply({ keys: [] })).statusCode).toBe(400);
    expect((await apply({ keys: ["../../etc"] })).statusCode).toBe(400);
  });

  it("writes nothing into the project folder", async () => {
    const before = readdirSync(dir, { recursive: true }).sort();
    const p = await preview();
    await apply({ keys: p.suggestions.map((s) => s.key) });
    expect(readdirSync(dir, { recursive: true }).sort()).toEqual(before);
  });

  it("skips a file too large to be documentation, and says so", async () => {
    writeFileSync(join(dir, "AGENTS.md"), `## Rules\n${"x".repeat(300 * 1024)}`);
    const p = await preview();
    expect(p.sources.find((s) => s.path === "AGENTS.md")).toMatchObject({ found: true, suggestions: 0, note: expect.stringMatching(/too large/) });
  });

  it.skipIf(process.platform === "win32")("does not follow a symlink out of the project", async () => {
    const outside = join(t.workDir, "outside.md");
    writeFileSync(outside, "## Secret rules\nThis text lives outside the project folder.");
    symlinkSync(outside, join(dir, "AGENTS.md"));
    const p = await preview();
    expect(p.suggestions.some((s) => s.title === "Secret rules")).toBe(false);
  });

  it("404s for an unknown project", async () => {
    expect((await t.call("/api/projects/nope/doc-suggestions")).statusCode).toBe(404);
  });
});
