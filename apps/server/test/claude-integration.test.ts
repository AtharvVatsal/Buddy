import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeStatusSchema, ConnectPlanSchema, ConnectResultSchema } from "@buddy/shared";
import { createClaudeCli } from "../src/modules/integrations/claude/cli";
import { ClaudeIntegration } from "../src/modules/integrations/claude/service";
import { HOOK_EVENTS, HOOK_MARKER, parseSettings } from "../src/modules/integrations/claude/settings-edit";
import { FakeClaudeCli } from "./fake-claude";
import { createGitRepo, createTestApp, TEST_PORT, TEST_TOKEN, type TestApp } from "./helpers";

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

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const hookCommands = (settings: any) => Object.values(settings.hooks ?? {}).flatMap((groups: any) => groups.flatMap((g: any) => g.hooks.map((h: any) => h.command as string)));

describe("ClaudeIntegration (with a fake claude command)", () => {
  let project: string;
  let dataDir: string;
  let home: string;
  let claudeDir: string;
  let cli: FakeClaudeCli;
  let integration: ClaudeIntegration;

  const make = (over: Partial<ConstructorParameters<typeof ClaudeIntegration>[0]> = {}) =>
    new ClaudeIntegration({ projects: { getRootPath: () => project }, sessions: { list: () => [] }, cli, dataDir, port: 47321, homeDir: home, claudeConfigDir: claudeDir, ...over });

  beforeEach(() => {
    project = createGitRepo(temp("project"), "app", 1);
    dataDir = join(temp("data"), "buddy");
    home = temp("home");
    claudeDir = join(home, ".claude");
    cli = new FakeClaudeCli();
    integration = make();
  });

  const localFile = () => join(project, ".claude", "settings.local.json");
  const userFile = () => join(claudeDir, "settings.json");

  describe("status", () => {
    it("starts out not connected", async () => {
      const s = ClaudeStatusSchema.parse(await integration.status("p"));
      expect(s).toMatchObject({ installed: true, version: "2.1.316 (Claude Code)", overall: "not_connected", lastSession: null });
      expect(s.hooks.project).toEqual({ file: localFile(), state: "missing" });
      expect(s.hooks.user).toEqual({ file: userFile(), state: "missing" });
      expect(s.mcp).toEqual({ state: "missing", scope: null, detail: null });
    });

    it("reports a missing claude command", async () => {
      cli.installed = false;
      const s = await integration.status("p");
      expect(s).toMatchObject({ installed: false, version: null });
      expect(s.mcp.state).toBe("unknown");
    });

    it("flags a settings file it cannot read, without touching it", async () => {
      mkdirSync(join(project, ".claude"));
      writeFileSync(localFile(), '{ // my notes\n "model": "opus" }');
      expect((await integration.status("p")).hooks.project.state).toBe("unreadable");
      expect(readFileSync(localFile(), "utf8")).toBe('{ // my notes\n "model": "opus" }');
    });
  });

  describe("plan", () => {
    it("describes exactly what will change, for a project that has no settings file yet", async () => {
      const plan = ConnectPlanSchema.parse(await integration.plan("p", "project"));
      expect(plan.scope).toBe("project");
      const hooks = plan.steps.find((s) => s.id === "hooks")!;
      expect(hooks).toMatchObject({ available: true, file: localFile(), fileExists: false });
      expect(hooks.changes[0]).toMatch(/^Create .*settings\.local\.json/);
      expect(hooks.changes.filter((c) => c.startsWith("Add a "))).toHaveLength(HOOK_EVENTS.length);
      expect(JSON.parse(hooks.after!).hooks.PostToolUse[0].matcher).toBe("*");
      expect(hooks.detail).toMatch(/never prompts, commands, output or file contents/);

      const mcp = plan.steps.find((s) => s.id === "mcp")!;
      expect(mcp.available).toBe(true);
      expect(mcp.after).toMatch(/^claude mcp add buddy -s local -e BUDDY_DATA_DIR=.* -- node .*tsx.*main\.ts$/);
      expect(plan.willBackUp).toEqual([join(home, ".claude.json")].filter(() => false).concat(cli.installed ? [join(claudeDir, ".claude.json")] : []));
      // nothing was written by planning
      expect(existsSync(localFile())).toBe(false);
      expect(cli.servers.size).toBe(0);
    });

    it("lists the existing settings file as something that will be backed up", async () => {
      mkdirSync(join(project, ".claude"));
      writeFileSync(localFile(), JSON.stringify({ model: "opus" }));
      const plan = await integration.plan("p", "project");
      expect(plan.willBackUp).toContain(localFile());
      expect(plan.steps[0]!.changes[0]).toMatch(/^Add a /); // no "Create" when it exists
    });

    it("warns when the local settings file would not be git-ignored, and stays quiet when it would", async () => {
      // Claude Code adds this file to the user's *global* git ignore, which would hide the case under test.
      const keys = ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "XDG_CONFIG_HOME"] as const;
      const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
      process.env.GIT_CONFIG_GLOBAL = join(temp("gitcfg"), "none");
      process.env.GIT_CONFIG_NOSYSTEM = "1";
      process.env.XDG_CONFIG_HOME = temp("xdg"); // git also reads $XDG_CONFIG_HOME/git/ignore, where Claude Code writes
      try {
        expect((await integration.plan("p", "project")).warnings.join(" ")).toMatch(/not git-ignored/);
        writeFileSync(join(project, ".gitignore"), ".claude/settings.local.json\n");
        expect((await integration.plan("p", "project")).warnings.join(" ")).not.toMatch(/git-ignored/);
      } finally {
        for (const k of keys) {
          if (saved[k] === undefined) delete process.env[k];
          else process.env[k] = saved[k];
        }
      }
    });

    it("explains the cost of user-wide hooks", async () => {
      const plan = await integration.plan("p", "user");
      expect(plan.steps[0]!.file).toBe(userFile());
      expect(plan.warnings.join(" ")).toMatch(/every project/);
    });

    it("says so when the claude command is missing, and still offers the hooks", async () => {
      cli.installed = false;
      const plan = await integration.plan("p", "project");
      expect(plan.steps.find((s) => s.id === "mcp")).toMatchObject({ available: false });
      expect(plan.steps.find((s) => s.id === "hooks")!.available).toBe(true);
      expect(plan.warnings.join(" ")).toMatch(/`claude` command was not found/);
    });

    it("notes an existing registration that will be replaced", async () => {
      await cli.mcpAdd(project, "local", "buddy", {}, ["node", "old.js"]);
      const mcp = (await integration.plan("p", "project")).steps.find((s) => s.id === "mcp")!;
      expect(mcp.changes[0]).toMatch(/Replace the existing "buddy" registration/);
    });

    it.each([
      ["a file with comments", '{ // c\n "a": 1 }', /not valid JSON/],
      ["a JSON array", "[]", /not a JSON object/],
      ["hooks that are not an object", '{ "hooks": [] }', /"hooks" is not an object/],
      ["an event that is not a list", '{ "hooks": { "Stop": {} } }', /hooks\.Stop is not a list/],
    ])("refuses to plan an edit to %s, naming the file and the problem", async (_label, content, message) => {
      mkdirSync(join(project, ".claude"));
      writeFileSync(localFile(), content);
      await expect(integration.plan("p", "project")).rejects.toThrow(message);
      await expect(integration.plan("p", "project")).rejects.toThrow(localFile());
    });

    it("refuses when Buddy's own path could break out of a quoted command", async () => {
      const unsafe = make({ repoRoot: 'C:/bud"dy' });
      await expect(unsafe.plan("p", "project")).rejects.toThrow(/can't be used safely/);
    });
  });

  describe("connect", () => {
    it("sets up hooks and the MCP server, with the right commands", async () => {
      const result = ConnectResultSchema.parse(await integration.connect("p", "project"));
      expect(result.steps.map((s) => [s.id, s.ok])).toEqual([["hooks", true], ["mcp", true]]);

      const settings = readJson(localFile());
      expect(Object.keys(settings.hooks).sort()).toEqual(HOOK_EVENTS.map((e) => e.event).sort());
      for (const c of hookCommands(settings)) {
        expect(c).toContain(HOOK_MARKER);
        expect(c).toMatch(/^node "[^"]+buddy-hook\.mjs" \w+ --data-dir "[^"]+"$/); // a non-default data folder is passed explicitly
        expect(c).not.toContain("\\"); // forward slashes: no shell-dependent escaping
      }
      expect(settings.hooks.PostToolUse[0]).toMatchObject({ matcher: "*", hooks: [{ type: "command", timeout: 10 }] });

      const server = cli.servers.get(`local:${project}`)!;
      expect(server.scope).toBe("local");
      expect(server.env).toEqual({ BUDDY_DATA_DIR: dataDir.replaceAll("\\", "/") });
      expect(server.command[0]).toBe("node");
      expect(server.command[1]).toMatch(/tsx\/dist\/cli\.mjs$/);
      expect(server.command[2]).toMatch(/packages\/mcp\/src\/main\.ts$/);
      expect(result.status).toMatchObject({ overall: "connected" });
    });

    it("tells the hook and the MCP server about a non-default port", async () => {
      await make({ port: 5050 }).connect("p", "project");
      expect(hookCommands(readJson(localFile())).every((c: string) => c.endsWith("--port 5050"))).toBe(true);
      expect(cli.servers.get(`local:${project}`)!.env.BUDDY_PORT).toBe("5050");
    });

    it("leaves everything else in an existing settings file alone, keeps its formatting, and backs it up first", async () => {
      mkdirSync(join(project, ".claude"));
      const original = '{\n    "permissions": { "allow": ["Read"] },\n    "model": "opus"\n}\n'; // 4-space indent
      writeFileSync(localFile(), original);

      const result = await integration.connect("p", "project");
      const after = readFileSync(localFile(), "utf8");
      expect(after.startsWith('{\n    "permissions"')).toBe(true); // indentation preserved
      expect(after.endsWith("\n")).toBe(true);
      const settings = JSON.parse(after);
      expect(settings.permissions).toEqual({ allow: ["Read"] });
      expect(settings.model).toBe("opus");

      const settingsBackup = result.backups.find((b) => b.endsWith("settings.local.json"))!;
      expect(readFileSync(settingsBackup, "utf8")).toBe(original); // byte-for-byte
      expect(settingsBackup.startsWith(join(dataDir, "backups", "claude"))).toBe(true);
    });

    it("backs up Claude Code's own config file before registering the MCP server", async () => {
      writeFileSync((mkdirSync(claudeDir, { recursive: true }), join(claudeDir, ".claude.json")), '{"projects":{}}');
      const result = await integration.connect("p", "project");
      const copy = result.backups.find((b) => b.endsWith("claude.json"))!;
      expect(readFileSync(copy, "utf8")).toBe('{"projects":{}}');
    });

    it("is safe to run again: no duplicate hooks, and the old registration is replaced", async () => {
      await integration.connect("p", "project");
      cli.calls.length = 0;
      await integration.connect("p", "project");
      for (const { event } of HOOK_EVENTS) expect(readJson(localFile()).hooks[event]).toHaveLength(1);
      expect(cli.calls.filter((c) => c.startsWith("remove"))).toHaveLength(1);
      expect(cli.calls.filter((c) => c.startsWith("add"))).toHaveLength(1);
      expect(cli.servers.size).toBe(1);
    });

    it("leaves no temporary files behind", async () => {
      await integration.connect("p", "project");
      expect(readdirSync(join(project, ".claude"))).toEqual(["settings.local.json"]);
    });

    it("sets up the hooks even when the claude command is missing, and says what was skipped", async () => {
      cli.installed = false;
      const result = await integration.connect("p", "project");
      expect(result.ok).toBe(false);
      expect(result.steps).toEqual([expect.objectContaining({ id: "hooks", ok: true }), expect.objectContaining({ id: "mcp", ok: false, message: expect.stringMatching(/Skipped/) })]);
      expect(existsSync(localFile())).toBe(true);
    });

    it("reports a failed MCP registration without undoing the hooks", async () => {
      cli.failAdd = "permission denied";
      const result = await integration.connect("p", "project");
      expect(result.ok).toBe(false);
      expect(result.steps.find((s) => s.id === "mcp")).toMatchObject({ ok: false, message: expect.stringContaining("permission denied") });
      expect(existsSync(localFile())).toBe(true);
    });

    it("writes nothing at all when the settings file can't be understood", async () => {
      mkdirSync(join(project, ".claude"));
      writeFileSync(localFile(), "{ not json");
      await expect(integration.connect("p", "project")).rejects.toThrow(/not valid JSON/);
      expect(readFileSync(localFile(), "utf8")).toBe("{ not json");
      expect(cli.servers.size).toBe(0);
      expect(existsSync(join(dataDir, "backups"))).toBe(false); // it refused before backing up or changing anything
    });

    it("uses Claude Code's user settings and user scope for all-projects mode", async () => {
      await integration.connect("p", "user");
      expect(existsSync(userFile())).toBe(true);
      expect(existsSync(localFile())).toBe(false);
      expect(cli.servers.get("user")!.scope).toBe("user");
      expect((await integration.status("p")).hooks.user.state).toBe("installed");
    });

    it("runs concurrent requests one at a time", async () => {
      await Promise.all([integration.connect("p", "project"), integration.connect("p", "project"), integration.connect("p", "project")]);
      for (const { event } of HOOK_EVENTS) expect(readJson(localFile()).hooks[event]).toHaveLength(1);
      expect(readdirSync(join(project, ".claude"))).toEqual(["settings.local.json"]);
    });

    it("keeps only the most recent backups", async () => {
      mkdirSync(join(project, ".claude"));
      writeFileSync(localFile(), "{}");
      mkdirSync(join(dataDir, "backups", "claude"), { recursive: true });
      for (let i = 0; i < 40; i++) writeFileSync(join(dataDir, "backups", "claude", `2020-01-01T00-00-${String(i).padStart(2, "0")}-old.json`), "{}");
      await integration.connect("p", "project");
      expect(readdirSync(join(dataDir, "backups", "claude")).length).toBeLessThanOrEqual(30);
    });
  });

  describe("disconnect", () => {
    it("removes what Buddy added and nothing else, even after the user edited the file since", async () => {
      mkdirSync(join(project, ".claude"));
      writeFileSync(localFile(), JSON.stringify({ model: "opus", hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "node mine.js" }] }] } }, null, 2));
      await integration.connect("p", "project");

      // the user adds a setting after connecting; a naive "restore the backup" would erase it
      const edited = readJson(localFile());
      edited.env = { MY_VAR: "1" };
      writeFileSync(localFile(), JSON.stringify(edited, null, 2));

      const result = await integration.disconnect("p", "project");
      expect(result.ok).toBe(true);
      expect(result.steps.map((s) => s.id)).toEqual(["hooks", "mcp"]);
      expect(readJson(localFile())).toEqual({ model: "opus", env: { MY_VAR: "1" }, hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "node mine.js" }] }] } });
      expect(cli.servers.size).toBe(0);
      expect(result.backups.length).toBeGreaterThan(0);
      expect(result.status.overall).toBe("not_connected");
    });

    it("is harmless when nothing is connected, and when the file is unreadable it leaves it alone", async () => {
      const none = await integration.disconnect("p", "project");
      expect(none.ok).toBe(true);
      expect(existsSync(localFile())).toBe(false);

      mkdirSync(join(project, ".claude"));
      writeFileSync(localFile(), "{ nope");
      const bad = await integration.disconnect("p", "project");
      expect(bad.ok).toBe(false);
      expect(readFileSync(localFile(), "utf8")).toBe("{ nope");
    });

    it("only removes a registration from the scope being disconnected", async () => {
      await integration.connect("p", "user");
      const result = await integration.disconnect("p", "project");
      expect(result.ok).toBe(true);
      expect(cli.servers.get("user")).toBeDefined(); // the all-projects registration survives
    });
  });

  describe("verify", () => {
    it("reports plainly that the hooks are missing, and that the MCP server is not registered", async () => {
      const v = await integration.verify("p");
      expect(v.hooks).toEqual({ ok: false, message: "No Buddy hooks are installed." });
      expect(v.mcp).toEqual({ ok: false, message: "The Buddy MCP server is not registered." });
    });

    it("reports a registered MCP server that Claude Code cannot start", async () => {
      await integration.connect("p", "project");
      cli.health = "failed";
      const v = await integration.verify("p");
      expect(v.mcp.ok).toBe(false);
      expect(v.mcp.message).toMatch(/could not start the Buddy MCP server: CONNECTION_CLOSED/);
    });

    it("runs the real hook script and says when Buddy cannot be reached", async () => {
      await integration.connect("p", "project");
      const v = await integration.verify("p"); // nothing is listening on the configured port in this test
      expect(v.hooks.ok).toBe(false);
      expect(v.hooks.message).toMatch(/no access token|could not reach Buddy/);
    });
  });
});

