import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { categorizeCommand, check, defaultDataDir, drainSpool, main, normalize, parseArgs, parseExitCode, relativeInside, send, spool, toolKind } from "../buddy-hook.mjs";
import fixture from "./fixtures/claude-code-2.1.316.json";

const HOOK = fileURLToPath(new URL("../buddy-hook.mjs", import.meta.url));
const TOKEN = "c".repeat(64);
const payloads = fixture.payloads as Record<string, any>[];
const NOW = 1_800_000_000_000;

describe("normalising real Claude Code 2.1.316 payloads", () => {
  const events = payloads.map((p) => ({ in: p, out: normalize(p, NOW, path.win32) as any }));
  const describeOf = (e: any) => (e ? [e.kind, e.tool?.name, e.tool?.kind, e.tool?.ok, e.tool?.path, e.tool?.command?.category, e.tool?.command?.exitCode].filter((x) => x !== undefined) : null);

  it("records exactly the events Buddy cares about and nothing else", () => {
    const recorded = events.filter((e) => e.out).map((e) => e.in.hook_event_name + (e.in.tool_name ? `:${e.in.tool_name}` : ""));
    expect(recorded).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "PostToolUse:PowerShell",
      "PostToolUseFailure:PowerShell",
      "PostToolUseFailure:Read",
      "PostToolUse:Write",
      "PostToolUse:Glob",
      "PostToolUseFailure:PowerShell",
      "Stop",
      "SessionEnd",
      "PostToolUse:Edit",
    ]);
    // PreToolUse and PostToolBatch carry nothing new, so they are not recorded (and need not be subscribed to)
    for (const e of events.filter((x) => ["PreToolUse", "PostToolBatch"].includes(x.in.hook_event_name))) expect(e.out).toBeNull();
  });

  it("maps each event to the right record", () => {
    const by = (name: string, tool?: string, nth = 0) => events.filter((e) => e.in.hook_event_name === name && (!tool || e.in.tool_name === tool))[nth]!.out;
    expect(by("SessionStart")).toMatchObject({ kind: "session_start", source: "startup", agent: "claude-code", sessionId: fixture.session, cwd: fixture.fakeCwd, at: NOW });
    expect(by("UserPromptSubmit").kind).toBe("turn_start");
    expect(by("Stop").kind).toBe("turn_end");
    expect(by("SessionEnd")).toMatchObject({ kind: "session_end", reason: "other" });

    expect(by("PostToolUse", "PowerShell").tool).toMatchObject({ name: "PowerShell", kind: "shell", ok: true, interrupted: false, durationMs: expect.any(Number), command: { category: "run", exitCode: null } });
    expect(by("PostToolUseFailure", "PowerShell", 0).tool).toMatchObject({ ok: false, command: { category: "run", exitCode: 3 } });
    expect(by("PostToolUseFailure", "PowerShell", 1).tool).toMatchObject({ ok: false, command: { category: "git", exitCode: 128 } });
    expect(by("PostToolUseFailure", "Read").tool).toMatchObject({ kind: "read", ok: false, path: "nope.txt" });
    expect(by("PostToolUse", "Write").tool).toMatchObject({ kind: "write", ok: true, path: "notes.txt" });
    expect(by("PostToolUse", "Edit").tool).toMatchObject({ kind: "edit", ok: true, path: "src/calc.js" });
    expect(by("PostToolUse", "Glob").tool).toMatchObject({ kind: "search", ok: true });
    expect(by("PostToolUse", "Glob").tool.path).toBeUndefined();
  });

  it("never lets prompts, messages, commands, output, file contents or the environment through", () => {
    const out = JSON.stringify(events.map((e) => e.out).filter(Boolean));
    for (const needle of ["SENTINEL", "sk-live", "Please fix the bug", "console.log", "process.exit", "git status", "old_string", "structuredPatch", "transcript", ".claude", "toolu_", "stdout", "MESSAGING"]) {
      expect(out, needle).not.toContain(needle);
    }
    // the only absolute path that may appear is the working folder, which the server uses to find the project and discards
    const absolute = out.match(/[A-Za-z]:\\\\[^"]*/g) ?? [];
    expect([...new Set(absolute)]).toEqual([fixture.fakeCwd.replaceAll("\\", "\\\\")]);
  });

  it("only ever emits the allowed fields", () => {
    const allowedTop = ["id", "agent", "sessionId", "kind", "at", "cwd", "source", "reason", "tool"];
    const allowedTool = ["name", "kind", "ok", "interrupted", "durationMs", "path", "command"];
    for (const e of events.map((x) => x.out).filter(Boolean)) {
      expect(Object.keys(e).every((k) => allowedTop.includes(k)), Object.keys(e).join()).toBe(true);
      if (e.tool) {
        expect(Object.keys(e.tool).every((k) => allowedTool.includes(k)), Object.keys(e.tool).join()).toBe(true);
        if (e.tool.command) expect(Object.keys(e.tool.command).sort()).toEqual(["category", "exitCode"]);
      }
    }
  });

  it("gives each event a fresh id", () => {
    const ids = events.map((e) => e.out?.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id: string) => /^[0-9a-f-]{36}$/.test(id))).toBe(true);
  });

  it("ignores payloads it cannot use", () => {
    for (const bad of [null, undefined, "str", 42, [], {}, { hook_event_name: "Stop" }, { hook_event_name: "Stop", session_id: "has spaces", cwd: "/x" }, { hook_event_name: "Stop", session_id: "s", cwd: "" }, { hook_event_name: "Nope", session_id: "s", cwd: "/x" }]) {
      expect(normalize(bad as any, NOW), JSON.stringify(bad)).toBeNull();
    }
  });

  it("tolerates odd tool payloads: no input, no name, weird durations, other shells", () => {
    const base = { session_id: "s", cwd: "/work/p", hook_event_name: "PostToolUse" };
    expect(normalize({ ...base, tool_name: "Read" }, NOW)!.tool).toMatchObject({ name: "Read", kind: "read" });
    expect(normalize({ ...base, tool_name: "bad name!" }, NOW)!.tool).toMatchObject({ name: "unknown", kind: "other" });
    expect(normalize({ ...base, tool_name: "Bash", tool_input: { command: "pnpm test" } }, NOW)!.tool).toMatchObject({ kind: "shell", command: { category: "test", exitCode: null } });
    expect(normalize({ ...base, tool_name: "Bash", tool_input: { command: 123 } }, NOW)!.tool.command).toEqual({ category: "other", exitCode: null });
    expect(normalize({ ...base, tool_name: "Read", duration_ms: -5 }, NOW)!.tool.durationMs).toBeUndefined();
    expect(normalize({ ...base, tool_name: "Read", duration_ms: 1e12 }, NOW)!.tool.durationMs).toBe(86_400_000);
    expect(normalize({ ...base, hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: "x" }, error: "Exit code 2\nboom", is_interrupt: true }, NOW)!.tool).toMatchObject({ ok: false, interrupted: true, command: { exitCode: 2 } });
    expect(normalize({ ...base, tool_name: "mcp__buddy__buddy_get_context" }, NOW)!.tool).toMatchObject({ name: "mcp__buddy__buddy_get_context", kind: "other" });
  });
});

