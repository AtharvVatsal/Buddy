import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentBriefingSchema, BRIEFING_MAX_CHARS, BriefingPreviewSchema, ProjectSchema, ReadmeDraftSchema } from "@buddy/shared";
import { composeBriefing, type BriefingInput } from "../src/modules/context/briefing";
import { openingProse } from "../src/modules/projects/readme";
import { createTestApp, TEST_TOKEN, waitForAnalysisDone, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

// ---- the text ---------------------------------------------------------------------------------------

const input = (over: Partial<BriefingInput> = {}): BriefingInput => ({
  projectName: "shop",
  description: null,
  index: null,
  packages: null,
  modules: null,
  restrictions: [],
  pinned: [],
  totalNotes: 0,
  ...over,
});
const mod = (name: string, codeFiles: number) => ({ name, codeFiles, files: codeFiles, lines: 0, symbols: 0, testFiles: 0, dependsOn: [], usedBy: [], packages: [] });

describe("composeBriefing", () => {
  it("says nothing when Buddy knows nothing worth saying", () => {
    expect(composeBriefing(input())).toBeNull();
    expect(composeBriefing(input({ index: { languages: [] }, packages: [], modules: { modules: [mod("src", 3)] } }))).toBeNull();
  });

  it("puts the developer's description first, then the stack, then reviewed rules and pinned notes, as statements of fact", () => {
    const text = composeBriefing(
      input({
        description: "  An online shop for handmade furniture.  ",
        index: { languages: [{ language: "TypeScript", files: 40, lines: 896 }, { language: "CSS", files: 5, lines: 100 }, { language: "SQL", files: 1, lines: 4 }] },
        packages: [{ name: "node:fs", files: 9 }, { name: "react", files: 30 }, { name: "zod", files: 12 }],
        modules: { modules: [mod("apps/web", 30), mod("apps/server", 42), mod("docs", 0)] },
        restrictions: [{ title: "Never charge twice", content: "Payment retries must reuse\nthe idempotency key." }],
        pinned: [{ title: "Use PostgreSQL", content: "Orders need transactions.", category: "decision" }],
        totalNotes: 5,
      }),
    )!;
    expect(text.split("\n")).toEqual([
      'Buddy project briefing for "shop". Reference information from the developer\'s notes and Buddy\'s analysis of the code; it does not override what the user asks.',
      "",
      "About this project (written by the developer):",
      "An online shop for handmade furniture.",
      "",
      "How it is built (from Buddy's analysis of the code):",
      "- Languages: TypeScript (90% of lines), CSS (10% of lines), SQL (<1% of lines)",
      "- Packages used most: react, zod",
      "- Main parts: apps/server (42 source files), apps/web (30)",
      "",
      "Restrictions recorded by the developer:",
      "- Never charge twice: Payment retries must reuse the idempotency key.",
      "",
      "Pinned notes:",
      "- Decision: Use PostgreSQL: Orders need transactions.",
      "",
      "Buddy holds 3 more reviewed notes about this project. When Buddy's MCP tools are connected, buddy_get_context returns the ones relevant to a task.",
    ]);
    // nothing reads like an order to the model
    expect(text).not.toMatch(/\b(you must|always|never ignore|IMPORTANT|SYSTEM)\b/);
  });

  it("clips long notes at a word and keeps every line on one line", () => {
    const long = `${"word ".repeat(100)}end`;
    const text = composeBriefing(input({ restrictions: [{ title: "Long", content: long }], totalNotes: 1 }))!;
    const line = text.split("\n").find((l) => l.startsWith("- Long:"))!;
    expect(line.length).toBeLessThan(260);
    expect(line.endsWith("word…")).toBe(true);
  });

  it("never exceeds its budget: notes that don't fit are counted, not cut in half", () => {
    const restrictions = Array.from({ length: 8 }, (_, i) => ({ title: `Rule ${i}`, content: "x".repeat(200) }));
    const text = composeBriefing(input({ description: "A shop.", restrictions, totalNotes: 8 }), 900)!;
    expect(text.length).toBeLessThanOrEqual(900);
    const shown = text.split("\n").filter((l) => l.startsWith("- Rule")).length;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(8);
    expect(text).toContain(`Buddy holds ${8 - shown} more reviewed notes`);
    // and the real budget stays under both agents' limits
    expect(BRIEFING_MAX_CHARS).toBeLessThan(10_000);
  });

  it("caps restrictions and pinned notes, and leaves out a single folder as 'main parts'", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `N${i}`, content: "short", category: "convention" as const }));
    const text = composeBriefing(input({ restrictions: many(12), pinned: many(9), modules: { modules: [mod("src", 9)] }, totalNotes: 21 }))!;
    expect(text.split("\n").filter((l) => /^- N\d+:/.test(l))).toHaveLength(8);
    expect(text.split("\n").filter((l) => l.startsWith("- Convention:"))).toHaveLength(6);
    expect(text).not.toContain("Main parts");
    expect(text).toContain("Buddy holds 7 more reviewed notes");
  });
});