describe("the wizard over HTTP, against a running Buddy", () => {
  let t: TestApp;
  let projectDir: string;
  let projectId: string;
  let claudeDir: string;

  beforeEach(async () => {
    const port = await freePort();
    t = await createTestApp({ port, trustedPorts: [TEST_PORT] });
    await t.app.listen({ host: "127.0.0.1", port });
    // the real hook, run by the verification step, reads the token from the data folder
    mkdirSync(join(t.workDir, "data"), { recursive: true });
    writeFileSync(join(t.workDir, "data", "agent-token"), TEST_TOKEN);

    projectDir = createGitRepo(t.workDir, "shop", 1);
    projectId = (await t.call({ method: "POST", url: "/api/projects", payload: { path: projectDir } })).json().id;
    claudeDir = join(t.workDir, "claude-home");
  });
  afterEach(() => t.close());

  const post = (action: string, body: unknown) => t.call({ method: "POST", url: `/api/projects/${projectId}/integrations/claude/${action}`, payload: body as object });

  it("previews without changing anything", async () => {
    const res = await post("preview", { scope: "project" });
    expect(res.statusCode).toBe(200);
    expect(ConnectPlanSchema.parse(res.json()).steps).toHaveLength(2);
    expect(existsSync(join(projectDir, ".claude"))).toBe(false);
    expect(t.claude.servers.size).toBe(0);
  });

  it("connects, verifies end to end through the real hook, and disconnects", async () => {
    const connected = await post("connect", { scope: "project", confirm: true });
    expect(connected.statusCode, connected.body).toBe(200);
    const result = ConnectResultSchema.parse(connected.json());
    expect(result.steps.every((s) => s.ok)).toBe(true);
    // the real hook script ran with --check from the project folder, found Buddy and recognised the project
    expect(result.verification).toEqual({ hooks: { ok: true, message: expect.stringContaining('recognised this folder as "shop"') }, mcp: { ok: true, message: expect.any(String) } });
    expect(result.ok).toBe(true);
    expect(result.status.overall).toBe("connected");

    const status = ClaudeStatusSchema.parse((await t.call(`/api/projects/${projectId}/integrations/claude`)).json());
    expect(status.hooks.project.state).toBe("installed");

    const gone = ConnectResultSchema.parse((await post("disconnect", { scope: "project", confirm: true })).json());
    expect(gone.status.overall).toBe("not_connected");
    expect(existsSync(join(projectDir, ".claude", "settings.local.json"))).toBe(true); // the (now empty) file is left, not deleted
    expect(JSON.parse(readFileSync(join(projectDir, ".claude", "settings.local.json"), "utf8"))).toEqual({});
  });

  it("will not change anything without an explicit confirmation or a valid scope", async () => {
    for (const body of [{ scope: "project" }, { scope: "project", confirm: false }, { scope: "project", confirm: "yes" }, { confirm: true }, { scope: "global", confirm: true }, {}]) {
      for (const action of ["connect", "disconnect"]) {
        expect((await post(action, body)).statusCode, `${action} ${JSON.stringify(body)}`).toBe(400);
      }
    }
    expect(existsSync(join(projectDir, ".claude"))).toBe(false);
    expect(t.claude.servers.size).toBe(0);
  });

  it("never takes a file path or command from the request", async () => {
    const evil = join(t.workDir, "evil.json");
    const res = await post("connect", { scope: "project", confirm: true, file: evil, path: evil, command: "calc.exe", settingsFile: evil });
    expect(res.statusCode).toBe(200);
    expect(existsSync(evil)).toBe(false);
    expect(existsSync(join(projectDir, ".claude", "settings.local.json"))).toBe(true);
  });

  it("is not available to agents or to other websites", async () => {
    const url = `/api/projects/${projectId}/integrations/claude/connect`;
    // an agent token does not make these routes agent-accessible, and a foreign page is refused outright
    expect((await t.call({ method: "POST", url, payload: { scope: "project", confirm: true }, headers: { origin: "https://evil.example" } })).statusCode).toBe(403);
    expect((await t.call({ method: "POST", url: url.replace("/api/", "/api/agent/"), payload: { scope: "project", confirm: true }, headers: { authorization: `Bearer ${TEST_TOKEN}` } })).statusCode).toBe(404);
    expect(existsSync(join(projectDir, ".claude"))).toBe(false);
  });

  it("answers 404 for unknown projects", async () => {
    expect((await t.call("/api/projects/nope/integrations/claude")).statusCode).toBe(404);
    expect((await t.call({ method: "POST", url: "/api/projects/nope/integrations/claude/connect", payload: { scope: "project", confirm: true } })).statusCode).toBe(404);
  });

  it("returns a readable 400 when the settings file can't be edited", async () => {
    mkdirSync(join(projectDir, ".claude"));
    writeFileSync(join(projectDir, ".claude", "settings.local.json"), "{ nope");
    const res = await post("preview", { scope: "project" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toMatch(/will not edit .*settings\.local\.json.*not valid JSON/);
  });
});

// The same flow against the real `claude` command, in a throwaway Claude Code configuration so nothing of
// the developer's is touched. Skipped where Claude Code is not installed.
function claudeInstalled(): boolean {
  try {
    execFileSync("claude", ["--version"], { stdio: "ignore", timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!claudeInstalled())("with the real claude command (isolated configuration)", () => {
  it("registers, finds, verifies and unregisters the MCP server for real", async () => {
    const cfg = temp("claude-config");
    const dataDir = join(temp("data"), "buddy");
    mkdirSync(dataDir, { recursive: true });
    const project = createGitRepo(temp("project"), "real", 1);

    const cli = createClaudeCli({ env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } });
    const integration = new ClaudeIntegration({ projects: { getRootPath: () => project }, sessions: { list: () => [] }, cli, dataDir, port: 47999, claudeConfigDir: cfg, homeDir: cfg });

    expect(await cli.version()).toMatch(/Claude Code/);
    expect((await integration.status("p")).mcp.state).toBe("missing");

    const result = await integration.connect("p", "project");
    expect(result.steps.map((s) => [s.id, s.ok]), JSON.stringify(result.steps)).toEqual([["hooks", true], ["mcp", true]]);

    // Claude Code itself recorded the server (and made its own backup); the project got only the settings file
    expect(existsSync(join(cfg, ".claude.json"))).toBe(true);
    expect(readdirSync(project).sort()).toEqual([".claude", "file1.txt", ".git"].sort());

    const status = await integration.status("p");
    expect(status.mcp).toMatchObject({ scope: "project" });
    expect(["connected", "failed"]).toContain(status.mcp.state); // `connected` means Claude Code really launched Buddy's MCP server
    console.log(`real claude: mcp state after connect = ${status.mcp.state}${status.mcp.detail ? ` (${status.mcp.detail})` : ""}`);
    expect(status.hooks.project.state).toBe("installed");

    const gone = await integration.disconnect("p", "project");
    expect(gone.ok, JSON.stringify(gone.steps)).toBe(true);
    expect((await integration.status("p")).mcp.state).toBe("missing");
    expect(parseSettings(readFileSync(join(project, ".claude", "settings.local.json"), "utf8"))).toMatchObject({ ok: true, value: {} });
  }, 120_000);
});
