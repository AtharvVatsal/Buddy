/**
 * Runs one repository through Buddy end to end and saves what came out, for evaluating answer quality and measuring
 * collection on a large history. Buddy runs inside this process with its own data folder, so memory and event-loop
 * delay are Buddy's own; the repository is only read (Git is never written to).
 *
 *   pnpm --filter @buddy/server eval -- --repo <path> --out <dir> [--key <questions.json>]
 *     [--models qwen2.5:1.5b,mistral:latest] [--endpoint http://127.0.0.1:11434/v1] [--fresh]
 *
 * Writes to <out>: perf.json (index, analysis, collection stages, memory, event-loop delay, health latency, query
 * timings), git.json (counts straight from Git, to compare with Buddy's coverage), rules.json (coverage, milestone
 * candidates, branch lines, docs, the counts answers can cite), logs.jsonl (Buddy's log lines), and <model>/answers.json (the explanation and every answer, saved as each one arrives;
 * a re-run skips what was already answered unless --fresh). The data folder (<out>/buddy-data) is kept, so a later
 * run with another model doesn't collect the history again.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { openDatabase } from "@buddy/database";
import { createApp } from "../src/app";
import type { Config } from "../src/config";

interface Question {
  id: string;
  question: string;
  /** Asked in the same conversation as the question before it. */
  followUp?: boolean;
}

const { values: args } = parseArgs({
  options: {
    repo: { type: "string" },
    out: { type: "string" },
    key: { type: "string" },
    models: { type: "string", default: "" },
    endpoint: { type: "string", default: "http://127.0.0.1:11434/v1" },
    fresh: { type: "boolean", default: false },
  },
});
if (!args.repo || !args.out) {
  console.error("usage: eval --repo <path> --out <dir> [--key <questions.json>] [--models a,b] [--endpoint url] [--fresh]");
  process.exit(2);
}
const repo = resolve(args.repo);
const out = resolve(args.out);
const dataDir = join(out, "buddy-data");
mkdirSync(dataDir, { recursive: true });
const models = args.models.split(",").map((m) => m.trim()).filter(Boolean);
const questions: Question[] = args.key ? (JSON.parse(readFileSync(args.key, "utf8")) as { questions: Question[] }).questions : [];

const say = (msg: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
const save = (name: string, value: unknown) => writeFileSync(join(out, name), JSON.stringify(value, null, 2));
const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolvePort(port));
    });
  });
}

// Buddy's log lines, kept for the collection stages and model requests (they never contain project text).
const logs: Record<string, unknown>[] = [];
const logStream = new Writable({
  write(chunk: Buffer, _enc, done) {
    for (const line of chunk.toString("utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        logs.push(JSON.parse(line) as Record<string, unknown>);
      } catch {
        // not JSON: ignore
      }
    }
    done();
  },
});

const port = await freePort();
const config: Config = { host: "127.0.0.1", port, trustedPorts: [], dataDir, dbFile: join(dataDir, "buddy.db"), webDistDir: null };
const database = openDatabase(config.dbFile);
const app = await createApp({
  config,
  database,
  agentToken: "evaluation",
  runtime: null,
  watchFiles: () => ({ close: () => undefined }), // the evaluation decides when things are read
  logger: { level: "info", stream: logStream },
});
await app.listen({ host: config.host, port });
const base = `http://127.0.0.1:${port}`;

type Json = Record<string, any>; // `any`: API responses are read loosely in this script
async function api(method: string, url: string, body?: unknown): Promise<{ status: number; json: Json; ms: number }> {
  const started = performance.now();
  const res = await app.inject({ method: method as "GET", url: `/api${url}`, headers: { host: `127.0.0.1:${port}` }, ...(body === undefined ? {} : { payload: body as object }) });
  const ms = performance.now() - started;
  return { status: res.statusCode, json: res.body ? (JSON.parse(res.body) as Json) : {}, ms };
}

