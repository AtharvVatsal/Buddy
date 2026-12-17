import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inspectDatabaseFile, listBackups, openDatabase } from "@buddy/database";
import { backup, diagnose, doctor, restore, start, type DoctorDeps, type StartDeps } from "../src/commands";
import { defaultDataDir, formatBytes, parseArgs, readHealth, resolveSettings, type Context } from "../src/context";
import { HELP, main } from "../src/main";

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), `buddy-cli-${name}-`)));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A fake Buddy API: `routes` maps "METHOD path" to a response body (or null for "not answering"). */
function fakeFetch(routes: Record<string, unknown>, calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? "GET"} ${url.pathname}`;
    calls.push(key);
    if (!(key in routes)) throw new TypeError("fetch failed");
    const body = routes[key];
    if (typeof body === "number") return new Response("{}", { status: body });
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

interface TestCtx extends Context {
  lines: string[];
  errors: string[];
  asked: string[];
}
function ctx(over: { fetch?: typeof fetch; answer?: boolean; env?: NodeJS.ProcessEnv } = {}): TestCtx {
  const c: TestCtx = {
    lines: [],
    errors: [],
    asked: [],
    env: over.env ?? {},
    out: (l) => c.lines.push(l),
    err: (l) => c.errors.push(l),
    confirm: async (q) => {
      c.asked.push(q);
      return over.answer ?? false;
    },
    fetch: over.fetch ?? fakeFetch({}),
    now: () => new Date("2026-10-31T12:00:00.000Z"),
  };
  return c;
}
const HEALTH = { "GET /api/health": { version: "0.0.0", uptimeSeconds: 12, database: "ok" } };
const settings = (dataDir: string, port = 47321) => resolveSettings({ yes: false, noOpen: false, help: false, version: false, dataDir, port }, {});

describe("parseArgs", () => {
  it("reads the command, its arguments and flags in any order", () => {
    const p = parseArgs(["--port", "5000", "restore", "backup.db", "--data-dir", "D:/b", "-y"]);
    expect(p).toMatchObject({ command: "restore", args: ["backup.db"], flags: { port: 5000, dataDir: "D:/b", yes: true }, errors: [] });
    expect(parseArgs([]).command).toBeNull();
    expect(parseArgs(["start", "--no-open"]).flags.noOpen).toBe(true);
    expect(parseArgs(["-h"]).flags.help).toBe(true);
    expect(parseArgs(["-v"]).flags.version).toBe(true);
  });

  it("reports what it cannot understand instead of guessing", () => {
    expect(parseArgs(["start", "--port"]).errors).toEqual(["--port needs a value."]);
    expect(parseArgs(["start", "--port", "--no-open"]).errors).toEqual(["--port needs a value."]);
    expect(parseArgs(["start", "--port", "abc"]).errors).toEqual(['"abc" is not a valid port.']);
    expect(parseArgs(["start", "--port", "70000"]).errors).toEqual(['"70000" is not a valid port.']);
    expect(parseArgs(["start", "--wat"]).errors).toEqual(["Unknown option --wat."]);
  });
});

describe("resolveSettings", () => {
  it("prefers flags, then the environment, then the defaults", () => {
    const flags = { yes: false, noOpen: false, help: false, version: false };
    expect(resolveSettings({ ...flags, port: 1111, dataDir: "D:/x" }, { BUDDY_PORT: "2222", BUDDY_DATA_DIR: "D:/y" })).toMatchObject({ port: 1111, baseUrl: "http://127.0.0.1:1111" });
    expect(resolveSettings(flags, { BUDDY_PORT: "2222", BUDDY_DATA_DIR: "D:/y" }).port).toBe(2222);
    expect(resolveSettings(flags, { BUDDY_PORT: "nonsense" }).port).toBe(47321);
    expect(resolveSettings(flags, { BUDDY_PORT: "99999" }).port).toBe(47321);
    expect(resolveSettings(flags, {}).dbFile.endsWith("buddy.db")).toBe(true);
  });

  it("uses the platform's usual data folder", () => {
    expect(defaultDataDir("win32", { APPDATA: "C:/Users/a/AppData/Roaming" }, "C:/Users/a")).toBe(join("C:/Users/a/AppData/Roaming", "Buddy"));
    expect(defaultDataDir("linux", {}, "/home/a")).toBe(join("/home/a", ".local", "share", "buddy"));
  });
});

describe("formatBytes / readHealth", () => {
  it("formats sizes", () => {
    expect([formatBytes(10), formatBytes(2048), formatBytes(5 * 1024 * 1024)]).toEqual(["10 B", "2.0 KB", "5.0 MB"]);
  });

  it("recognises Buddy, and nothing else, on a port", async () => {
    expect(await readHealth(ctx({ fetch: fakeFetch(HEALTH) }), "http://x")).toMatchObject({ version: "0.0.0" });
    expect(await readHealth(ctx({ fetch: fakeFetch({}) }), "http://x")).toBeNull();
    expect(await readHealth(ctx({ fetch: fakeFetch({ "GET /api/health": 500 }) }), "http://x")).toBeNull();
    expect(await readHealth(ctx({ fetch: fakeFetch({ "GET /api/health": { hello: "some other service" } }) }), "http://x")).toBeNull();
  });
});

describe("the command line", () => {
  it("prints help, the version and clear errors with the right exit codes", async () => {
    let c = ctx();
    expect(await main(["help"], c)).toBe(0);
    expect(c.lines.join("\n")).toBe(HELP.trimEnd());
    c = ctx();
    expect(await main(["--version"], c, "1.2.3")).toBe(0);
    expect(c.lines).toEqual(["1.2.3"]);
    c = ctx();
    expect(await main([], c)).toBe(2); // no command: help, but not a success
    c = ctx();
    expect(await main(["frobnicate"], c)).toBe(2);
    expect(c.errors[0]).toBe('Unknown command "frobnicate".');
    c = ctx();
    expect(await main(["start", "--port", "x"], c)).toBe(2);
    expect(c.errors[0]).toContain("not a valid port");
  });
});

describe("buddy backup", () => {
  it("makes a checked copy of the database when Buddy is stopped, and says where", async () => {
    const data = temp("data");
    openDatabase(join(data, "buddy.db")).close();
    const c = ctx();
    expect(await backup(c, settings(data))).toBe(0);
    const [b] = listBackups(data);
    expect(c.lines[0]).toContain(b!.path);
    expect(inspectDatabaseFile(b!.path).ok).toBe(true);
  });

  it("asks a running Buddy to do it instead (so it never touches a database in use)", async () => {
    const calls: string[] = [];
    const c = ctx({ fetch: fakeFetch({ ...HEALTH, "POST /api/storage/backups": { name: "b.db", path: "C:/data/backups/data/b.db", sizeBytes: 2048 } }, calls) });
    expect(await backup(c, settings(temp("none")))).toBe(0);
    expect(calls).toEqual(["GET /api/health", "POST /api/storage/backups"]);
    expect(c.lines[0]).toBe("Backup saved: C:/data/backups/data/b.db (2.0 KB)");
  });

  it("reports a running Buddy's failure, and a missing database, without pretending", async () => {
    let c = ctx({ fetch: fakeFetch({ ...HEALTH, "POST /api/storage/backups": 500 }) });
    expect(await backup(c, settings(temp("x")))).toBe(1);
    expect(c.errors[0]).toMatch(/couldn't make the backup \(HTTP 500\)/);
    c = ctx();
    expect(await backup(c, settings(temp("empty")))).toBe(1);
    expect(c.errors[0]).toMatch(/no Buddy database at .*Nothing to back up/);
  });
});

describe("buddy restore", () => {
  let data: string;
  let good: string;
  beforeEach(() => {
    data = temp("data");
    const db = openDatabase(join(data, "buddy.db"));
    db.db.run(`insert into projects (id, name, root_path, created_at, updated_at) values ('p1','one','/one',1,1)` as never);
    db.close();
    good = join(temp("bk"), "good.db");
    copyFileSync(join(data, "buddy.db"), good);
    const later = openDatabase(join(data, "buddy.db"));
    later.db.run(`insert into projects (id, name, root_path, created_at, updated_at) values ('p2','two','/two',2,2)` as never);
    later.close();
  });
  const projects = () => {
    const db = openDatabase(join(data, "buddy.db"));
    const ids = db.db.all<{ id: string }>(`select id from projects order by id` as never).map((r) => r.id);
    db.close();
    return ids;
  };

  it("asks first, and does nothing if the answer is no", async () => {
    const c = ctx({ answer: false });
    expect(await restore(c, settings(data), good, false)).toBe(1);
    expect(c.asked).toEqual(["Restore it?"]);
    expect(c.lines.at(-1)).toBe("Nothing was changed.");
    expect(projects()).toEqual(["p1", "p2"]);
  });

  it("restores on yes, keeps the replaced database, and says how to carry on", async () => {
    const c = ctx({ answer: true });
    expect(await restore(c, settings(data), good, false)).toBe(0);
    expect(projects()).toEqual(["p1"]);
    const kept = readdirSync(data).filter((f) => f.includes(".before-restore-"));
    expect(kept).toHaveLength(1);
    expect(inspectDatabaseFile(join(data, kept[0]!)).counts).toMatchObject({ projects: 2 });
    expect(c.lines.join("\n")).toMatch(/Restored\. The database it replaced is at/);
    expect(c.lines.at(-1)).toBe("Start Buddy again with `buddy start`.");
  });

  it("--yes skips the question", async () => {
    const c = ctx();
    expect(await restore(c, settings(data), good, true)).toBe(0);
    expect(c.asked).toEqual([]);
    expect(projects()).toEqual(["p1"]);
  });

  it("refuses while Buddy is running, and touches nothing", async () => {
    const c = ctx({ fetch: fakeFetch(HEALTH), answer: true });
    expect(await restore(c, settings(data), good, true)).toBe(1);
    expect(c.errors[0]).toMatch(/Buddy is running at .*Stop it first/);
    expect(projects()).toEqual(["p1", "p2"]);
  });

  it("refuses a file that is not a usable backup, with the reason", async () => {
    const junk = join(temp("junk"), "junk.db");
    writeFileSync(junk, "not a database ".repeat(200));
    let c = ctx({ answer: true });
    expect(await restore(c, settings(data), junk, true)).toBe(1);
    expect(c.errors[0]).toMatch(/Can't restore .*junk\.db/);
    c = ctx({ answer: true });
    expect(await restore(c, settings(data), join(data, "missing.db"), true)).toBe(1);
    expect(c.errors[0]).toContain("That file does not exist.");
    expect(projects()).toEqual(["p1", "p2"]);
  });

  it("with no file named, says so and lists recent backups", async () => {
    const live = openDatabase(join(data, "buddy.db"));
    await (await import("@buddy/database")).createBackup(live, data, new Date("2026-10-30T10:00:00Z"));
    live.close();
    const c = ctx();
    expect(await restore(c, settings(data), undefined, false)).toBe(2);
    expect(c.errors[0]).toBe("Say which backup to restore: buddy restore <file>");
    expect(c.errors.join("\n")).toMatch(/Recent backups:[\s\S]*buddy-2026-10-30T10-00-00-000\.db/);
  });
});

describe("buddy start", () => {
  const deps = (over: Partial<StartDeps> = {}): StartDeps & { opened: string[]; ran: NodeJS.ProcessEnv[] } => {
    const d = {
      opened: [] as string[],
      ran: [] as NodeJS.ProcessEnv[],
      runServer: async (env: NodeJS.ProcessEnv) => {
        d.ran.push(env);
        return 0;
      },
      openBrowser: (url: string) => void d.opened.push(url),
      waitUntilUp: async () => true,
      ...over,
    };
    return d;
  };

  it("just opens Buddy when it is already running, instead of starting a second one", async () => {
    const d = deps();
    const c = ctx({ fetch: fakeFetch(HEALTH) });
    expect(await start(c, settings(temp("d"), 4000), false, d)).toBe(0);
    expect(d.ran).toEqual([]);
    expect(d.opened).toEqual(["http://127.0.0.1:4000"]);
    expect(c.lines[0]).toBe("Buddy 0.0.0 is already running at http://127.0.0.1:4000.");
  });

  it("starts the server with the chosen port and folder, and opens the browser once it answers", async () => {
    const data = temp("d");
    const d = deps();
    const c = ctx({ env: { KEEP: "yes" } });
    expect(await start(c, settings(data, 4001), false, d)).toBe(0);
    await new Promise((r) => setTimeout(r, 10));
    expect(d.ran[0]).toMatchObject({ BUDDY_PORT: "4001", BUDDY_DATA_DIR: data, KEEP: "yes" });
    expect(d.opened).toEqual(["http://127.0.0.1:4001"]);
    expect(c.lines.join("\n")).toContain(`Starting Buddy at http://127.0.0.1:4001 (data in ${data})`);
  });

  it("does not open a browser with --no-open, or when the server never came up", async () => {
    let d = deps();
    await start(ctx(), settings(temp("a"), 4002), true, d);
    await new Promise((r) => setTimeout(r, 10));
    expect(d.opened).toEqual([]);

    d = deps({ waitUntilUp: async () => false });
    await start(ctx(), settings(temp("b"), 4003), false, d);
    await new Promise((r) => setTimeout(r, 10));
    expect(d.opened).toEqual([]);
  });

  it("passes on the server's failure and hints at the usual cause", async () => {
    const c = ctx();
    expect(await start(c, settings(temp("c"), 4004), true, deps({ runServer: async () => 1 }))).toBe(1);
    expect(c.errors[0]).toMatch(/Buddy stopped with an error \(exit code 1\).*port 4004/);
  });
});

