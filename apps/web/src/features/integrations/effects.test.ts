import { describe, expect, it } from "vitest";
import type { ConnectPlan } from "@buddy/shared";
import { connectedCodexStatus, connectedStatus, makeClaudeStatus, makeCodexPlan, makeCodexStatus, makePlan } from "@/test/fakeApi";
import { AGENTS } from "./agents";
import { connectEffects, disconnectEffects, fileInProject } from "./effects";

const shop = { name: "my-app", rootPath: "C:\\work\\my-app" };
const { claude, codex } = AGENTS;
const existing = (plan: ConnectPlan, changes?: string[]): ConnectPlan => ({ ...plan, steps: plan.steps.map((s) => (s.id === "hooks" ? { ...s, fileExists: true, changes: changes ?? s.changes } : s)) });
const at = (plan: ConnectPlan, file: string): ConnectPlan => ({ ...plan, scope: "user", steps: plan.steps.map((s) => (s.id === "hooks" ? { ...s, file } : s)) });

describe("a file's place in the project", () => {
  it("is its path from the root, whichever way the slashes lean", () => {
    expect(fileInProject("C:/work/my-app/.claude/settings.local.json", shop.rootPath)).toBe(".claude/settings.local.json");
    expect(fileInProject("/home/me/app/.codex/hooks.json", "/home/me/app")).toBe(".codex/hooks.json");
    expect(fileInProject("c:/Work/my-app/.codex/hooks.json", shop.rootPath)).toBe(".codex/hooks.json");
    expect(fileInProject("C:/work/my-app-2/.codex/hooks.json", shop.rootPath)).toBeNull();
  });
});

describe("what connecting changes", () => {
  it("names the file in the repository, and whether it is created or updated", () => {
    const [created] = connectEffects(makePlan(), claude, shop);
    expect(created).toMatchObject({ where: "In your repository", file: ".claude/settings.local.json" });
    expect(created!.text).toMatch(/^Buddy creates this file and adds its hooks to it\. Claude Code then runs them as it works in this project\. Your application code isn't changed\.$/);
    expect(connectEffects(existing(makePlan()), claude, shop)[0]!.text).toMatch(/^Buddy updates this file: it adds or updates its own hooks and keeps everything else\./);
    expect(connectEffects(existing(makePlan(), []), claude, shop)[0]!.text).toMatch(/^Buddy's hooks are already in this file, so its settings stay as they are\./);
  });

  it("says Claude Code's registration is for this project only", () => {
    const [, mcp] = connectEffects(makePlan(), claude, shop);
    expect(mcp).toMatchObject({ where: "Outside it, for this project only" });
    expect(mcp!.wide).toBeFalsy();
  });

  it("marks that Codex's registration covers every project", () => {
    const [hooks, mcp] = connectEffects(makeCodexPlan(), codex, shop);
    expect(hooks!.file).toBe(".codex/hooks.json");
    expect(mcp).toMatchObject({ where: "Outside it, for all your projects", wide: true });
    expect(mcp!.text).toMatch(/every project, not only my-app/);
  });

  it("claims no registration when the agent's command is missing", () => {
    const plan = makeCodexPlan();
    const without = { ...plan, steps: plan.steps.map((s) => (s.id === "mcp" ? { ...s, available: false, changes: [] } : s)) };
    const mcp = connectEffects(without, codex, shop)[1]!;
    expect(mcp.text).toBe("Nothing changes: the codex command wasn't found, so Buddy's MCP server can't be registered.");
    expect(mcp.wide).toBeFalsy();
  });

  it("says the repository isn't changed when connecting for every project", () => {
    const rows = connectEffects(at(makePlan(), "C:/Users/dev/.claude/settings.json"), claude, shop);
    expect(rows[0]).toEqual({ where: "In your repository", text: "Nothing changes." });
    expect(rows[1]).toMatchObject({ where: "For all your projects", file: "C:/Users/dev/.claude/settings.json" });
  });
});

describe("what disconnecting changes", () => {
  it("names the same file, and what is removed and kept", () => {
    const [hooks, mcp] = disconnectEffects(connectedStatus(), "project", claude, shop);
    expect(hooks).toMatchObject({ where: "In your repository", file: ".claude/settings.local.json" });
    expect(hooks!.text).toBe("Buddy removes its own hooks and keeps everything else. The file itself stays. Buddy no longer sees what Claude Code does in this project.");
    expect(mcp).toMatchObject({ where: "Outside it, for this project only", text: "Buddy unregisters its MCP server from Claude Code." });
  });

  it("doesn't say Buddy stops seeing the agent while the hooks for all projects remain", () => {
    const s = connectedStatus();
    const both = { ...s, hooks: { ...s.hooks, user: { ...s.hooks.user, state: "installed" as const } } };
    expect(disconnectEffects(both, "project", claude, shop)[0]!.text).toMatch(/Claude Code still runs Buddy's hooks for all your projects, this one included\.$/);
  });

  it("claims no change where there is nothing of Buddy's, or a file it can't read", () => {
    const s = connectedStatus();
    expect(disconnectEffects(makeClaudeStatus(), "project", claude, shop).map((e) => e.text)).toEqual([
      "Nothing changes: Buddy has no hooks in this file.",
      "Nothing changes: Buddy's MCP server isn't registered for this project.",
    ]);
    const unreadable = { ...s, hooks: { ...s.hooks, project: { ...s.hooks.project, state: "unreadable" as const } } };
    expect(disconnectEffects(unreadable, "project", claude, shop)[0]!.text).toBe("Nothing changes: Buddy can't read this file, so it leaves it alone.");
    const unknown = { ...s, mcp: { state: "unknown" as const, scope: null, detail: null } };
    expect(disconnectEffects(unknown, "project", claude, shop)[1]!.text).toBe("Buddy couldn't check its MCP server. It is unregistered if Claude Code has it for this project.");
  });

  it("keeps Codex's shared registration on a project disconnect, and removes it for every project otherwise", () => {
    const one = disconnectEffects(connectedCodexStatus(), "project", codex, shop);
    expect(one[0]!.file).toBe(".codex/hooks.json");
    expect(one[1]).toMatchObject({ where: "Outside it, for all your projects", wide: true });
    expect(one[1]!.text).toMatch(/the MCP server stays registered/);
    const all = disconnectEffects(connectedCodexStatus(), "user", codex, shop);
    expect(all[0]).toMatchObject({ where: "In your repository", text: "Nothing changes: Buddy's hooks in .codex/hooks.json stay." });
    expect(all.at(-1)).toMatchObject({ where: "For all your projects", text: "Buddy unregisters its MCP server from Codex, for every project.", wide: true });
    expect(disconnectEffects(makeCodexStatus(), "user", codex, shop)[0]!.text).toBe("Nothing changes.");
  });
});
