import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AttentionListSchema, type AgentEventInput, type AttentionList } from "@buddy/shared";
import { AttentionService } from "../src/modules/attention/service";
import { createTestApp, git, TEST_TOKEN, waitForAnalysisDone, waitForIndexDone, writeFiles, type TestApp } from "./helpers";

let t: TestApp;
let dir: string;
let id: string;

const DAY = 86_400_000;

beforeEach(async () => {
  t = await createTestApp();
  dir = join(t.workDir, "repo");
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-b", "main");
  git(dir, "config", "user.name", "T");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  writeFiles(dir, {
    "src/greet.ts": "export const greet = (n: string) => n;\n",
    "src/auth/login.ts": "export const login = () => true;\n",
    "src/auth/token.ts": "export const token = () => 'x';\n",
  });
  git(dir, "add", "-A");
  git(dir, "commit", "-m", "init");
  id = (await t.call({ method: "POST", url: "/api/projects", payload: { path: dir } })).json().id;
  await waitForIndexDone(t, id);
  await waitForAnalysisDone(t, id);
});
afterEach(() => t.close());

const attention = async (): Promise<AttentionList> => {
  const res = await t.call(`/api/projects/${id}/attention`);
  expect(res.statusCode, res.body).toBe(200);
  return AttentionListSchema.parse(res.json());
};
const kinds = async () => (await attention()).items.map((i) => i.kind);
const item = async (kind: string) => (await attention()).items.find((i) => i.kind === kind);

const auth = { authorization: `Bearer ${TEST_TOKEN}` };
const record = async (events: AgentEventInput[]) => {
  const res = await t.call({ method: "POST", url: "/api/agent/events", payload: { events }, headers: auth });
  expect(res.statusCode, res.body).toBe(200);
};
const testRun = (sessionId: string, ok: boolean, at = Date.now()): AgentEventInput =>
  ({ id: randomUUID(), agent: "claude-code", sessionId, kind: "tool", at, cwd: dir, tool: { name: "Bash", kind: "shell", ok, interrupted: false, command: { category: "test", exitCode: ok ? 0 : 1 } } }) as AgentEventInput;
const edit = (sessionId: string, path: string, at = Date.now()): AgentEventInput =>
  ({ id: randomUUID(), agent: "claude-code", sessionId, kind: "tool", at, cwd: dir, tool: { name: "Edit", kind: "edit", ok: true, interrupted: false, path } }) as AgentEventInput;
const sessionIdOf = async (external: string) => {
  const list = (await t.call(`/api/projects/${id}/sessions`)).json().sessions as { id: string; lastEventAt: string }[];
  const detail = await Promise.all(list.map(async (s) => ({ s, d: (await t.call(`/api/projects/${id}/sessions/${s.id}`)).json() })));
  return detail.find((x) => JSON.stringify(x.d).includes(external))?.s.id ?? list[0]!.id;
};