describe("toolKind", () => {
  it.each([
    ["Read", "read"], ["Write", "write"], ["Edit", "edit"], ["MultiEdit", "edit"], ["NotebookEdit", "edit"], ["Grep", "search"], ["Glob", "search"], ["WebSearch", "search"],
    ["Bash", "shell"], ["PowerShell", "shell"], ["Task", "other"], ["mcp__x__y", "other"], [undefined, "other"], [42, "other"],
  ])("%s → %s", (name, kind) => expect(toolKind(name)).toBe(kind));
});

describe("categorizeCommand (a heuristic, tested as one)", () => {
  const table: Record<string, string[]> = {
    test: [
      "pnpm test", "npm test", "npm run test:unit", "yarn test --watch=false", "pnpm run test", "npx vitest run", "pnpm exec vitest", "vitest", "pytest -q", "python -m pytest tests/", "python3 -m unittest",
      "go test ./...", "cargo test", "dotnet test", "mvn -q test", "./gradlew test", "gradle test", "node --test", "node test.js", "python tests/test_app.py", "deno test", "bun test", "make test",
      "cd app && pnpm test", "pnpm test | tee out.txt", "FOO=1 npx jest", "sudo pnpm test", "& node test.js", "$env:CI = 1; pnpm test", "npx playwright test", "rspec spec/",
    ],
    git: ["git status", "git commit -m \"run pnpm test\"", "git.exe log --oneline", "cd x; git diff", "git"],
    build: ["pnpm build", "npm run build", "tsc -p .", "npx tsc", "vite build", "cargo build", "go build ./...", "dotnet build", "make", "mvn package", "webpack --mode production"],
    lint: ["eslint .", "npx prettier --check .", "ruff check .", "pnpm lint", "pnpm run typecheck", "tsc --noEmit", "mypy src", "cargo clippy", "black ."],
    install: ["npm install", "pnpm add zod", "pnpm install --frozen-lockfile", "pip install -r requirements.txt", "python -m pip install x", "cargo add serde", "go get example.com/x", "brew install jq", "uv add requests"],
    run: ["node server.js", "python app.py", "npm run dev", "pnpm start", "npx tsx script.ts", "node -e \"console.log(1)\"", "deno run main.ts", "java -jar app.jar"],
    other: ["ls", "dir", "Get-ChildItem -Recurse", "echo 'run vitest'", "cat package.json", "cd src", "rm -rf dist", "", "   ", "yarn"],
  };
  for (const [category, commands] of Object.entries(table)) {
    it.each(commands)(`${category}: %s`, (command) => expect(categorizeCommand(command)).toBe(category));
  }

  it("treats non-strings as other, and bounds very long input", () => {
    for (const v of [undefined, null, 123, {}, []]) expect(categorizeCommand(v)).toBe("other");
    expect(categorizeCommand(`echo ${"x".repeat(1_000_000)} && pnpm test`)).toBe("other"); // beyond the inspected prefix
  });

  it("picks the most informative part of a compound command", () => {
    expect(categorizeCommand("cd app && pnpm install && pnpm build && pnpm test")).toBe("test");
    expect(categorizeCommand("pnpm build; git status")).toBe("build");
    expect(categorizeCommand("git status; ls")).toBe("git");
    expect(categorizeCommand("git push && pnpm build")).toBe("build"); // the more informative part wins
  });
});