describe("buddy doctor", () => {
  const sources = (dir: string) => {
    mkdirSync(join(dir, "src"), { recursive: true });
    const s = { webIndex: join(dir, "src", "index.html"), hook: join(dir, "src", "hook.mjs"), mcp: join(dir, "src", "mcp.mjs") };
    writeFileSync(s.webIndex, "<html>");
    writeFileSync(s.hook, "hook v1");
    writeFileSync(s.mcp, "mcp v1");
    return s;
  };
  const deps = (s: ReturnType<typeof sources>, over: Partial<DoctorDeps> = {}): DoctorDeps => ({
    runCommand: async (cmd) => (cmd === "git" ? "git version 2.50.0" : null),
    nodeVersion: "24.11.0",
    sources: s,
    ...over,
  });
  const byName = (checks: Awaited<ReturnType<typeof diagnose>>, name: string) => checks.find((c) => c.name === name)!;

  it("on a fresh machine: calls the missing things 'not yet', not failures", async () => {
    const checks = await diagnose(ctx(), settings(join(temp("x"), "nope")), deps(sources(temp("s"))));
    expect(byName(checks, "Data folder").status).toBe("info");
    expect(byName(checks, "Database").status).toBe("info");
    expect(byName(checks, "Buddy service").status).toBe("warn");
    expect(byName(checks, "Buddy service").fix).toMatch(/buddy start/);
    expect(byName(checks, "Claude Code").status).toBe("info"); // agents are optional
    expect(checks.some((c) => c.status === "fail")).toBe(false);
  });

  it("fails an old Node and a damaged database, and says what to do", async () => {
    const data = temp("data");
    writeFileSync(join(data, "buddy.db"), "garbage ".repeat(300));
    const checks = await diagnose(ctx(), settings(data), deps(sources(temp("s")), { nodeVersion: "20.1.0" }));
    expect(byName(checks, "Node.js")).toMatchObject({ status: "fail", fix: "Install a current Node.js LTS." });
    expect(byName(checks, "Database")).toMatchObject({ status: "fail", fix: expect.stringMatching(/buddy restore/) });
  });

  it("describes a healthy install: database counts, backups, agent files in sync, running service, per-project connections", async () => {
    const data = temp("data");
    const s = sources(temp("s"));
    const db = openDatabase(join(data, "buddy.db"));
    await (await import("@buddy/database")).createBackup(db, data);
    db.close();
    mkdirSync(join(data, "bin"));
    copyFileSync(s.hook, join(data, "bin", "buddy-hook.mjs"));
    copyFileSync(s.mcp, join(data, "bin", "buddy-mcp.mjs"));
    const fetchApi = fakeFetch({
      ...HEALTH,
      "GET /api/projects": [{ id: "p1", name: "shop" }],
      "GET /api/projects/p1/integrations/claude": { installed: true, overall: "connected" },
      "GET /api/projects/p1/integrations/codex": { installed: false, overall: "not_connected" },
    });
    const checks = await diagnose(ctx({ fetch: fetchApi }), settings(data), deps(s, { runCommand: async (cmd) => (cmd === "git" ? "git version 2.50.0" : "9.9.9") }));
    expect(byName(checks, "Database")).toMatchObject({ status: "ok", detail: expect.stringMatching(/0 project\(s\)/) });
    expect(byName(checks, "Backups").status).toBe("ok");
    expect(byName(checks, "Agent files").status).toBe("ok");
    expect(byName(checks, "Buddy service")).toMatchObject({ status: "ok", detail: expect.stringContaining("version 0.0.0") });
    expect(byName(checks, "Project shop").detail).toBe("claude: connected · codex: not installed");
    expect(byName(checks, "Claude Code").status).toBe("ok");
  });

  it("notices agent files that are out of date or an MCP bundle that was never built", async () => {
    const data = temp("data");
    const s = sources(temp("s"));
    mkdirSync(join(data, "bin"));
    writeFileSync(join(data, "bin", "buddy-hook.mjs"), "hook v0 (old)");
    writeFileSync(join(data, "bin", "buddy-mcp.mjs"), "mcp v1");
    expect(byName(await diagnose(ctx(), settings(data), deps(s)), "Agent files")).toMatchObject({ status: "warn", fix: expect.stringMatching(/Restart Buddy/) });

    rmSync(s.mcp);
    const built = await diagnose(ctx(), settings(data), deps(s));
    expect(byName(built, "MCP bundle")).toMatchObject({ status: "info", fix: "Run `pnpm build`." });
  });

  it("prints a summary and exits non-zero only when something failed", async () => {
    const s = sources(temp("s"));
    let c = ctx();
    expect(await doctor(c, settings(join(temp("x"), "nope")), deps(s))).toBe(0);
    expect(c.lines.at(-1)).toMatch(/No problems; \d+ thing\(s\) worth a look\./);
    expect(c.lines.join("\n")).toContain("→ Start it with `buddy start`");
    c = ctx();
    expect(await doctor(c, settings(join(temp("y"), "nope")), deps(s, { nodeVersion: "18.0.0" }))).toBe(1);
    expect(c.lines.at(-1)).toBe("\n1 problem(s) found.");
  });

  it("never shows the model provider's API key, and a backup never contains it", async () => {
    const data = temp("data");
    const secret = "sk-cli-test-SECRET-0123456789";
    openDatabase(join(data, "buddy.db")).close();
    mkdirSync(join(data, "secrets"));
    writeFileSync(join(data, "secrets", "model-api-key"), secret);
    const c = ctx();
    await doctor(c, settings(data), deps(sources(temp("s"))));
    expect([...c.lines, ...c.errors].join("\n")).not.toContain(secret);

    const b = ctx();
    expect(await backup(b, settings(data))).toBe(0);
    for (const entry of listBackups(data)) expect(readFileSync(entry.path).includes(Buffer.from(secret)), entry.name).toBe(false);
    expect(readdirSync(join(data, "backups"), { recursive: true }).some((f) => String(f).includes("model-api-key"))).toBe(false);
  });

  it("does not leave anything behind in the data folder", async () => {
    const data = temp("data");
    await diagnose(ctx(), settings(data), deps(sources(temp("s"))));
    expect(existsSync(data) ? readdirSync(data) : []).toEqual([]);
  });
});

