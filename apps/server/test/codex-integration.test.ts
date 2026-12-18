import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConnectPlanSchema, ConnectResultSchema, IntegrationStatusSchema } from "@buddy/shared";
import { codexHome, createCodexCli, findCodex } from "../src/modules/integrations/codex/cli";
import { CodexIntegration } from "../src/modules/integrations/codex/service";
import { CODEX_HOOK_EVENTS, HOOK_MARKER } from "../src/modules/integrations/claude/settings-edit";
import { FakeCodexCli } from "./fake-codex";
import { createGitRepo, createTestApp, TEST_TOKEN } from "./helpers";

const real = (p: string) => realpathSync.native(p);
const dirs: string[] = [];
const temp = (name: string) => {
  const d = real(mkdtempSync(join(tmpdir(), `buddy-${name}-`)));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const handlers = (settings: any) => Object.values(settings.hooks ?? {}).flatMap((groups: any) => groups.flatMap((g: any) => g.hooks as any[]));

describe("CodexIntegration (with a fake codex command)", () => {
  let project: string;
  let dataDir: string;
  let codexDir: string;
  let cli: FakeCodexCli;
  let integration: CodexIntegration;

  const make = (over: Partial<ConstructorParameters<typeof CodexIntegration>[0]> = {}) =>
    new CodexIntegration({ projects: { getRootPath: () => project }, sessions: { list: () => [] }, cli, dataDir, port: 47321, codexHome: codexDir, homeDir: codexDir, ...over });

  beforeEach(() => {
    project = createGitRepo(temp("project"), "app", 1);
    dataDir = join(temp("data"), "buddy");
    codexDir = join(temp("home"), ".codex");
    cli = new FakeCodexCli();
    integration = make();
  });

  const projectFile = () => join(project, ".codex", "hooks.json");
  const userFile = () => join(codexDir, "hooks.json");

  describe("status", () => {
    it("starts out not connected, and points at Codex's real file locations", async () => {
      const s = IntegrationStatusSchema.parse(await integration.status("p"));
      expect(s).toMatchObject({ installed: true, overall: "not_connected", lastSession: null });
      expect(s.hooks.project).toEqual({ file: projectFile(), state: "missing" });
      expect(s.hooks.user).toEqual({ file: userFile(), state: "missing" });
      expect(s.mcp).toEqual({ state: "missing", scope: null, detail: null });
    });

    it("reports events the hook had to drop recently, and only Codex's", async () => {
      mkdirSync(join(dataDir, "spool"), { recursive: true });
      const at = Date.now() - 60_000;
      writeFileSync(join(dataDir, "spool", "dropped.json"), JSON.stringify({ codex: { count: 4, firstAt: at, lastAt: at }, "claude-code": { count: 9, firstAt: at, lastAt: at } }));
      expect(IntegrationStatusSchema.parse(await integration.status("p")).droppedEvents).toEqual({ count: 4, firstAt: new Date(at).toISOString(), lastAt: new Date(at).toISOString() });
    });

    it("reports a missing codex command", async () => {
      cli.installed = false;
      expect(await integration.status("p")).toMatchObject({ installed: false, version: null, mcp: { state: "unknown" } });
    });

    it("leaves a hooks file it cannot read untouched", async () => {
      mkdirSync(join(project, ".codex"));
      writeFileSync(projectFile(), '{ // notes\n "hooks": {} }');
      expect((await integration.status("p")).hooks.project.state).toBe("unreadable");
      expect(readFileSync(projectFile(), "utf8")).toBe('{ // notes\n "hooks": {} }');
    });

    it("only counts Codex sessions as Codex's last session", async () => {
      const sessions = [
        { agent: "claude-code", state: "active", lastEventAt: "2026-10-31T10:00:00.000Z" },
        { agent: "codex", state: "ended", lastEventAt: "2026-10-31T09:00:00.000Z" },
      ] as any[];
      const s = await make({ sessions: { list: () => sessions } }).status("p");
      expect(s.lastSession).toEqual({ state: "ended", lastEventAt: "2026-10-31T09:00:00.000Z" });
    });
  });

  describe("plan", () => {
    it("shows the hooks and the MCP command, and what the developer must do inside Codex", async () => {
      const plan = ConnectPlanSchema.parse(await integration.plan("p", "project"));
      const hooks = plan.steps.find((s) => s.id === "hooks")!;
      expect(hooks).toMatchObject({ available: true, file: projectFile(), fileExists: false });
      expect(hooks.changes[0]).toMatch(/^Create .*hooks\.json/);
      expect(hooks.changes.filter((c) => c.startsWith("Add a "))).toHaveLength(CODEX_HOOK_EVENTS.length);
      const block = JSON.parse(hooks.after!);
      expect(Object.keys(block.hooks)).toEqual(CODEX_HOOK_EVENTS.map((e) => e.event));
      expect(block.hooks.PostToolUse[0].matcher).toBeUndefined();
      expect(block.hooks.PostToolUse[0].hooks[0].command).toMatch(new RegExp(`${HOOK_MARKER}" PostToolUse --agent codex`));
      expect(block.hooks.PostToolUse[0].hooks[0].commandWindows).toBe(block.hooks.PostToolUse[0].hooks[0].command);

      expect(plan.steps.find((s) => s.id === "mcp")!.after).toMatch(/^codex mcp add buddy --env BUDDY_DATA_DIR=.* -- node .*tsx.*main\.ts$/);
      expect(plan.afterwards.join(" ")).toMatch(/\/hooks/);
      expect(plan.warnings.join(" ")).toMatch(/does not tell Buddy whether a tool call succeeded/);
      expect(plan.warnings.join(" ")).toMatch(/all your projects/);
      expect(plan.willBackUp).toEqual([join(codexDir, "config.toml")]);
      // planning wrote nothing and registered nothing
      expect(existsSync(projectFile())).toBe(false);
      expect(cli.servers.size).toBe(0);
      expect(cli.calls.some((c) => c.startsWith("add") || c.startsWith("remove"))).toBe(false);
    });

    it("lists an existing hooks file for backup and refuses one it cannot edit", async () => {
      mkdirSync(join(project, ".codex"));
      writeFileSync(projectFile(), JSON.stringify({ hooks: {} }));
      expect((await integration.plan("p", "project")).willBackUp).toContain(projectFile());
      writeFileSync(projectFile(), "[1,2]");
      await expect(integration.plan("p", "project")).rejects.toThrow(/will not edit .*top level is not a JSON object/);
      writeFileSync(projectFile(), JSON.stringify({ hooks: { Stop: "nope" } }));
      await expect(integration.plan("p", "project")).rejects.toThrow(/will not edit/);
    });

    it("explains the user scope, and that the project scope relies on Codex trusting the project", async () => {
      expect((await integration.plan("p", "user")).warnings.join(" ")).toMatch(/every project you open in Codex/);
      expect((await integration.plan("p", "project")).warnings.join(" ")).toMatch(/trusted in Codex/);
    });

    it("says what is unavailable without the codex command, but still offers the hooks", async () => {
      cli.installed = false;
      const plan = await integration.plan("p", "project");
      expect(plan.steps.find((s) => s.id === "mcp")).toMatchObject({ available: false, changes: [] });
      expect(plan.steps.find((s) => s.id === "hooks")!.available).toBe(true);
      expect(plan.willBackUp).not.toContain(join(codexDir, "config.toml"));
    });
  });

  describe("connect", () => {
    it("adds hooks and the MCP server, backing up what it touches, and reports the review step", async () => {
      mkdirSync(join(project, ".codex"));
      writeFileSync(projectFile(), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] }, other: 1 }, null, 2) + "\n");
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(join(codexDir, "config.toml"), 'model = "x"\n');

      const result = ConnectResultSchema.parse(await integration.connect("p", "project"));
      expect(result.steps).toEqual([
        { id: "hooks", ok: true, message: expect.stringContaining(projectFile()) },
        { id: "mcp", ok: true, message: "MCP server registered." },
      ]);
      expect(result.afterwards.join(" ")).toMatch(/\/hooks/);
      expect(result.backups).toHaveLength(2);
      expect(readFileSync(result.backups.find((b) => b.endsWith("hooks.json"))!, "utf8")).toContain("echo mine");

      const written = readJson(projectFile());
      expect(written.other).toBe(1);
      expect(written.hooks.Stop[0].hooks[0].command).toBe("echo mine"); // the developer's own hook is untouched
      expect(written.hooks.Stop).toHaveLength(2);
      for (const h of handlers(written).filter((x: any) => x.command !== "echo mine")) {
        expect(h).toMatchObject({ type: "command", timeout: 10 });
        expect(h.command).toContain("--agent codex");
        expect(h.commandWindows).toBe(h.command);
      }
      expect(cli.servers.get("buddy")!.command.join(" ")).toMatch(/main\.ts$/);
      expect(cli.servers.get("buddy")!.env.BUDDY_DATA_DIR).toBeTruthy();
      expect(cli.servers.get("buddy")!.env.BUDDY_AGENT).toBe("codex"); // suggested notes are attributed to Codex whatever the client calls itself
      expect(readFileSync(join(codexDir, "config.toml"), "utf8")).toBe('model = "x"\n'); // Buddy never edits config.toml itself
    });

    it("never writes Claude Code's events or matcher-only entries", async () => {
      await integration.connect("p", "project");
      const events = Object.keys(readJson(projectFile()).hooks);
      expect(events).toEqual(CODEX_HOOK_EVENTS.map((e) => e.event));
      expect(events).not.toContain("PostToolUseFailure");
    });

    it("is idempotent and updates its own entries in place", async () => {
      await integration.connect("p", "project");
      const first = readFileSync(projectFile(), "utf8");
      await integration.connect("p", "project");
      expect(readFileSync(projectFile(), "utf8")).toBe(first);
      expect(cli.servers.size).toBe(1);

      const moved = make({ repoRoot: join(temp("elsewhere"), "buddy") });
      expect((await moved.status("p")).hooks.project.state).toBe("outdated");
      await moved.connect("p", "project");
      expect(handlers(readJson(projectFile()))).toHaveLength(CODEX_HOOK_EVENTS.length);
    });

    it("writes the user-level file for the user scope, in the Codex folder", async () => {
      await integration.connect("p", "user");
      expect(existsSync(userFile())).toBe(true);
      expect(existsSync(projectFile())).toBe(false);
    });

    it("says so when the MCP server cannot be registered, and still writes the hooks", async () => {
      cli.failAdd = "boom";
      const result = await integration.connect("p", "project");
      expect(result.ok).toBe(false);
      expect(result.steps.find((s) => s.id === "mcp")).toMatchObject({ ok: false, message: expect.stringContaining("boom") });
      expect(result.steps.find((s) => s.id === "hooks")!.ok).toBe(true);
    });

    it("skips the MCP step when codex is not installed", async () => {
      cli.installed = false;
      const result = await integration.connect("p", "project");
      expect(result.steps.find((s) => s.id === "mcp")).toMatchObject({ ok: false, message: expect.stringMatching(/not found/) });
      expect(existsSync(projectFile())).toBe(true);
    });

    it("verifies what it can and is clear about what it cannot", async () => {
      const result = await integration.connect("p", "project");
      // no Buddy token exists in the temp data folder, so the hook cannot reach Buddy
      expect(result.verification!.hooks).toEqual({ ok: false, message: expect.stringMatching(/access token/) });
      expect(result.verification!.mcp.ok).toBe(true);
      expect(result.verification!.mcp.message).toMatch(/can't test that from outside/);
      expect(result.status.mcp.state).toBe("registered"); // never "connected": Codex offers no test
    });

    it("refuses a hooks file it cannot parse without changing anything", async () => {
      mkdirSync(join(project, ".codex"));
      writeFileSync(projectFile(), "{ nope");
      await expect(integration.connect("p", "project")).rejects.toThrow(/will not edit/);
      expect(readFileSync(projectFile(), "utf8")).toBe("{ nope");
      expect(cli.servers.size).toBe(0);
    });
  });

  describe("status after connecting", () => {
    it("notices an MCP server that points elsewhere or is switched off", async () => {
      await integration.connect("p", "project");
      expect((await integration.status("p")).overall).toBe("connected");

      cli.enabled = false;
      expect((await integration.status("p")).mcp).toMatchObject({ state: "failed", detail: expect.stringMatching(/switched off/) });
      cli.enabled = true;

      cli.servers.set("buddy", { env: {}, command: ["node", "C:/old/place/main.ts"] });
      expect((await integration.status("p")).mcp).toMatchObject({ state: "failed", detail: expect.stringMatching(/different Buddy location/) });
    });

    it("is partial when only one half is set up", async () => {
      cli.servers.set("buddy", { env: {}, command: ["node"] });
      expect((await integration.status("p")).overall).toBe("partial");
    });
  });

  describe("disconnect", () => {
    it("removes only Buddy's hooks, keeps the developer's, and keeps backups", async () => {
      mkdirSync(join(project, ".codex"));
      writeFileSync(projectFile(), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } }));
      await integration.connect("p", "project");
      const result = await integration.disconnect("p", "project");
      expect(result.ok).toBe(true);
      expect(readJson(projectFile())).toEqual({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } });
      expect(result.backups.length).toBeGreaterThan(0);
      expect(result.status.hooks.project.state).toBe("missing");
    });

    it("leaves the shared MCP registration alone when disconnecting one project, and says how to remove it", async () => {
      await integration.connect("p", "project");
      const result = await integration.disconnect("p", "project");
      expect(cli.servers.has("buddy")).toBe(true);
      expect(result.steps.find((s) => s.id === "mcp")!.message).toMatch(/shares it between all projects.*codex mcp remove buddy/);
    });

    it("removes the MCP registration when disconnecting all projects, after backing up config.toml", async () => {
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(join(codexDir, "config.toml"), "x = 1\n");
      await integration.connect("p", "user");
      const result = await integration.disconnect("p", "user");
      expect(cli.servers.has("buddy")).toBe(false);
      expect(result.backups.some((b) => b.endsWith("config.toml"))).toBe(true);
      expect(existsSync(userFile())).toBe(true); // the file stays (now without Buddy's entries)
      expect(readJson(userFile())).toEqual({});
    });

    it("does nothing when nothing was set up", async () => {
      const result = await integration.disconnect("p", "project");
      expect(result.ok).toBe(true);
      expect(result.backups).toEqual([]);
      expect(existsSync(projectFile())).toBe(false);
    });

    it("backs up under the codex folder, not the claude one", async () => {
      await integration.connect("p", "project");
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(join(codexDir, "config.toml"), "x = 1\n");
      await integration.connect("p", "project");
      expect(readdirSync(join(dataDir, "backups"))).toEqual(["codex"]);
    });
  });
});

