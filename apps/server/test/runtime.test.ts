import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeIntegration } from "../src/modules/integrations/claude/service";
import { CodexIntegration } from "../src/modules/integrations/codex/service";
import { installRuntime, repoRuntimeSources } from "../src/runtime";
import { FakeClaudeCli } from "./fake-claude";
import { FakeCodexCli } from "./fake-codex";
import { createGitRepo } from "./helpers";

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), `buddy-${name}-`)));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("installRuntime", () => {
  let src: string;
  let data: string;
  const sources = () => ({ hookScript: join(src, "hook.mjs"), mcpBundle: join(src, "mcp.mjs") });
  beforeEach(() => {
    src = temp("src");
    data = join(temp("data"), "buddy");
    writeFileSync(join(src, "hook.mjs"), "// hook v1\n");
    writeFileSync(join(src, "mcp.mjs"), "// mcp v1\n");
  });

  it("copies the hook and the MCP bundle into <data>/bin under the names the wizard recognises", () => {
    const r = installRuntime(data, sources())!;
    expect(r).toEqual({ hookScript: join(data, "bin", "buddy-hook.mjs"), mcpBundle: join(data, "bin", "buddy-mcp.mjs") });
    expect(readFileSync(r.hookScript, "utf8")).toBe("// hook v1\n");
    expect(readFileSync(r.mcpBundle!, "utf8")).toBe("// mcp v1\n");
  });

  it("updates a changed file and leaves an unchanged one alone", () => {
    const r = installRuntime(data, sources())!;
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(r.hookScript, old, old);
    installRuntime(data, sources());
    expect(statSync(r.hookScript).mtime.getFullYear()).toBe(2020); // identical content: not rewritten

    writeFileSync(join(src, "hook.mjs"), "// hook v2\n");
    installRuntime(data, sources());
    expect(readFileSync(r.hookScript, "utf8")).toBe("// hook v2\n");
  });

  it("installs the hook even when the MCP bundle has not been built", () => {
    rmSync(join(src, "mcp.mjs"));
    expect(installRuntime(data, sources())).toEqual({ hookScript: join(data, "bin", "buddy-hook.mjs"), mcpBundle: null });
  });

  it("never throws: an unwritable data folder just means no runtime", () => {
    const blocker = join(temp("block"), "file");
    writeFileSync(blocker, "x"); // a file where the folder should be
    expect(installRuntime(join(blocker, "inside"), sources())).toBeNull();
    expect(installRuntime(data, { hookScript: join(src, "missing.mjs"), mcpBundle: join(src, "mcp.mjs") })).toBeNull();
  });

  it("finds the real sources in this repository", () => {
    expect(existsSync(repoRuntimeSources().hookScript)).toBe(true);
  });
});

describe("the connect wizards use the data-folder copies when they exist", () => {
  let project: string;
  let data: string;
  let runtime: { hookScript: string; mcpBundle: string | null };

  beforeEach(() => {
    project = createGitRepo(temp("project"), "app", 1);
    data = join(temp("data"), "buddy");
    runtime = { hookScript: join(data, "bin", "buddy-hook.mjs"), mcpBundle: join(data, "bin", "buddy-mcp.mjs") };
    mkdirSync(join(data, "bin"), { recursive: true });
    writeFileSync(runtime.mcpBundle!, "//");
  });

  const claude = (over: { runtime?: typeof runtime | null; repoRoot?: string } = {}) =>
    new ClaudeIntegration({ projects: { getRootPath: () => project }, sessions: { list: () => [] }, cli: new FakeClaudeCli(), dataDir: data, port: 47321, homeDir: temp("home"), claudeConfigDir: join(temp("cc"), ".claude"), ...over });
  const codex = (over: { runtime?: typeof runtime | null; repoRoot?: string } = {}) =>
    new CodexIntegration({ projects: { getRootPath: () => project }, sessions: { list: () => [] }, cli: new FakeCodexCli(), dataDir: data, port: 47321, codexHome: join(temp("cx"), ".codex"), homeDir: temp("home"), ...over });

  it("Claude Code: hooks and the MCP server point into the data folder, and the MCP server needs only node", async () => {
    const plan = await claude({ runtime }).plan("p", "project");
    const hooks = JSON.parse(plan.steps[0]!.after!).hooks;
    expect(hooks.Stop[0].hooks[0].command).toContain(`${data.replaceAll("\\", "/")}/bin/buddy-hook.mjs`);
    const mcp = plan.steps[1]!.after!;
    expect(mcp).toContain("/bin/buddy-mcp.mjs");
    expect(mcp).not.toMatch(/tsx|main\.ts|packages\/mcp/);
    expect(plan.warnings.join(" ")).not.toMatch(/launcher was not found/);
  });

  it("Codex: the same", async () => {
    const plan = await codex({ runtime }).plan("p", "project");
    expect(JSON.parse(plan.steps[0]!.after!).hooks.PostToolUse[0].hooks[0].command).toContain("/bin/buddy-hook.mjs");
    expect(plan.steps[1]!.after!).toContain("/bin/buddy-mcp.mjs");
    expect(plan.steps[1]!.after!).not.toMatch(/tsx|main\.ts/);
  });

  it("without runtime files they fall back to the checkout, as before", async () => {
    const plan = await claude({ runtime: null }).plan("p", "project");
    expect(plan.steps[1]!.after!).toMatch(/tsx.*main\.ts/);
    expect(JSON.parse(plan.steps[0]!.after!).hooks.Stop[0].hooks[0].command).toMatch(/packages\/hook\/buddy-hook\.mjs/);
  });

  it("without the MCP bundle only the hook moves", async () => {
    const plan = await claude({ runtime: { ...runtime, mcpBundle: null } }).plan("p", "project");
    expect(JSON.parse(plan.steps[0]!.after!).hooks.Stop[0].hooks[0].command).toContain("/bin/buddy-hook.mjs");
    expect(plan.steps[1]!.after!).toMatch(/tsx.*main\.ts/);
  });

  it("moving the checkout no longer changes what agents are told to run", async () => {
    const a = claude({ runtime, repoRoot: join(temp("repoA"), "buddy") });
    const b = claude({ runtime, repoRoot: join(temp("repoB"), "elsewhere") });
    await a.connect("p", "project");
    expect((await b.status("p")).hooks.project.state).toBe("installed"); // not "outdated"
  });

  it("connected installs made from the checkout show as outdated until reconnected, then use the data folder", async () => {
    const before = claude({ runtime: null });
    await before.connect("p", "project");
    const after = claude({ runtime });
    expect((await after.status("p")).hooks.project.state).toBe("outdated");
    await after.connect("p", "project");
    expect((await after.status("p")).hooks.project.state).toBe("installed");
    expect(readFileSync(join(project, ".claude", "settings.local.json"), "utf8")).toContain("/bin/buddy-hook.mjs");
  });
});
