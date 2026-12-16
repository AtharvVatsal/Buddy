import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionDetailSchema, SessionListSchema } from "@buddy/shared";
import fixture from "../../../packages/hook/test/fixtures/claude-code-2.1.316.json";
import { createTestApp, TEST_PORT, TEST_TOKEN, writeFiles, type TestApp } from "./helpers";

const HOOK = fileURLToPath(new URL("../../../packages/hook/buddy-hook.mjs", import.meta.url));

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

let t: TestApp;
let port: number;
let projectDir: string;
let projectId: string;
let dataDir: string;

beforeEach(async () => {
  port = await freePort();
  t = await createTestApp({ port, trustedPorts: [TEST_PORT] });
  await t.app.listen({ host: "127.0.0.1", port });

  projectDir = join(t.workDir, "demo");
  mkdirSync(projectDir, { recursive: true });
  writeFiles(projectDir, { "src/calc.js": "x\n" });
  projectId = (await t.call({ method: "POST", url: "/api/projects", payload: { path: projectDir } })).json().id;

  dataDir = realpathSync.native(mkdtempSync(join(tmpdir(), "buddy-hook-data-")));
  writeFileSync(join(dataDir, "agent-token"), TEST_TOKEN);
});
afterEach(async () => {
  rmSync(dataDir, { recursive: true, force: true });
  await t.close();
});

/** The captured Claude Code payloads, re-pointed at the real temp project. */
function payloads(): Record<string, any>[] {
  // The capture was made on Windows. Re-point the folder and turn the backslashes in the rest of each path into this
  // platform's separator: on Linux and macOS ".../demo\notes.txt" names a file next to the project, not in it.
  const swapPath = (v: string): string =>
    v
      .split(fixture.fakeCwd)
      .map((part, i) => (i === 0 ? part : projectDir + part.replace(/^[^\s"']*/, (rest) => rest.split("\\").join(sep))))
      .join("");
  const swap = (v: any): any =>
    typeof v === "string" ? swapPath(v) : Array.isArray(v) ? v.map(swap) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v;
  const all = (fixture.payloads as Record<string, any>[]).map(swap);
  // The capture lists the Edit last (it came from a different run); in a real session it happens before Stop/SessionEnd.
  const edit = all.pop()!;
  const stop = all.findIndex((p) => p.hook_event_name === "Stop");
  return [...all.slice(0, stop), edit, ...all.slice(stop)];
}

/** Runs the hook exactly as Claude Code would: a child process with the event on stdin. */
function runHook(payload: unknown, env: Record<string, string> = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK, String((payload as any)?.hook_event_name ?? "")], {
      env: { ...process.env, BUDDY_DATA_DIR: dataDir, BUDDY_PORT: String(port), ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(typeof payload === "string" ? payload : JSON.stringify(payload));
  });
}

const sessions = async () => SessionListSchema.parse((await t.call(`/api/projects/${projectId}/sessions`)).json()).sessions;

// Each test starts many real Node processes; under a loaded machine that takes far longer than the 5 s default.
describe("real hook process → real Buddy", { timeout: 60_000 }, () => {
  it("turns a captured Claude Code session into a correct, privacy-safe session record", async () => {
    // every event Claude Code actually emitted, in order, including the ones Buddy ignores
    await t.call({ method: "PATCH", url: `/api/projects/${projectId}`, payload: { description: "A calculator demo." } });
    for (const p of payloads()) {
      const r = await runHook(p);
      expect(r.code, p.hook_event_name).toBe(0);
      expect(r.stderr, p.hook_event_name).toBe("");
      if (p.hook_event_name !== "SessionStart") {
        expect(r.stdout, p.hook_event_name).toBe("");
        continue;
      }
      // session start: exactly one JSON object carrying the briefing, in the shape Claude Code reads as context
      const printed = JSON.parse(r.stdout);
      expect(Object.keys(printed)).toEqual(["hookSpecificOutput"]);
      expect(printed.hookSpecificOutput.hookEventName).toBe("SessionStart");
      expect(printed.hookSpecificOutput.additionalContext).toContain("A calculator demo.");
      expect(r.stdout).not.toMatch(/SENTINEL|sk-live|Please fix the bug/);
    }

    const [s] = await sessions();
    expect(await sessions()).toHaveLength(1);
    expect(s).toMatchObject({
      agent: "claude-code",
      state: "ended",
      counts: {
        toolCalls: 7, // 3 shell (1 ok, 2 failed) + failed Read + Write + Glob + Edit
        filesRead: 0, // the one Read failed, so it does not count
        filesChanged: 2, // notes.txt (Write) and src/calc.js (Edit)
        commands: 3,
        failures: 3, // exit 3, missing file, exit 128
        testsRun: 0,
      },
      lastTest: null,
      touchedSensitive: false,
    });

    const detail = SessionDetailSchema.parse((await t.call(`/api/projects/${projectId}/sessions/${s!.id}`)).json());
    const shell = detail.events.filter((e) => e.tool?.kind === "shell");
    expect(shell.map((e) => [e.tool!.command!.category, e.tool!.ok, e.tool!.command!.exitCode])).toEqual([
      ["run", true, 0], // success: exit code 0 is implied
      ["run", false, 3],
      ["git", false, 128],
    ]);
    expect(detail.events.filter((e) => e.tool?.path).map((e) => e.tool!.path).sort()).toEqual(["nope.txt", "notes.txt", "src/calc.js"]);

    // nothing sensitive from the capture is anywhere in what Buddy kept
    const stored = JSON.stringify([detail, await sessions()]);
    for (const needle of ["SENTINEL", "sk-live", "Please fix the bug", "console.log", "process.exit", "git status"]) expect(stored, needle).not.toContain(needle);
  });

  it("does not disturb the agent when Buddy is not running, and catches up when it is", async () => {
    const all = payloads();
    // phase 1: Buddy "down" (wrong port) — every invocation must still exit 0 silently
    for (const p of all.slice(0, 8)) {
      const r = await runHook(p, { BUDDY_PORT: String(await freePort()) });
      expect([r.code, r.stdout, r.stderr]).toEqual([0, "", ""]);
    }
    expect(await sessions()).toEqual([]);

    // phase 2: Buddy is back — the next *recorded* event delivers it and drains what was kept
    const next = await runHook(all.find((p, i) => i >= 8 && p.hook_event_name === "PostToolUseFailure")!);
    expect(next.code).toBe(0);
    const [s] = await sessions();
    expect(s).toBeDefined();
    expect(s!.counts.toolCalls).toBeGreaterThanOrEqual(3); // the tool calls recorded while Buddy was down arrived
    expect(s!.startedAt <= s!.lastEventAt).toBe(true);
  });

  it("ignores sessions in folders that are not Buddy projects", async () => {
    const elsewhere = join(t.workDir, "not-a-project");
    mkdirSync(elsewhere);
    for (const p of payloads()) await runHook({ ...p, cwd: elsewhere });
    expect(await sessions()).toEqual([]);
  });

  it("works with no stdin at all and with a hostile payload", async () => {
    expect((await runHook("")).code).toBe(0);
    expect((await runHook("\u0000\u0001 not json")).code).toBe(0);
    const huge = { ...payloads()[3]!, tool_response: { content: "x".repeat(5_000_000) } };
    expect((await runHook(huge)).code).toBe(0);
    expect((await sessions())[0]!.counts.toolCalls).toBe(1); // the huge one was still recorded (its content ignored)
  });
});