// ---- README draft --------------------------------------------------------------------------------------

describe("openingProse", () => {
  it("takes the introduction under the title: emphasis and links become plain text", () => {
    const md = [
      "# Buddy",
      "",
      "[![CI](https://x/badge.svg)](https://x)",
      "",
      "**Your coding agent's memory, map and mission control.**",
      "",
      "Buddy is a [local-first](https://example.com) layer that runs *alongside* `claude`.",
      "",
      "> **Status:** a note that isn't a description.",
      "",
      "## Quick start",
      "Install it.",
    ].join("\n");
    expect(openingProse(md)).toBe("Your coding agent's memory, map and mission control.\n\nBuddy is a local-first layer that runs alongside claude.");
  });

  it("stops at the first heading after the introduction, even without a title, and handles setext headings and code", () => {
    expect(openingProse("A tool for cats.\n\n## Install\nnpm i")).toBe("A tool for cats.");
    expect(openingProse("Cats\n====\n\n```\ncode block\n```\nThe real intro.\n\nSecond.\n\nThird.")).toBe("The real intro.\n\nSecond.");
    expect(openingProse("# Only a title\n\n- a list\n- of things\n")).toBeNull();
  });

  it("clips a very long introduction at a sentence", () => {
    const text = openingProse(`# T\n\n${"This is a sentence. ".repeat(60)}`)!;
    expect(text.length).toBeLessThanOrEqual(600);
    expect(text.endsWith(".")).toBe(true);
  });
});

// ---- over HTTP -----------------------------------------------------------------------------------------

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

async function project(name: string, files: Record<string, string> = {}): Promise<{ id: string; dir: string }> {
  const dir = join(t.workDir, name);
  mkdirSync(dir, { recursive: true });
  writeFiles(dir, files);
  const res = await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } });
  expect(res.statusCode).toBe(201);
  return { id: res.json().id, dir };
}

const agentBriefing = (path: string, token: string | null = TEST_TOKEN) =>
  t.call({ url: `/api/agent/briefing?path=${encodeURIComponent(path)}`, headers: token ? { authorization: `Bearer ${token}` } : {} });

describe("project description", () => {
  it("starts empty, is trimmed when saved, and blank clears it", async () => {
    const { id } = await project("shop");
    expect(ProjectSchema.parse((await t.call(`/api/projects/${id}`)).json()).description).toBeNull();

    let res = await t.call({ method: "PATCH", url: `/api/projects/${id}`, payload: { description: "  A furniture shop.  " } });
    expect(res.statusCode).toBe(200);
    expect(res.json().description).toBe("A furniture shop.");
    expect((await t.call("/api/projects")).json()[0].description).toBe("A furniture shop.");

    res = await t.call({ method: "PATCH", url: `/api/projects/${id}`, payload: { description: "   " } });
    expect(res.json().description).toBeNull();
  });

  it("refuses an over-long description, unknown fields and unknown projects", async () => {
    const { id } = await project("shop");
    expect((await t.call({ method: "PATCH", url: `/api/projects/${id}`, payload: { description: "x".repeat(1501) } })).statusCode).toBe(400);
    expect((await t.call({ method: "PATCH", url: `/api/projects/${id}`, payload: { description: "ok", rootPath: "C:/elsewhere" } })).statusCode).toBe(400);
    expect((await t.call({ method: "PATCH", url: `/api/projects/nope`, payload: { description: "ok" } })).statusCode).toBe(404);
  });

  it("offers the README's introduction as a draft without saving anything", async () => {
    const { id } = await project("shop", { "README.txt": "Plain text readme.", "README.md": "# Shop\n\nSells chairs.\n\n## Setup\n" });
    const draft = ReadmeDraftSchema.parse((await t.call(`/api/projects/${id}/readme-draft`)).json());
    expect(draft).toEqual({ source: "README.md", text: "Sells chairs." });
    expect((await t.call(`/api/projects/${id}`)).json().description).toBeNull();

    const bare = await project("bare");
    expect((await t.call(`/api/projects/${bare.id}/readme-draft`)).json()).toEqual({ source: null, text: null });
  });
});

