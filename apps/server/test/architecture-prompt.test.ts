import { describe, expect, it } from "vitest";
import type { DataCategory } from "@buddy/shared";
import { buildPrompt, fittedPrompt } from "../src/modules/architecture/prompt";
import type { Outline, OutlineInput } from "../src/modules/architecture/outline";

const outline: Outline = {
  units: [
    { path: "apps/api", codeFiles: 40, languages: ["TypeScript"], names: ["createServer", "Router"], importsTo: [{ path: "packages/store", imports: 12 }], packages: [{ name: "fastify", files: 6 }] },
    { path: "packages/store", codeFiles: 12, languages: ["TypeScript"], names: ["openDb"], importsTo: [], packages: [{ name: "better-sqlite3", files: 2 }] },
    { path: "apps/web", codeFiles: 30, languages: ["TypeScript"], names: [], importsTo: [], packages: [{ name: "react", files: 25 }] },
  ],
  rootFiles: ["server.ts"],
  packages: [
    { name: "react", files: 25 },
    { name: "fastify", files: 6 },
  ],
  totalCodeFiles: 83,
};

const allow = (off: DataCategory[] = []) => ({ allows: (c: DataCategory) => !off.includes(c) });
const base = { outline, readme: "Sells rare tea.", instructions: null, policy: allow(), budgetTokens: 2_000, answerTokens: 2_000 };

describe("what the model is told about the code", () => {
  it("lists every folder with its size, names, imports and packages, then the root files, packages and README", () => {
    const p = buildPrompt(base);
    expect(p.user).toContain("Code files: 83.");
    expect(p.user).toContain("- apps/api: 40 code files (TypeScript). Uses packages/store (12 imports). Packages: fastify. Names: createServer, Router.");
    expect(p.user).toContain("- apps/web: 30 code files (TypeScript). Packages: react.");
    expect(p.user).toContain("Files at the project root: server.ts");
    expect(p.user).toContain("Outside packages, most used first: react (25 files), fastify (6 files)");
    expect(p.user).toContain('The README begins: "Sells rare tea."');
    expect(p).toMatchObject({ folders: 3, foldersLeftOut: 0, readme: true, codeNames: true, withheld: [] });
  });

  it("sends no names or packages when code excerpts are switched off, and no README without doc text", () => {
    const p = buildPrompt({ ...base, policy: allow(["codeExcerpts", "docText"]) });
    expect(p.user).not.toMatch(/createServer|fastify|react|Sells rare tea/);
    expect(p).toMatchObject({ readme: false, codeNames: false, withheld: ["docText", "codeExcerpts"] });
  });

  it("says what it was asked, with anything secret-looking blanked", () => {
    const p = buildPrompt({ ...base, instructions: "Focus on the API. token=sk-live-" + "a".repeat(30) });
    expect(p.user).toContain("The developer asks: Focus on the API.");
    expect(p.user).not.toContain("sk-live-");
  });

  it("fits the context window: folders that don't fit are counted, not sent", () => {
    const p = buildPrompt({ ...base, budgetTokens: 120 });
    expect(p.folders).toBeLessThan(3);
    expect(p.foldersLeftOut).toBe(3 - p.folders);
    expect(p.user).toContain(`(${p.foldersLeftOut} smaller`);
    expect(Math.ceil(p.user.length / 3.5)).toBeLessThanOrEqual(120);
  });

  it("drops the README before folders when space is short, and gives up when not one folder fits", () => {
    const tight = buildPrompt({ ...base, readme: "x".repeat(300), budgetTokens: 130 });
    expect(tight.readme).toBe(false);
    expect(tight.folders).toBeGreaterThan(0);
    expect(() => buildPrompt({ ...base, budgetTokens: 10 })).toThrow(/context window is too small/);
  });

  it("asks for the parts of one component, without the README", () => {
    const p = buildPrompt({ ...base, scope: { path: "apps/api", label: "HTTP API" } });
    expect(p.user.split("\n")[0]).toBe('This is the inside of apps/api ("HTTP API" in the overview). Draw its parts; every component\'s path must be apps/api or inside it.');
    expect(p.user).not.toContain("Sells rare tea");
    expect(p).toMatchObject({ readme: false, withheld: [] });
  });

  it("asks for fewer components when the answer has less room", () => {
    expect(buildPrompt(base).system).toContain("at most 20 components");
    expect(buildPrompt({ ...base, answerTokens: 900 }).system).toContain("at most 9 components");
  });
});