describe("the attention list", () => {
  it("is empty for a quiet project, and says nothing was unreadable", async () => {
    expect(await attention()).toEqual({ items: [], unavailable: [], dismissed: [] });
  });

  it("404s for an unknown project", async () => {
    expect((await t.call("/api/projects/nope/attention")).statusCode).toBe(404);
  });

  it("lists notes agents suggested that await review, with links to each", async () => {
    const r = await t.call({ method: "POST", url: `/api/agent/projects/${id}/memories`, payload: { category: "decision", title: "Use tabs", content: "x" }, headers: auth });
    await t.call({ method: "POST", url: `/api/agent/projects/${id}/memories`, payload: { category: "convention", title: "Name files kebab-case", content: "x" }, headers: auth });
    const it1 = await item("unreviewed_notes");
    expect(it1).toMatchObject({ tone: "warn", title: "2 suggested notes await your review", action: { to: "/memory?review=1" } });
    expect(it1!.evidence).toContainEqual({ text: "Use tabs", to: `/memory?m=${r.json().memory.id}` });
    // approving them clears the item
    for (const m of (await t.call(`/api/projects/${id}/memories?verified=false`)).json() as { id: string }[]) await t.call({ method: "PATCH", url: `/api/projects/${id}/memories/${m.id}`, payload: { verified: true } });
    expect(await kinds()).not.toContain("unreviewed_notes");
  });

  it("flags the latest recorded test run when it failed, and drops it once a later run passes", async () => {
    await record([testRun("s-fail", false, Date.now() - 60_000)]);
    const fail = await item("failing_test");
    expect(fail).toMatchObject({ tone: "danger", action: { label: "Open the session" } });
    expect(fail!.action.to).toBe(`/sessions?s=${await sessionIdOf("s-fail")}`);
    expect(fail!.detail).toMatch(/looked like a test run/);
    await record([testRun("s-pass", true)]);
    expect(await kinds()).not.toContain("failing_test");
  });

  it("does not treat an unreported result as a failure", async () => {
    await record([{ ...testRun("s-codex", false), agent: "codex", tool: { name: "Bash", kind: "shell", ok: null, interrupted: false, command: { category: "test", exitCode: null } } } as AgentEventInput]);
    expect(await kinds()).not.toContain("failing_test");
  });

  it("lists sessions that touched a secret-looking file, never naming the file", async () => {
    await record([edit("s-new", ".env.production")]);
    const s = await item("sensitive_files");
    expect(s).toMatchObject({ tone: "warn", title: "An agent touched a sensitive file" });
    expect(JSON.stringify(s)).not.toContain(".env");
  });

  it("lists notes whose linked files are no longer in the index", async () => {
    const res = await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "decision", title: "Greeting rules", content: "x", relatedFiles: ["src/greet.ts", "src/gone.ts"] } });
    const m = await item("missing_files");
    expect(m).toMatchObject({ tone: "warn", title: "1 note refers to files that no longer exist" });
    expect(m!.evidence).toEqual([{ text: "Greeting rules — src/gone.ts", to: `/memory?m=${res.json().id}` }]);
  });

  it("warns when uncommitted changes touch a recorded decision", async () => {
    await t.call({ method: "POST", url: `/api/projects/${id}/memories`, payload: { category: "restriction", title: "Greetings stay plain text", content: "x", relatedFiles: ["src/greet.ts"] } });
    writeFileSync(join(dir, "src", "greet.ts"), "export const greet = (n: string) => `<b>${n}</b>`;\n");
    const d = await item("decisions_touched");
    expect(d).toMatchObject({ tone: "warn", title: "Your changes touch 1 recorded decision", action: { to: "/changes" } });
    expect(d!.evidence[0]!.text).toBe("Greetings stay plain text — src/greet.ts");
  });

  it("flags uncommitted changes that score high, with the score's reasons, and puts danger first", async () => {
    const big = (name: string) => Array.from({ length: 600 }, (_, i) => `export const ${name}${i} = ${i};`).join("\n") + "\n";
    writeFileSync(join(dir, "src", "auth", "login.ts"), big("l"));
    writeFileSync(join(dir, "src", "auth", "token.ts"), big("t"));
    await t.call({ method: "POST", url: `/api/agent/projects/${id}/memories`, payload: { category: "decision", title: "Agent idea", content: "x" }, headers: auth });
    const list = await attention();
    const h = list.items.find((i) => i.kind === "high_attention_change")!;
    expect(h.tone).toBe("danger");
    expect(h.title).toMatch(/^Uncommitted changes need a careful look \(\d+\/100\)$/);
    expect(h.evidence.length).toBeGreaterThan(0);
    expect(h.detail).toMatch(/not a probability/);
    expect(list.items[0]!.kind).toBe("high_attention_change");
    expect(list.items.at(-1)!.tone).toBe("warn");
  });
});

describe("the attention service on its own", () => {
  const session = (over: Record<string, unknown>) => ({ id: "s", lastTest: null, touchedSensitive: false, lastEventAt: new Date(NOW).toISOString(), ...over });
  const NOW = Date.parse("2026-12-12T12:00:00Z");
  const quietChanges = { analyze: async () => ({ risk: null, decisionChecks: [], changed: [], testEvidence: { changedAt: null } }) };
  const noNotes = { list: () => [], unreviewedCount: () => 0 };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- partial fakes of the services' return types
  const make = (sessions: unknown[], extra: Partial<Record<string, unknown>> = {}) => new AttentionService({ memory: noNotes, sessions: { list: () => sessions }, changes: quietChanges, clock: () => NOW, ...extra } as any);

  it(`keeps sensitive-file sessions for ${7} days only`, async () => {
    const old = session({ id: "old", touchedSensitive: true, lastEventAt: new Date(NOW - 8 * DAY).toISOString() });
    expect((await make([old]).list("p")).items).toEqual([]);
    const recent = session({ id: "new", touchedSensitive: true, lastEventAt: new Date(NOW - 6 * DAY).toISOString() });
    expect((await make([old, recent]).list("p")).items).toEqual([expect.objectContaining({ kind: "sensitive_files", action: { label: "Open the session", to: "/sessions?s=new" } })]);
  });

  it("judges test results by the newest run across sessions, not by session start", async () => {
    const at = (h: number) => new Date(NOW - h * 3600_000).toISOString();
    const failedLater = session({ id: "a", lastTest: { passed: false, exitCode: 2, at: at(1) } });
    const passedEarlier = session({ id: "b", lastTest: { passed: true, exitCode: 0, at: at(3) } });
    expect((await make([passedEarlier, failedLater]).list("p")).items).toEqual([expect.objectContaining({ kind: "failing_test", detail: expect.stringContaining("exit code 2") })]);
    expect((await make([session({ ...failedLater, lastTest: { passed: false, exitCode: 2, at: at(5) } }), passedEarlier]).list("p")).items).toEqual([]);
  });

  it("reports a source it couldn't read instead of failing the whole list", async () => {
    const errors: string[] = [];
    const broken = make([], { changes: { analyze: async () => { throw new Error("git exploded"); } }, onError: (s: string) => errors.push(s) });
    expect(await broken.list("p")).toEqual({ items: [], unavailable: ["uncommitted changes"], dismissed: [] });
    expect(errors).toEqual(["uncommitted changes"]);
  });
});