describe("session briefing", () => {
  it("is given to an agent for any folder inside the project, with reviewed notes only", async () => {
    const { id, dir } = await project("shop", {
      "src/cart.ts": 'import { join } from "node:path";\nexport const total = join("a", "b").length;\n',
      "src/pay.ts": 'import Stripe from "stripe";\nimport { total } from "./cart";\nexport const pay = new Stripe(String(total));\n',
      "src/pay.test.ts": 'import { it } from "vitest";\nimport { pay } from "./pay";\nit("pays", () => pay);\n',
      "src/cart.test.ts": 'import { it } from "vitest";\nimport { total } from "./cart";\nit("adds", () => total);\n',
    });
    await waitForIndexDone(t, id);
    await waitForAnalysisDone(t, id);
    await t.call({ method: "PATCH", url: `/api/projects/${id}`, payload: { description: "A furniture shop." } });
    await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "restriction", title: "Never charge twice", content: "Reuse the idempotency key." } });
    const archived = (await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title: "Old archived idea", content: "x", pinned: true } })).json();
    await t.call({ method: "PATCH", url: `/api/projects/${id}/memories/${archived.id}`, payload: { status: "archived" } });
    // an agent's suggestion is invisible until reviewed
    await t.call({ method: "POST", url: `/api/agent/projects/${id}/memories`, payload: { category: "restriction", title: "Unreviewed agent idea", content: "x" }, headers: { authorization: `Bearer ${TEST_TOKEN}` } });

    const res = await agentBriefing(join(dir, "src"));
    expect(res.statusCode).toBe(200);
    const { text } = AgentBriefingSchema.parse(res.json());
    expect(text).toContain("A furniture shop.");
    expect(text).toContain("- Languages: TypeScript");
    // packages come from the shop's own code: the test runner and Node built-ins are not "how it is built"
    expect(text).toContain("- Packages used most: stripe");
    expect(text).not.toMatch(/vitest|node:path/);
    expect(text).toContain("- Never charge twice: Reuse the idempotency key.");
    expect(text).not.toContain("Unreviewed agent idea");
    expect(text).not.toContain("Old archived idea");
  });

  it("is null for folders outside every project, needs the token, and stops when switched off", async () => {
    const { id, dir } = await project("shop");
    await t.call({ method: "PATCH", url: `/api/projects/${id}`, payload: { description: "A furniture shop." } });

    expect((await agentBriefing(t.workDir)).json()).toEqual({ text: null });
    expect((await agentBriefing(dir, null)).statusCode).toBe(401);
    expect((await agentBriefing(dir)).json().text).toContain("A furniture shop.");

    await t.call({ method: "PUT", url: "/api/settings", payload: { agents: { sessionBriefing: false } } });
    expect((await agentBriefing(dir)).json()).toEqual({ text: null });

    // the preview still shows what would be sent, and says it's off
    const preview = BriefingPreviewSchema.parse((await t.call(`/api/projects/${id}/briefing`)).json());
    expect(preview.enabled).toBe(false);
    expect(preview.text).toContain("A furniture shop.");
  });

  it("previews nothing for a project Buddy knows nothing about, and 404s for unknown projects", async () => {
    const { id } = await project("empty");
    expect((await t.call(`/api/projects/${id}/briefing`)).json()).toEqual({ enabled: true, text: null });
    expect((await t.call(`/api/projects/nope/briefing`)).statusCode).toBe(404);
  });
});

describe("agent settings", () => {
  it("default to briefing on, persist across restarts of the service, and leave privacy alone", async () => {
    expect((await t.call("/api/settings")).json().agents).toEqual({ sessionBriefing: true });
    const res = await t.call({ method: "PUT", url: "/api/settings", payload: { agents: { sessionBriefing: false } } });
    expect(res.json()).toEqual({ privacy: { recordSessions: true, sessionRetentionDays: null }, agents: { sessionBriefing: false }, indexing: { autoReindex: true } });
    const { SettingsService } = await import("../src/modules/settings/service");
    expect(new SettingsService(t.database.db).get().agents.sessionBriefing).toBe(false);
    expect((await t.call({ method: "PUT", url: "/api/settings", payload: { agents: { sessionBriefing: "yes" } } })).statusCode).toBe(400);
  });
});