/** Samples memory, event-loop delay and real HTTP latency of /api/health until stopped. */
function sampler() {
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  // lagMs: how late the 250 ms timer fired, i.e. how long the event loop was held just before `at` (wall clock).
  // healthMs alone misses a block: the request is only sent once the late timer has fired.
  const samples: { t: number; at: number; lagMs: number; rssMb: number; heapMb: number; healthMs: number }[] = [];
  const started = performance.now();
  let running = true;
  const done = (async () => {
    let lagMs = 0;
    while (running) {
      const t0 = performance.now();
      await fetch(`${base}/api/health`).then((r) => r.text()).catch(() => undefined);
      const m = process.memoryUsage();
      samples.push({ t: Math.round(t0 - started), at: Date.now(), lagMs, rssMb: mb(m.rss), heapMb: mb(m.heapUsed), healthMs: Math.round(performance.now() - t0) });
      const slept = performance.now();
      await sleep(250);
      lagMs = Math.max(0, Math.round(performance.now() - slept - 250));
    }
  })();
  return async () => {
    running = false;
    await done;
    loop.disable();
    const health = samples.map((s) => s.healthMs);
    return {
      samples: samples.length,
      peakRssMb: Math.max(0, ...samples.map((s) => s.rssMb)),
      peakHeapMb: Math.max(0, ...samples.map((s) => s.heapMb)),
      healthMs: { median: median(health), p95: [...health].sort((a, b) => a - b)[Math.floor(health.length * 0.95)] ?? 0, max: Math.max(0, ...health) },
      eventLoopDelayMs: { p50: Math.round(loop.percentile(50) / 1e6), p99: Math.round(loop.percentile(99) / 1e6), max: Math.round(loop.max / 1e6) },
      timeline: samples,
    };
  };
}

function gitFacts() {
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const lines = (s: string) => s.split("\n").filter(Boolean);
  return {
    commitsAllRefs: Number(git("rev-list", "--count", "--all").trim()),
    commitsHead: Number(git("rev-list", "--count", "HEAD").trim()),
    mergesAllRefs: Number(git("rev-list", "--count", "--merges", "--all").trim()),
    authorsByEmail: lines(git("log", "--all", "--format=%ae")).reduce((s, e) => s.add(e.toLowerCase()), new Set<string>()).size,
    authorsByName: lines(git("log", "--all", "--format=%an")).reduce((s, n) => s.add(n), new Set<string>()).size,
    branches: lines(git("for-each-ref", "--format=%(refname)", "refs/heads")).length,
    remoteBranches: lines(git("for-each-ref", "--format=%(refname)", "refs/remotes")).filter((r) => !r.endsWith("/HEAD")).length,
    tags: lines(git("tag")).length,
    firstCommit: git("log", "--reverse", "--format=%h %as %s", "--max-parents=0", "HEAD").split("\n")[0],
    head: git("log", "-1", "--format=%h %as %s").trim(),
  };
}

async function waitFor(what: string, check: () => Promise<boolean>, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await check()) return;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const stagesFrom = (sinceIndex: number) => logs.slice(sinceIndex).filter((l) => l.event === "history_stage").map((l) => ({ stage: l.stage as string, ms: l.ms as number, count: l.count, endedAt: l.time as number }));

/** The longest event-loop block seen in each stage (a block belongs to the stage it started in). */
function blocksByStage(stages: ReturnType<typeof stagesFrom>, timeline: { at: number; lagMs: number }[]) {
  return stages.map((st, i) => {
    const from = i === 0 ? st.endedAt - st.ms : stages[i - 1]!.endedAt;
    const lags = timeline.filter((x) => x.at - x.lagMs > from && x.at - x.lagMs <= st.endedAt).map((x) => x.lagMs);
    return { stage: st.stage, ms: st.ms, count: st.count, longestBlockMs: Math.max(0, ...lags) };
  });
}
const dbSizeMb = () => mb(["", "-wal"].reduce((n, s) => n + (existsSync(config.dbFile + s) ? statSync(config.dbFile + s).size : 0), 0));