describe("Codex HTTP routes", () => {
  it("serve the same wizard as Claude Code, and need an explicit confirm to change anything", async () => {
    const t = await createTestApp();
    try {
      const project = createGitRepo(t.workDir, "shop", 1);
      const created = await t.call({ method: "POST", url: "/api/projects", payload: { path: project } });
      const id = created.json().id;
      const base = `/api/projects/${id}/integrations/codex`;

      const status = await t.call(base);
      expect(status.statusCode).toBe(200);
      expect(IntegrationStatusSchema.parse(status.json()).hooks.project.file).toBe(join(project, ".codex", "hooks.json"));

      const preview = await t.call({ method: "POST", url: `${base}/preview`, payload: { scope: "project" } });
      expect(ConnectPlanSchema.parse(preview.json()).afterwards.length).toBeGreaterThan(0);

      expect((await t.call({ method: "POST", url: `${base}/connect`, payload: { scope: "project" } })).statusCode).toBe(400);
      expect(existsSync(join(project, ".codex"))).toBe(false);
      expect(t.codex.servers.size).toBe(0);

      const done = await t.call({ method: "POST", url: `${base}/connect`, payload: { scope: "project", confirm: true, file: "/etc/passwd", command: "calc" } });
      expect(done.statusCode).toBe(200);
      expect(existsSync(join(project, ".codex", "hooks.json"))).toBe(true);
      expect(t.codex.servers.has("buddy")).toBe(true);
      expect(existsSync(t.codexDir)).toBe(false); // the project scope never touched Codex's own folder
    } finally {
      await t.close();
    }
  });

  it("are not reachable by agents, even with their token", async () => {
    const t = await createTestApp();
    try {
      const res = await t.call({ url: "/api/agent/projects/x/integrations/codex", headers: { authorization: `Bearer ${TEST_TOKEN}` } });
      expect(res.statusCode).toBe(404);
    } finally {
      await t.close();
    }
  });
});