// The real command, as a service manager or `kill` would stop it. Windows has no catchable SIGTERM (a kill there ends
// only the one process, which is why the browser tests use `taskkill /T`), so this runs on Linux and macOS.
describe.skipIf(process.platform === "win32")("buddy start, as a real process", () => {
  it("stops the server too when it is sent SIGTERM", { timeout: 90_000 }, async () => {
    const { spawn } = await import("node:child_process");
    const { createServer } = await import("node:net");
    const { fileURLToPath } = await import("node:url");
    const port = await new Promise<number>((ok) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const p = (s.address() as { port: number }).port;
        s.close(() => ok(p));
      });
    });
    const bin = fileURLToPath(new URL("../bin/buddy.mjs", import.meta.url));
    const child = spawn(process.execPath, [bin, "start", "--no-open", "--port", String(port), "--data-dir", join(temp("start"), "buddy")], { stdio: "ignore" });
    const up = async () => fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false);
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    try {
      const deadline = Date.now() + 60_000;
      while (!(await up())) {
        if (Date.now() > deadline || child.exitCode !== null) throw new Error("buddy start did not come up");
        await new Promise((r) => setTimeout(r, 200));
      }
      child.kill("SIGTERM");
      await exited;
      const gone = Date.now() + 10_000;
      while ((await up()) && Date.now() < gone) await new Promise((r) => setTimeout(r, 200));
      expect(await up()).toBe(false);
    } finally {
      child.kill("SIGKILL");
    }
  });
});