try {
  const perf: Json = existsSync(join(out, "perf.json")) ? JSON.parse(readFileSync(join(out, "perf.json"), "utf8")) : {};
  say(`Buddy on ${base}, data in ${dataDir}`);
  save("git.json", gitFacts());

  // 1. register (or find) the project; indexing and code analysis start on registration
  let id = (await api("GET", "/projects")).json.find?.((p: Json) => p.rootPath === repo || resolve(p.rootPath) === repo)?.id as string | undefined;
  if (!id) {
    const t0 = performance.now();
    const created = await api("POST", "/projects", { path: repo });
    if (created.status !== 201) throw new Error(`could not add the project: ${JSON.stringify(created.json)}`);
    id = created.json.id as string;
    const stop = sampler();
    await waitFor("indexing", async () => (await api("GET", `/projects/${id}/index`)).json.run?.status !== "running", 30 * 60_000);
    const indexMs = performance.now() - t0;
    await waitFor("code analysis", async () => {
      const a = (await api("GET", `/projects/${id}/codebase`)).json.analysis;
      return !!a && a.status !== "running";
    }, 60 * 60_000);
    const s = await stop();
    perf.index = { ms: Math.round(indexMs), analysisAndIndexMs: Math.round(performance.now() - t0), peakRssMb: s.peakRssMb, healthMs: s.healthMs, eventLoopDelayMs: s.eventLoopDelayMs };
    say(`indexed and analysed in ${Math.round(perf.index.analysisAndIndexMs / 1000)} s`);
  }

  // 2. collect the history, sampling memory and responsiveness throughout
  const state = (await api("GET", `/projects/${id}/intelligence`)).json;
  if (!state.collection?.coverage || args.fresh) {
    const logIndex = logs.length;
    const t0 = performance.now();
    const stop = sampler();
    await api("PUT", `/projects/${id}/intelligence`, { enabled: true });
    await waitFor("history collection", async () => {
      const run = (await api("GET", `/projects/${id}/intelligence`)).json.collection?.lastRun;
      if (run?.status === "failed") throw new Error(`collection failed: ${run.error}`);
      return run?.status === "completed";
    }, 3 * 60 * 60_000);
    const s = await stop();
    perf.collection = { ms: Math.round(performance.now() - t0), stages: blocksByStage(stagesFrom(logIndex), s.timeline), dbMb: dbSizeMb(), ...s };
    say(`collected in ${Math.round(perf.collection.ms / 1000)} s, peak ${s.peakRssMb} MB, health p95 ${s.healthMs.p95} ms, loop max ${s.eventLoopDelayMs.max} ms`);
    say(`stages: ${perf.collection.stages.map((x: Json) => `${x.stage} ${x.ms} ms (block ${x.longestBlockMs})`).join(", ")}`);

    // a second run with nothing new: what keeping up costs
    const again = logs.length;
    const t1 = performance.now();
    const stopAgain = sampler();
    await api("POST", `/projects/${id}/intelligence/collect`);
    await sleep(200);
    await waitFor("re-collection", async () => (await api("GET", `/projects/${id}/intelligence`)).json.collection?.lastRun?.status !== "running", 30 * 60_000);
    const s2 = await stopAgain();
    perf.recollectNoChange = { ms: Math.round(performance.now() - t1), stages: blocksByStage(stagesFrom(again), s2.timeline), eventLoopDelayMs: s2.eventLoopDelayMs };
    say(`re-collected (nothing new) in ${perf.recollectNoChange.ms} ms`);
  }

  // 3. rule-based outputs, and how long reading them takes
  const coverage = (await api("GET", `/projects/${id}/intelligence`)).json.collection;
  const milestones = (await api("GET", `/projects/${id}/intelligence/milestones`)).json;
  const branches = (await api("GET", `/projects/${id}/intelligence/branches`)).json;
  const docs = (await api("GET", `/projects/${id}/intelligence/docs`)).json;
  const modules = (await api("GET", `/projects/${id}/intelligence/modules`)).json as unknown as Json[];
  const facts = (await api("GET", `/projects/${id}/intelligence/facts`)).json;
  save("rules.json", { coverage, milestones, branches, docs, facts });
  const busiest = Array.isArray(modules) ? (modules[0]?.module as string | undefined) : undefined;
  const headSha = (coverage.coverage?.head as string | undefined) ?? "";
  const queries: [string, string][] = [
    ["state", `/projects/${id}/intelligence`],
    ["milestones", `/projects/${id}/intelligence/milestones`],
    ["branches", `/projects/${id}/intelligence/branches`],
    ["docs", `/projects/${id}/intelligence/docs`],
    ["modules", `/projects/${id}/intelligence/modules`],
    ...(busiest ? ([["module history", `/projects/${id}/intelligence/module?module=${encodeURIComponent(busiest)}`]] as [string, string][]) : []),
    ...(docs[0]?.path ? ([["file history", `/projects/${id}/intelligence/file?path=${encodeURIComponent(docs[0].path as string)}`]] as [string, string][]) : []),
    ...(headSha ? ([["commit detail", `/projects/${id}/intelligence/commits/${headSha}`]] as [string, string][]) : []),
  ];
  perf.queries = {};
  for (const [name, url] of queries) {
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await api("GET", url);
      if (r.status !== 200) throw new Error(`${name}: ${r.status} ${JSON.stringify(r.json)}`);
      times.push(r.ms);
    }
    perf.queries[name] = { medianMs: Math.round(median(times)), maxMs: Math.round(Math.max(...times)) };
  }
  perf.dbMb = dbSizeMb();
  save("perf.json", perf);
  say(`queries: ${Object.entries(perf.queries).map(([k, v]) => `${k} ${(v as Json).medianMs} ms`).join(", ")}`);

  // 4. each model: the project explanation, then every question
  for (const model of models) {
    const dir = join(out, model.replace(/[^a-z0-9.-]+/gi, "_"));
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "answers.json");
    const results: Json = existsSync(file) && !args.fresh ? JSON.parse(readFileSync(file, "utf8")) : { model, summary: null, answers: {} };
    const keep = () => writeFileSync(file, JSON.stringify(results, null, 2));
    const set = await api("PUT", "/model-provider", { endpoint: args.endpoint, model, timeoutSeconds: 600 });
    if (set.status !== 200) throw new Error(`model settings: ${JSON.stringify(set.json)}`);
    const check = await api("POST", "/model-provider/check");
    if (!check.json.modelAvailable) throw new Error(`${model} isn't available at ${args.endpoint}: ${JSON.stringify(check.json)}`);
    await api("PUT", "/model-provider", { enabled: true });

    if (!results.summary || results.summary.error) {
      say(`${model}: explaining the project…`);
      const r = await api("POST", `/projects/${id}/intelligence/summary`);
      results.summary = r.status === 200 ? { ms: Math.round(r.ms), insight: r.json } : { ms: Math.round(r.ms), error: r.json.error };
      keep();
    }
    let conversationId: string | null = null;
    for (const q of questions) {
      const previous = results.answers[q.id];
      if (previous && !previous.error) {
        conversationId = previous.conversationId ?? null;
        continue;
      }
      say(`${model}: ${q.id} ${q.question}`);
      const r = await api("POST", `/projects/${id}/intelligence/ask`, { question: q.question, ...(q.followUp && conversationId ? { conversationId } : {}) });
      results.answers[q.id] = r.status === 200 ? { ms: Math.round(r.ms), conversationId: r.json.conversationId, question: q.question, insight: r.json.turn.answer } : { ms: Math.round(r.ms), question: q.question, error: r.json.error };
      conversationId = r.status === 200 ? (r.json.conversationId as string) : null;
      keep();
    }
    results.modelLog = logs.filter((l) => l.event === "model_request").map((l) => ({ model: l.model, items: l.items, promptChars: l.promptChars, ms: l.ms, outcome: l.outcome, promptTokens: l.promptTokens, completionTokens: l.completionTokens }));
    keep();
    say(`${model}: done`);
  }
} finally {
  await app.close();
  database.close();
  // every log line Buddy wrote, so a privacy check can scan them
  writeFileSync(join(out, "logs.jsonl"), logs.map((l) => JSON.stringify(l)).join("\n"));
}