describe("the codex command line wrapper", () => {
  const script = (dir: string, body: string) => {
    const file = join(dir, "fake-codex.mjs");
    writeFileSync(file, body);
    return { bin: process.execPath, prefix: [file] };
  };

  it("reads the version and a registered server from codex's JSON", async () => {
    const dir = temp("cli");
    const launcher = script(
      dir,
      `const a = process.argv.slice(2).join(" ");
       if (a === "--version") console.log("codex-cli 9.9.9");
       else if (a.startsWith("mcp get buddy --json")) { console.error("WARNING: noisy start-up line"); console.log(JSON.stringify({ name: "buddy", enabled: true, transport: { type: "stdio", command: "node", args: ["a.mjs", "b.ts"], env: { BUDDY_DATA_DIR: "C:/d" } } })); }
       else { console.error("unexpected " + a); process.exit(2); }`,
    );
    const cli = createCodexCli({ launcher });
    expect(await cli.version()).toBe("codex-cli 9.9.9");
    expect(await cli.mcpGet("buddy")).toEqual({ exists: true, enabled: true, command: "node", args: ["a.mjs", "b.ts"], env: { BUDDY_DATA_DIR: "C:/d" } });
  });

  it("tells absent, unreadable and failing answers apart", async () => {
    const dir = temp("cli");
    const absent = createCodexCli({ launcher: script(dir, `console.error("Error: No MCP server named 'buddy' found."); process.exit(1);`) });
    expect(await absent.mcpGet("buddy")).toEqual({ exists: false });

    const odd = createCodexCli({ launcher: script(dir, `console.log("not json {");`) });
    expect(await odd.mcpGet("buddy")).toMatchObject({ exists: null });

    const http = createCodexCli({ launcher: script(dir, `console.log(JSON.stringify({ enabled: true, transport: { type: "streamable_http", url: "x" } }));`) });
    expect(await http.mcpGet("buddy")).toMatchObject({ exists: null, detail: expect.stringMatching(/stdio/) });

    const broken = createCodexCli({ launcher: script(dir, `console.error("boom"); process.exit(3);`) });
    expect(await broken.mcpGet("buddy")).toEqual({ exists: null, detail: "boom" });
    expect(await broken.mcpAdd("buddy", {}, ["node"])).toEqual({ ok: false, message: "boom" });
  });

  it("passes the server's environment and command as separate arguments, never through a shell", async () => {
    const dir = temp("cli");
    const out = join(dir, "args.json");
    const cli = createCodexCli({ launcher: script(dir, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)));`) });
    const nasty = "C:/a b/x; echo pwned";
    expect((await cli.mcpAdd("buddy", { BUDDY_DATA_DIR: nasty }, ["node", nasty])).ok).toBe(true);
    expect(readJson(out)).toEqual(["mcp", "add", "buddy", "--env", `BUDDY_DATA_DIR=${nasty}`, "--", "node", nasty]);
  });

  it("copes with no codex at all", async () => {
    const cli = createCodexCli({ launcher: null });
    expect(await cli.version()).toBeNull();
    expect(await cli.mcpGet("buddy")).toEqual({ exists: null, detail: "The codex command was not found." });
    expect(await cli.mcpAdd("buddy", {}, ["node"])).toMatchObject({ ok: false });
    expect(await cli.mcpRemove("buddy")).toMatchObject({ ok: false });
  });

  it("finds codex on the PATH, through an npm shim, or in the VS Code extension — and gives up otherwise", () => {
    const exeName = process.platform === "win32" ? "codex.exe" : "codex";
    const direct = temp("bin");
    writeFileSync(join(direct, exeName), "");
    expect(findCodex({ PATH: direct }, process.platform, temp("home"))).toEqual({ bin: join(direct, exeName), prefix: [] });

    const npm = temp("npm");
    writeFileSync(join(npm, "codex.cmd"), "");
    mkdirSync(join(npm, "node_modules", "@openai", "codex", "bin"), { recursive: true });
    writeFileSync(join(npm, "node_modules", "@openai", "codex", "bin", "codex.js"), "");
    expect(findCodex({ PATH: npm }, "win32", temp("home"), "NODE")).toEqual({ bin: "NODE", prefix: [join(npm, "node_modules", "@openai", "codex", "bin", "codex.js")] });

    const home = temp("home");
    const ext = join(home, ".vscode", "extensions", "openai.chatgpt-1.0.0-win32-x64", "bin", "windows-x86_64");
    mkdirSync(ext, { recursive: true });
    writeFileSync(join(ext, "codex.exe"), "");
    expect(findCodex({ PATH: temp("empty") }, "win32", home)).toEqual({ bin: join(ext, "codex.exe"), prefix: [] });

    expect(findCodex({ PATH: [temp("a"), temp("b")].join(delimiter) }, "win32", temp("home"))).toBeNull();
  });

  it("uses CODEX_HOME when set", () => {
    expect(codexHome({ CODEX_HOME: "D:/codex" }, "C:/Users/x")).toBe("D:/codex");
    expect(codexHome({}, "C:/Users/x").replaceAll("\\", "/")).toBe("C:/Users/x/.codex");
    expect(codexHome({ CODEX_HOME: "  " }, "C:/Users/x").replaceAll("\\", "/")).toBe("C:/Users/x/.codex");
  });
});