describe("relativeInside", () => {
  it("uses Windows rules for Windows paths (case-insensitive, drives, backslashes)", () => {
    const w = path.win32;
    const cwd = "C:\\work\\demo";
    expect(relativeInside(cwd, "C:\\work\\demo\\src\\a.ts", w)).toBe("src/a.ts");
    expect(relativeInside(cwd, "c:\\WORK\\Demo\\src\\a.ts", w)).toBe("src/a.ts");
    expect(relativeInside(cwd, "src\\a.ts", w)).toBe("src/a.ts");
    for (const outside of ["C:\\work\\demo-other\\x.ts", "C:\\work\\x.ts", "D:\\work\\demo\\x.ts", "..\\x.ts", "C:\\work\\demo", "C:\\work\\demo\\..\\x"]) {
      expect(relativeInside(cwd, outside, w), outside).toBeUndefined();
    }
  });

  it("uses POSIX rules for POSIX paths", () => {
    const p = path.posix;
    expect(relativeInside("/work/demo", "/work/demo/src/a.ts", p)).toBe("src/a.ts");
    expect(relativeInside("/work/demo", "src/a.ts", p)).toBe("src/a.ts");
    for (const outside of ["/work/demo-other/a.ts", "/work/a.ts", "../a.ts", "/work/demo", "/work/demo/../a.ts", "/etc/passwd"]) {
      expect(relativeInside("/work/demo", outside, p), outside).toBeUndefined();
    }
    expect(relativeInside("/work/demo", "/WORK/demo/a.ts", p)).toBeUndefined(); // POSIX is case-sensitive
  });

  it("rejects non-strings, empties and NUL bytes", () => {
    for (const bad of [undefined, null, 5, "", "a\0b"]) expect(relativeInside("/w", bad, path.posix)).toBeUndefined();
    expect(relativeInside("", "/w/a", path.posix)).toBeUndefined();
  });
});