describe("choosing how finely to describe the project", () => {
  // a web app with many feature folders, and a server and a database package that are smaller
  const files = [
    ...Array.from({ length: 12 }, (_, f) => Array.from({ length: 6 }, (_, i) => `apps/web/src/features/f${f}/x${i}.ts`)).flat(),
    ...Array.from({ length: 5 }, (_, m) => Array.from({ length: 4 }, (_, i) => `apps/server/src/m${m}/y${i}.ts`)).flat(),
    "packages/db/src/index.ts",
  ];
  const input: OutlineInput = { files: files.map((path) => ({ path, language: "TypeScript", isTest: false })), imports: [], packages: [], exported: [] };
  const opts = { readme: null, instructions: null, policy: allow(), answerTokens: 2_000 };

  it("splits folders finely when there is room for all of them", () => {
    const { prompt } = fittedPrompt(input, { ...opts, budgetTokens: 5_000 });
    expect(prompt.foldersLeftOut).toBe(0);
    expect(prompt.user).toContain("apps/web/src/features/f0");
  });

  it("describes every part of the project coarsely rather than only the biggest part finely", () => {
    const { prompt } = fittedPrompt(input, { ...opts, budgetTokens: 160 });
    expect(prompt.foldersLeftOut).toBe(0);
    for (const part of ["apps/web", "apps/server", "packages/db"]) expect(prompt.user).toContain(`- ${part}`);
  });

  it("shortens each folder's line before describing the project more coarsely", () => {
    const named: OutlineInput = {
      ...input,
      exported: input.files.map((f, i) => ({ path: f.path, name: `exportedName${i}` })),
    };
    // all 18 folders fit with three names each (555 tokens), not with five (687); 14 coarser folders fit with five (552)
    const { prompt } = fittedPrompt(named, { ...opts, budgetTokens: 600 });
    expect(prompt).toMatchObject({ folders: 18, foldersLeftOut: 0 });
    for (const line of prompt.user.split("\n").filter((l) => l.startsWith("- "))) expect((line.match(/exportedName/g) ?? []).length).toBeLessThanOrEqual(3);
  });

  it("lists more folders when nearly all the code is in them, even if a few small ones are left out", () => {
    // like Django: one package with big and small subpackages; only a coarse split fits whole
    const big = Array.from({ length: 10 }, (_, f) => Array.from({ length: 30 }, (_, i) => `pkg/a${f}/x${i}.ts`)).flat();
    const small = Array.from({ length: 10 }, (_, f) => `pkg/b${f}/y.ts`);
    const one: OutlineInput = { files: [...big, ...small, "tools/run.ts"].map((path) => ({ path, language: "TypeScript", isTest: false })), imports: [], packages: [], exported: [] };
    const { prompt, outline } = fittedPrompt(one, { ...opts, budgetTokens: 200 });
    expect(prompt.folders).toBeGreaterThanOrEqual(10);
    const listed = outline.units.slice(0, prompt.folders).reduce((n, u) => n + u.codeFiles, 0);
    expect(listed / outline.totalCodeFiles).toBeGreaterThanOrEqual(0.9);
    expect(prompt.user).toContain("- pkg/a0:");
  });

  it("still says why when not even one folder fits", () => {
    expect(() => fittedPrompt(input, { ...opts, budgetTokens: 10 })).toThrow(/context window is too small/);
  });
});