describe("parseExitCode", () => {
  it.each([
    ["Exit code 3\nsome output", 3], ["Exit code 128\nfatal: not a git repository", 128], ["Exit code -1", -1], ["Exit code 0", 0],
    ["File does not exist.", null], ["exit code 3", null], ["The command failed with Exit code 3", null], ["", null], [undefined, null], [42, null], ["Exit code 123456", null],
  ])("%j → %s", (error, expected) => expect(parseExitCode(error)).toBe(expected));
});

describe("data folder default", () => {
  it("is stable for each platform", () => {
    expect(defaultDataDir("win32", { APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "C:\\Users\\a")).toBe(path.join("C:\\Users\\a\\AppData\\Roaming", "Buddy"));
    expect(defaultDataDir("darwin", {}, "/Users/a")).toBe(path.join("/Users/a", "Library", "Application Support", "Buddy"));
    expect(defaultDataDir("linux", { XDG_DATA_HOME: "/x" }, "/h")).toBe(path.join("/x", "buddy"));
    expect(defaultDataDir("linux", {}, "/h")).toBe(path.join("/h", ".local", "share", "buddy"));
  });
});

// ---- delivery ---------------------------------------------------------------

interface Fake {
  port: number;
  requests: { auth: string | undefined; events: any[]; status: number | "hang" }[];
  close(): Promise<void>;
}

async function fakeBuddy(respond: (events: any[], attempt: number) => number | "hang"): Promise<Fake> {
  const requests: Fake["requests"] = [];
  const sockets = new Set<import("node:net").Socket>();
  let attempt = 0;
  const server: Server = createServer((req: IncomingMessage, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      const outcome = respond(parsed.events ?? [], attempt++);
      requests.push({ auth: req.headers.authorization, events: parsed.events ?? [], status: outcome });
      if (outcome === "hang") return;
      res.statusCode = outcome;
      res.setHeader("content-type", "application/json");
      res.end(outcome < 300 ? JSON.stringify({ accepted: 1, duplicate: 0, ignored: 0 }) : JSON.stringify({ error: { code: "x", message: "no" } }));
    });
  });
  server.on("connection", (s) => sockets.add(s));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: (server.address() as { port: number }).port,
    requests,
    close: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
  };
}

let dataDir: string;
const cleanup: (() => Promise<void> | void)[] = [];
beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), "buddy-hook-"));
  writeFileSync(path.join(dataDir, "agent-token"), TOKEN);
  cleanup.push(() => rmSync(dataDir, { recursive: true, force: true }));
});
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c();
});

const spoolPath = () => path.join(dataDir, "spool", "events.jsonl");
const spooled = () => (existsSync(spoolPath()) ? readFileSync(spoolPath(), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const stdinOf = (payload: unknown) => Readable.from([typeof payload === "string" ? payload : JSON.stringify(payload)]);
const toolPayload = (extra: Record<string, unknown> = {}) => ({ session_id: "s1", cwd: "/work/p", hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/work/p/a.ts" }, ...extra });

describe("sending", () => {
  it.each([[200, "sent"], [202, "sent"], [400, "drop"], [401, "drop"], [403, "drop"], [404, "drop"], [500, "retry"], [503, "retry"], [429, "retry"], [408, "retry"]] as const)("HTTP %s → %s", async (status, expected) => {
    const buddy = await fakeBuddy(() => status);
    cleanup.push(() => buddy.close());
    expect(await send([{ id: "x" }], { baseUrl: `http://127.0.0.1:${buddy.port}`, token: TOKEN })).toBe(expected);
    expect(buddy.requests[0]!.auth).toBe(`Bearer ${TOKEN}`);
  });

  it("retries later when Buddy is not running, and gives up quickly when it hangs", async () => {
    expect(await send([{}], { baseUrl: "http://127.0.0.1:9", token: TOKEN })).toBe("retry");
    const buddy = await fakeBuddy(() => "hang");
    cleanup.push(() => buddy.close());
    const started = Date.now();
    expect(await send([{}], { baseUrl: `http://127.0.0.1:${buddy.port}`, token: TOKEN })).toBe("retry");
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe("one hook invocation", () => {
  const env = (port: number) => ({ BUDDY_DATA_DIR: dataDir, BUDDY_PORT: String(port) });

  it("delivers a normalised event with the token, and nothing but the allowlisted fields", async () => {
    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    await main({ stdin: stdinOf(toolPayload({ prompt: "SECRET_PROMPT", tool_response: { content: "SECRET_CONTENT" } })), env: env(buddy.port) as any, now: NOW });
    expect(buddy.requests).toHaveLength(1);
    expect(buddy.requests[0]!.auth).toBe(`Bearer ${TOKEN}`);
    expect(buddy.requests[0]!.events[0]).toMatchObject({ kind: "tool", at: NOW, tool: { name: "Read", path: "a.ts" } });
    expect(JSON.stringify(buddy.requests)).not.toContain("SECRET");
    expect(existsSync(spoolPath())).toBe(false);
  });

  it("keeps the event for later when Buddy is down, then delivers it after the next success", async () => {
    await main({ stdin: stdinOf(toolPayload()), env: env(9) as any, now: NOW }); // nothing listens on port 9
    expect(spooled()).toHaveLength(1);

    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    await main({ stdin: stdinOf(toolPayload({ tool_name: "Edit" })), env: env(buddy.port) as any, now: NOW + 1000 });
    const delivered = buddy.requests.flatMap((r) => r.events);
    expect(delivered.map((e) => e.tool.name).sort()).toEqual(["Edit", "Read"]);
    expect(spooled()).toEqual([]);
    expect(existsSync(spoolPath())).toBe(false);
  });

  it("does nothing, and creates nothing, when Buddy has never run on this machine", async () => {
    const empty = mkdtempSync(path.join(tmpdir(), "buddy-never-"));
    cleanup.push(() => rmSync(empty, { recursive: true, force: true }));
    const missing = path.join(empty, "not-created");
    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    await main({ stdin: stdinOf(toolPayload()), env: { BUDDY_DATA_DIR: missing, BUDDY_PORT: String(buddy.port) } as any });
    expect(buddy.requests).toHaveLength(0);
    expect(existsSync(missing)).toBe(false);
  });

  it("does not keep events Buddy refuses (a bad token would never succeed)", async () => {
    const buddy = await fakeBuddy(() => 401);
    cleanup.push(() => buddy.close());
    await main({ stdin: stdinOf(toolPayload()), env: env(buddy.port) as any });
    expect(spooled()).toEqual([]);
  });

  it("ignores garbage, empty input and events it does not record, without throwing or sending", async () => {
    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    for (const input of ["", "not json", "{", "null", "[]", JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s", cwd: "/x" })]) {
      await expect(main({ stdin: stdinOf(input), env: env(buddy.port) as any })).resolves.toBeUndefined();
    }
    expect(buddy.requests).toHaveLength(0);
  });

  it("does not wait forever for stdin", async () => {
    const never = new Readable({ read() {} }); // never ends
    const started = Date.now();
    await main({ stdin: never, env: env(9) as any });
    expect(Date.now() - started).toBeLessThan(4000);
  }, 10_000);

  it("bounds how much it will spool", async () => {
    mkdirSync(path.dirname(spoolPath()), { recursive: true });
    writeFileSync(spoolPath(), "x".repeat(2 * 1024 * 1024 + 10));
    const before = statSync(spoolPath()).size;
    spool(dataDir, [{ id: "late" }]);
    expect(statSync(spoolPath()).size).toBe(before);
  });

  it("counts the events a full spool drops, per agent, so Buddy can say activity went unrecorded", async () => {
    mkdirSync(path.dirname(spoolPath()), { recursive: true });
    writeFileSync(spoolPath(), "x".repeat(2 * 1024 * 1024 + 10));
    spool(dataDir, [{ id: "a", agent: "claude-code", at: 1000 }, { id: "b", agent: "claude-code", at: 2000 }]);
    spool(dataDir, [{ id: "c", agent: "codex", at: 3000 }]);
    spool(dataDir, [{ id: "d", agent: "claude-code", at: 4000 }]);
    const dropped = JSON.parse(readFileSync(path.join(dataDir, "spool", "dropped.json"), "utf8"));
    expect(dropped).toEqual({ "claude-code": { count: 3, firstAt: 1000, lastAt: 4000 }, codex: { count: 1, firstAt: 3000, lastAt: 3000 } });
    // a corrupt count file is started again rather than breaking the hook
    writeFileSync(path.join(dataDir, "spool", "dropped.json"), "{not json");
    spool(dataDir, [{ id: "e", agent: "codex", at: 5000 }]);
    expect(JSON.parse(readFileSync(path.join(dataDir, "spool", "dropped.json"), "utf8"))).toEqual({ codex: { count: 1, firstAt: 5000, lastAt: 5000 } });
  });
});

describe("draining the spool", () => {
  const target = (port: number) => ({ baseUrl: `http://127.0.0.1:${port}`, token: TOKEN });

  it("sends everything in batches and removes the file", async () => {
    spool(dataDir, Array.from({ length: 250 }, (_, i) => ({ id: `e${i}` })));
    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    await drainSpool(dataDir, target(buddy.port));
    expect(buddy.requests.map((r) => r.events.length)).toEqual([100, 100, 50]);
    expect(existsSync(spoolPath())).toBe(false);
  });

  it("puts events back when Buddy is still failing", async () => {
    spool(dataDir, [{ id: "a" }, { id: "b" }]);
    const buddy = await fakeBuddy(() => 500);
    cleanup.push(() => buddy.close());
    await drainSpool(dataDir, target(buddy.port));
    expect(spooled().map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("finds and drops a record Buddy rejects without losing the good ones", async () => {
    spool(dataDir, [{ id: "good1" }, { id: "poison", bad: true }, { id: "good2" }]);
    const buddy = await fakeBuddy((events) => (events.some((e) => e.bad) ? 400 : 200));
    cleanup.push(() => buddy.close());
    await drainSpool(dataDir, target(buddy.port));
    const accepted = buddy.requests.filter((r) => r.status === 200).flatMap((r) => r.events.map((e) => e.id));
    expect(accepted.sort()).toEqual(["good1", "good2"]);
    expect(existsSync(spoolPath())).toBe(false); // the poison record is gone, not retried forever
  });

  it("skips corrupt lines and caps how much one drain sends", async () => {
    mkdirSync(path.dirname(spoolPath()), { recursive: true });
    writeFileSync(spoolPath(), ['{"id":"ok1"}', "{not json", ...Array.from({ length: 600 }, (_, i) => JSON.stringify({ id: `n${i}` }))].join("\n") + "\n");
    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    await drainSpool(dataDir, target(buddy.port));
    const sent = buddy.requests.flatMap((r) => r.events);
    expect(sent.length).toBeLessThanOrEqual(500);
    expect(sent[0]!.id).toBe("ok1");
    expect(spooled().length).toBeGreaterThan(0); // the remainder waits for the next drain
  });

  it("does nothing when there is no spool, and two drains never double-send", async () => {
    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    await drainSpool(dataDir, target(buddy.port));
    expect(buddy.requests).toHaveLength(0);

    spool(dataDir, [{ id: "once" }]);
    await Promise.all([drainSpool(dataDir, target(buddy.port)), drainSpool(dataDir, target(buddy.port))]);
    expect(buddy.requests.flatMap((r) => r.events).filter((e) => e.id === "once")).toHaveLength(1);
  });
});

describe("as a real process", () => {
  const run = (input: string, e: Record<string, string> = {}) => {
    const started = Date.now();
    try {
      const stdout = execFileSync(process.execPath, [HOOK, "PostToolUse"], { input, env: { ...process.env, BUDDY_DATA_DIR: dataDir, BUDDY_PORT: "9", ...e }, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 15_000 });
      return { status: 0, stdout, ms: Date.now() - started };
    } catch (err: any) {
      return { status: err.status as number, stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? ""), ms: Date.now() - started };
    }
  };

  it.each([
    ["a valid event with Buddy down", JSON.stringify(toolPayload())],
    ["garbage", "%%% not json"],
    ["empty input", ""],
    ["an unknown event", JSON.stringify({ hook_event_name: "Whatever", session_id: "s", cwd: "/x" })],
  ])("exits 0 and prints nothing for %s", (_label, input) => {
    const r = run(input);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect((r as any).stderr ?? "").toBe("");
  });

  it("exits 0 and prints nothing when its data folder is unusable", () => {
    // a *file* where the data folder should be (so the token cannot be read and nothing can be created)
    expect(run(JSON.stringify(toolPayload()), { BUDDY_DATA_DIR: HOOK }).status).toBe(0);
  });

  it("is quick when Buddy is down (this is the cost every tool call pays)", () => {
    const times = Array.from({ length: 3 }, () => run(JSON.stringify(toolPayload())).ms);
    console.log(`hook wall time with Buddy down, 3 runs: ${times.join(", ")} ms`);
    expect(Math.min(...times)).toBeLessThan(2000);
  });
});

describe("command-line flags", () => {
  it("parses the event name and flags in any order", () => {
    expect(parseArgs(["PostToolUse"])).toEqual({ event: "PostToolUse", check: false, agent: "claude-code" });
    expect(parseArgs(["--data-dir", "C:/d", "--port", "5000", "Stop"])).toEqual({ event: "Stop", dataDir: "C:/d", port: 5000, check: false, agent: "claude-code" });
    expect(parseArgs(["--check", "--port", "47321"])).toEqual({ check: true, port: 47321, agent: "claude-code" });
    expect(parseArgs(["--unknown", "SessionEnd"])).toMatchObject({ event: "SessionEnd" });
    expect(parseArgs(["--data-dir"])).toEqual({ check: false, agent: "claude-code" }); // a flag without a value is ignored
    expect(parseArgs([])).toEqual({ check: false, agent: "claude-code" });
  });

  it("uses --data-dir and --port ahead of the environment", async () => {
    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    await main({ stdin: stdinOf(toolPayload()), env: { BUDDY_DATA_DIR: "C:/does/not/exist", BUDDY_PORT: "9" } as any, argv: ["PostToolUse", "--data-dir", dataDir, "--port", String(buddy.port)] });
    expect(buddy.requests).toHaveLength(1);
  });

  it("falls back to the default port for a nonsense --port", async () => {
    const out: string[] = [];
    await main({ env: { BUDDY_DATA_DIR: dataDir } as any, argv: ["--check", "--port", "99999"], cwd: "/x", out: (l) => out.push(l) });
    expect(JSON.parse(out[0]!).reason).toBe("not_running"); // 47321, where nothing listens in the test run
  });
});

describe("--check", () => {
  const pingServer = async (respond: (url: string, auth: string | undefined) => { status: number; body?: unknown }) => {
    const requests: { url: string; auth?: string }[] = [];
    const server = createServer((req, res) => {
      requests.push({ url: req.url ?? "", auth: req.headers.authorization });
      const { status, body } = respond(req.url ?? "", req.headers.authorization);
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body ?? {}));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    cleanup.push(() => new Promise<void>((r) => server.close(() => r())));
    return { port: (server.address() as { port: number }).port, requests };
  };
  const runCheck = async (port: number, cwd = "/work/p") => {
    const out: string[] = [];
    await main({ env: {} as any, argv: ["--check", "--data-dir", dataDir, "--port", String(port)], cwd, out: (l) => out.push(l) });
    expect(out).toHaveLength(1);
    return JSON.parse(out[0]!);
  };

  it("confirms the folder is a Buddy project, asking about the right folder with the token", async () => {
    const s = await pingServer(() => ({ status: 200, body: { ok: true, project: { name: "shop" } } }));
    expect(await runCheck(s.port, "/work/shop")).toEqual({ ok: true, project: "shop" });
    expect(s.requests[0]!.auth).toBe(`Bearer ${TOKEN}`);
    expect(decodeURIComponent(s.requests[0]!.url.split("path=")[1]!)).toBe("/work/shop");
  });

  it("says why it failed, in a form the wizard can act on", async () => {
    expect(await runCheck((await pingServer(() => ({ status: 200, body: { ok: true, project: null } }))).port)).toEqual({ ok: false, reason: "not_a_project" });
    expect(await runCheck((await pingServer(() => ({ status: 401 }))).port)).toEqual({ ok: false, reason: "token_rejected" });
    expect(await runCheck((await pingServer(() => ({ status: 500 }))).port)).toEqual({ ok: false, reason: "buddy_error" });
    expect(await runCheck(9)).toEqual({ ok: false, reason: "not_running" });
    rmSync(path.join(dataDir, "agent-token"));
    expect(await check({ dataDir, port: 9, cwd: "/x" })).toEqual({ ok: false, reason: "no_token" });
  });

  it("is the only mode that prints, and records nothing", async () => {
    const s = await pingServer(() => ({ status: 200, body: { ok: true, project: { name: "p" } } }));
    await runCheck(s.port);
    expect(s.requests.every((r) => r.url.startsWith("/api/agent/ping"))).toBe(true);
    expect(existsSync(spoolPath())).toBe(false);
  });
});

describe("a hook that Buddy's own status check set off", () => {
  const ended = { session_id: "s1", cwd: "/work/p", hook_event_name: "SessionEnd", reason: "other" };
  const deliver = async (env: Record<string, string>, payload: unknown = ended, argv: string[] = []) => {
    const buddy = await fakeBuddy(() => 200);
    cleanup.push(() => buddy.close());
    await main({ stdin: stdinOf(payload), env: env as any, argv: ["SessionEnd", "--data-dir", dataDir, "--port", String(buddy.port), ...argv] });
    return buddy.requests.flatMap((r) => r.events);
  };

  it("sends nothing and keeps nothing for later", async () => {
    expect(await deliver({ BUDDY_PROBE: "1" })).toEqual([]);
    await main({ stdin: stdinOf(ended), env: { BUDDY_PROBE: "1" } as any, argv: ["SessionEnd", "--data-dir", dataDir, "--port", "9"] }); // Buddy down
    expect(existsSync(spoolPath())).toBe(false);
  });

  it("is told apart by the marker alone: the same lone SessionEnd without it is recorded", async () => {
    expect(await deliver({})).toMatchObject([{ kind: "session_end", sessionId: "s1" }]);
    for (const other of ["", "0", "true"]) expect(await deliver({ BUDDY_PROBE: other }), other).toHaveLength(1);
  });

  it("doesn't change what is recorded for Codex", async () => {
    expect(await deliver({ BUDDY_PROBE: "1" }, ended, ["--agent", "codex"])).toMatchObject([{ kind: "session_end", agent: "codex" }]);
  });

  it("still answers --check", async () => {
    const out: string[] = [];
    await main({ env: { BUDDY_PROBE: "1" } as any, argv: ["--check", "--data-dir", dataDir, "--port", "9"], cwd: "/x", out: (l) => out.push(l) });
    expect(JSON.parse(out[0]!)).toEqual({ ok: false, reason: "not_running" });
  });
});
