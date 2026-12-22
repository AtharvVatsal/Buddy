// @ts-check
/**
 * Buddy's hook for Claude Code and Codex: turns hook events into minimal activity records and sends them to Buddy.
 *
 * Invoked by the agent as `node buddy-hook.mjs <EventName> [--agent codex]` with the event JSON on stdin
 * (Claude Code is the default agent). Both agents send the same payload shape; the differences are in `normalize`.
 *
 * Non-negotiable behaviour:
 *  - FAIL OPEN. Whatever happens — Buddy is down, stdin is garbage, the network hangs — this exits 0 and
 *    prints nothing. The single exception is the session briefing: on `SessionStart` it prints one JSON object
 *    whose `additionalContext` both agents add to the model's context (verified with Claude Code 2.1.316; Codex
 *    documents the same shape). Any failure there means printing nothing — never an error, never partial output.
 *  - ALLOWLIST. Only the fields in `normalize()` are ever read into the outgoing record. The prompt, the
 *    assistant's message, command text, command output, file contents and the environment never leave this
 *    process. Buddy's server re-validates the same allowlist.
 *  - FAST. Plain JavaScript, node built-ins only: every tool call pays this script's start-up cost.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_PORT = 47321;
const TOKEN_FILE = "agent-token";
const REQUEST_TIMEOUT_MS = 1500;
const STDIN_TIMEOUT_MS = 2000;
const SPOOL_MAX_BYTES = 2 * 1024 * 1024;
const DRAIN_MAX_EVENTS = 500;
const BATCH = 100;

/** Must match `defaultDataDir` in `apps/server/src/config.ts` (a server test asserts they agree). */
export function defaultDataDir(platform = process.platform, env = process.env, home = homedir()) {
  if (platform === "win32") return path.join(env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Buddy");
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "Buddy");
  return path.join(env.XDG_DATA_HOME ?? path.join(home, ".local", "share"), "buddy");
}

// ---- normalisation (the allowlist) -----------------------------------------

/** @typedef {"read"|"write"|"edit"|"search"|"shell"|"other"} ToolKind */
/** @typedef {"test"|"build"|"git"|"install"|"lint"|"run"|"other"} CommandCategory */

/** @param {unknown} name @returns {ToolKind} */
export function toolKind(name) {
  switch (name) {
    case "Read":
      return "read";
    case "Write":
      return "write";
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
    case "apply_patch": // Codex's file-editing tool
      return "edit";
    case "Grep":
    case "Glob":
    case "WebSearch":
    case "WebFetch":
      return "search";
    case "Bash":
    case "PowerShell":
      return "shell";
    default:
      return "other";
  }
}

/** Leading noise that doesn't change what a command is: env assignments, sudo, time, call operators. */
const PREFIX = /^(?:(?:sudo|time|call|command|exec|nohup|&)\s+|\.[\\/]|[A-Za-z_][A-Za-z0-9_]*=\S*\s+|\$env:\w+\s*=\s*\S+;\s*)+/i;

const TEST_RUNNER = /^(?:npx\s+|pnpm\s+(?:exec\s+)?|yarn\s+|bunx?\s+|python3?\s+-m\s+)?(?:vitest|jest|pytest|mocha|ava|karma|rspec|phpunit|tox|nox|unittest)\b/i;
const TEST_SCRIPT = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|tests|test:\S+|vitest|jest|e2e|spec)\b/i;
const TEST_TOOLCHAIN = /^(?:npx\s+|pnpm\s+(?:exec\s+|dlx\s+)|yarn\s+(?:dlx\s+)?|bunx\s+)?(?:go\s+test|cargo\s+(?:test|nextest)|dotnet\s+test|mvn\s+(?:\S+\s+)*test|gradle[w]?\s+(?:\S+\s+)*test|deno\s+test|bun\s+test|node\s+--test|playwright\s+test|cypress\s+run|make\s+test)\b/i;
const TEST_FILE = /^(?:node|python3?|ruby|deno|bun|tsx|ts-node)\s+(?:\S+\s+)*[\w./\\-]*\b(?:tests?|specs?)\b[\w./\\-]*\.\w+/i;
const LINT = /^(?:npx\s+|pnpm\s+(?:exec\s+)?|yarn\s+)?(?:eslint|prettier|ruff|flake8|pylint|tslint|stylelint|biome|rubocop|black|isort|mypy|pyright|tsc\s+(?:\S+\s+)*--noEmit|cargo\s+(?:clippy|fmt)|go\s+vet|gofmt)\b|^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:lint|format|typecheck|check|fmt)\b/i;
const BUILD = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build|compile|bundle|package)\b|^(?:npx\s+)?(?:tsc|webpack|rollup|vite\s+build|esbuild|parcel|next\s+build|make|cmake|msbuild|ninja)\b|^(?:cargo|go|dotnet)\s+build\b|^(?:mvn|gradle[w]?)\b/i;
const INSTALL = /^(?:npm|pnpm|yarn|bun)\s+(?:i|install|add|ci|remove|rm|uninstall|update|up|upgrade)\b|^pip3?\s+install\b|^python3?\s+-m\s+pip\s+install\b|^cargo\s+(?:add|install)\b|^go\s+(?:get|mod)\b|^(?:brew|apt(?:-get)?|winget|choco|scoop)\s+install\b|^(?:composer|bundle)\s+install\b|^uv\s+(?:add|sync|pip)\b/i;
const GIT = /^git(?:\.exe)?(?:\s|$)/i;
const RUN = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|watch)\b|^(?:node|python3?|ruby|deno|bun|tsx|ts-node|java|dotnet\s+run|php|npx)\b/i;

/**
 * A guess at what a shell command was for. The command is split on `&&`, `;`, `|` and newlines and each
 * segment is judged by how it *begins*, so `git commit -m "run pnpm test"` is "git", not "test". The most
 * informative segment wins. This is a heuristic and is presented as one; the command text is not sent.
 * @param {unknown} command @returns {CommandCategory}
 */
export function categorizeCommand(command) {
  if (typeof command !== "string") return "other";
  const rank = /** @type {const} */ (["test", "build", "lint", "install", "git", "run", "other"]);
  /** @type {CommandCategory} */
  let best = "other";
  for (const raw of command.slice(0, 2000).split(/&&|\|\||;|\||\r?\n/)) {
    const segment = raw.trim().replace(PREFIX, "").trim();
    if (!segment) continue;
    /** @type {CommandCategory} */
    let c = "other";
    if (GIT.test(segment)) c = "git";
    else if (TEST_RUNNER.test(segment) || TEST_SCRIPT.test(segment) || TEST_TOOLCHAIN.test(segment) || TEST_FILE.test(segment)) c = "test";
    else if (LINT.test(segment)) c = "lint";
    else if (BUILD.test(segment)) c = "build";
    else if (INSTALL.test(segment)) c = "install";
    else if (RUN.test(segment)) c = "run";
    if (rank.indexOf(c) < rank.indexOf(best)) best = c;
  }
  return best;
}

/**
 * `file` as a path relative to `cwd` with forward slashes, or undefined when it is not strictly inside `cwd`.
 * @param {unknown} cwd @param {unknown} file @param {typeof path} [api]
 */
export function relativeInside(cwd, file, api = path) {
  if (typeof cwd !== "string" || typeof file !== "string" || !cwd || !file || file.includes("\0")) return undefined;
  const abs = api.isAbsolute(file) ? file : api.resolve(cwd, file);
  const rel = api.relative(cwd, abs);
  if (!rel || rel.startsWith("..") || api.isAbsolute(rel)) return undefined;
  return rel.split(api.sep).join("/").slice(0, 500);
}

/** "Exit code 3\n…" → 3. Only shell tools report this; anything else → null. @param {unknown} error */
export function parseExitCode(error) {
  const m = typeof error === "string" ? /^Exit code (-?\d{1,5})\b/.exec(error) : null;
  return m ? Number(m[1]) : null;
}

const PATCH_HEADER = /^\*\*\* (Add|Update|Delete) File: (.+?)\s*$|^\*\*\* Move to: (.+?)\s*$/gm;

/**
 * The files a Codex `apply_patch` call names, found by reading only the patch's `*** Update File: path` style
 * headers out of whatever string(s) `tool_input` holds. The patch text itself is never kept.
 * @param {unknown} input @param {string} cwd @param {typeof path} api
 * @returns {{ kind: "write" | "edit", path: string }[]}
 */
export function patchFiles(input, cwd, api = path) {
  /** @type {string[]} */
  const texts = typeof input === "string" ? [input] : input && typeof input === "object" ? Object.values(input).filter((v) => typeof v === "string") : [];
  /** @type {Map<string, "write" | "edit">} */
  const found = new Map();
  for (const text of texts) {
    for (const m of text.slice(0, 2_000_000).matchAll(PATCH_HEADER)) {
      const rel = relativeInside(cwd, m[2] ?? m[3], api);
      if (!rel) continue;
      const kind = m[1] === "Add" || m[3] ? "write" : "edit"; // a created or moved-to file is a write
      if (found.get(rel) !== "edit") found.set(rel, kind);
      if (found.size >= 50) break;
    }
  }
  return [...found].map(([p, kind]) => ({ kind, path: p }));
}

const SOURCES = ["startup", "resume", "clear", "compact", "fork"];
export const AGENTS = /** @type {const} */ (["claude-code", "codex"]);
const END_REASONS = ["clear", "logout", "prompt_input_exit", "resume"];

/**
 * Maps one hook payload to a Buddy event, or null for events Buddy doesn't record.
 * Every field of the result is assigned explicitly here — nothing is copied wholesale from the payload.
 *
 * Codex (verified against 0.164): same payload shape, but a tool call has no failure event, no exit code in
 * `tool_response` (it is only the output text) and no duration, so its outcome is recorded as *unknown*
 * (`ok: null`) rather than guessed. Its shell tool is called `Bash` even on Windows.
 * One Codex `apply_patch` can touch several files; each file becomes its own tool event.
 * @param {any} payload @param {number} [now] @param {typeof path} [api] @param {"claude-code"|"codex"} [agent]
 * @returns {Record<string, any>[]}
 */
export function normalizeAll(payload, now = Date.now(), api = path, agent = "claude-code") {
  const one = normalizeOne(payload, now, api, agent);
  if (!one) return [];
  const tool = one.tool;
  if (agent !== "codex" || !tool || tool.name !== "apply_patch") return [one];
  const input = payload.tool_input;
  const files = patchFiles(input, one.cwd, api);
  if (files.length === 0) return [one];
  return files.map((f, i) => ({ ...one, id: i === 0 ? one.id : randomUUID(), tool: { ...tool, kind: f.kind, path: f.path } }));
}

/** The first event `normalizeAll` yields, or null. @param {any} payload @param {number} [now] @param {typeof path} [api] @param {"claude-code"|"codex"} [agent] */
export function normalize(payload, now = Date.now(), api = path, agent = "claude-code") {
  return normalizeAll(payload, now, api, agent)[0] ?? null;
}

/**
 * @param {any} payload @param {number} now @param {typeof path} api @param {"claude-code"|"codex"} agent
 * @returns {Record<string, any> | null}
 */
function normalizeOne(payload, now, api, agent) {
  if (!payload || typeof payload !== "object") return null;
  const sessionId = typeof payload.session_id === "string" && /^[\w.:-]{1,100}$/.test(payload.session_id) ? payload.session_id : null;
  const cwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : null;
  if (!sessionId || !cwd) return null;

  const base = { id: randomUUID(), agent, sessionId, at: now, cwd };
  switch (payload.hook_event_name) {
    case "SessionStart":
      return { ...base, kind: "session_start", source: SOURCES.includes(payload.source) ? payload.source : "other" };
    case "SessionEnd":
      return { ...base, kind: "session_end", reason: END_REASONS.includes(payload.reason) ? payload.reason : "other" };
    case "UserPromptSubmit":
      return { ...base, kind: "turn_start" }; // the prompt itself is deliberately not read
    case "Stop":
      return { ...base, kind: "turn_end" }; // nor is the assistant's message
    case "PostToolUse":
    case "PostToolUseFailure": {
      const name = typeof payload.tool_name === "string" && /^[\w.:-]{1,80}$/.test(payload.tool_name) ? payload.tool_name : "unknown";
      const kind = toolKind(name);
      // Claude Code reports failures as a separate event; Codex reports nothing, so its outcome stays unknown.
      const ok = agent === "codex" ? null : payload.hook_event_name === "PostToolUse";
      const input = payload.tool_input && typeof payload.tool_input === "object" ? payload.tool_input : {};

      /** @type {Record<string, unknown>} */
      const tool = { name, kind, ok, interrupted: payload.is_interrupt === true };
      if (Number.isFinite(payload.duration_ms) && payload.duration_ms >= 0) tool.durationMs = Math.min(Math.round(payload.duration_ms), 24 * 3600 * 1000);

      if (kind === "read" || kind === "write" || kind === "edit") {
        const rel = relativeInside(cwd, input.file_path ?? input.notebook_path, api);
        if (rel) tool.path = rel;
      }
      if (kind === "shell") {
        tool.command = { category: categorizeCommand(input.command), exitCode: ok === false ? parseExitCode(payload.error) : null };
      }
      return { ...base, kind: "tool", tool };
    }
    default:
      return null;
  }
}

// ---- delivery --------------------------------------------------------------

/** @param {string} dataDir */
export function readToken(dataDir) {
  try {
    const token = readFileSync(path.join(dataDir, TOKEN_FILE), "utf8").trim();
    return /^[0-9a-f]{64}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

/**
 * POST a batch. `retry`: Buddy was unreachable or failed (worth keeping the events). `drop`: Buddy refused
 * them (a bad request or token), so replaying them would never help.
 * @param {unknown[]} events @param {{ baseUrl: string, token: string }} target
 * @returns {Promise<"sent"|"retry"|"drop">}
 */
export async function send(events, { baseUrl, token }) {
  try {
    const res = await fetch(`${baseUrl}/api/agent/events`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ events }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.ok) return "sent";
    return res.status >= 500 || res.status === 408 || res.status === 429 ? "retry" : "drop";
  } catch {
    return "retry";
  }
}

/** Claude Code caps hook context at 10,000 characters; Buddy's server stays well under, this is a backstop. */
const BRIEFING_MAX_CHARS = 9000;

/**
 * The session briefing for the project containing `cwd`, or null (not a project, switched off, Buddy down, anything odd).
 * The agent and its session id go along so Buddy can show the hand-over on that session.
 * @param {{ baseUrl: string, token: string }} target @param {string} cwd @param {{ agent?: string, sessionId?: string }} [who]
 * @returns {Promise<string | null>}
 */
export async function fetchBriefing({ baseUrl, token }, cwd, who = {}) {
  try {
    const query = new URLSearchParams({ path: cwd });
    if (who.agent) query.set("agent", who.agent);
    if (who.sessionId) query.set("session", who.sessionId);
    const res = await fetch(`${baseUrl}/api/agent/briefing?${query}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = /** @type {any} */ (await res.json());
    const text = body?.text;
    return typeof text === "string" && text.trim() !== "" && text.length <= BRIEFING_MAX_CHARS ? text : null;
  } catch {
    return null;
  }
}

/**
 * What the hook prints so the agent adds the briefing to the model's context: exactly one JSON object, nothing else.
 * @param {string} text
 */
export function briefingOutput(text) {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } });
}

/** @param {string} dataDir */
const spoolFile = (dataDir) => path.join(dataDir, "spool", "events.jsonl");

/** Keeps events for later. Bounded, and never creates Buddy's data folder from scratch. @param {string} dataDir @param {unknown[]} events */
export function spool(dataDir, events) {
  try {
    const file = spoolFile(dataDir);
    mkdirSync(path.dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > SPOOL_MAX_BYTES) {
      countDropped(dataDir, events);
      return;
    }
    appendFileSync(file, events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  } catch {
    /* losing an activity record is acceptable; breaking the agent is not */
  }
}

/**
 * Notes how many events a full spool turned away, per agent, with the first and last time: only counts and times,
 * never the events. Buddy reads it to say that activity went unrecorded. Best effort, like everything here.
 * @param {string} dataDir @param {unknown[]} events
 */
function countDropped(dataDir, events) {
  try {
    const file = path.join(dataDir, "spool", "dropped.json");
    /** @type {Record<string, { count: number, firstAt: number, lastAt: number }>} */
    let counts = {};
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) counts = parsed;
    } catch {
      /* missing or corrupt: start again */
    }
    for (const e of /** @type {any[]} */ (events)) {
      const agent = typeof e?.agent === "string" ? e.agent.slice(0, 40) : "unknown";
      const at = Number.isFinite(e?.at) ? e.at : Date.now();
      const c = counts[agent];
      counts[agent] = c && Number.isFinite(c.count) ? { count: c.count + 1, firstAt: Math.min(c.firstAt, at), lastAt: Math.max(c.lastAt, at) } : { count: 1, firstAt: at, lastAt: at };
    }
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(counts));
    renameSync(tmp, file);
  } catch {
    /* a lost count is acceptable; breaking the agent is not */
  }
}

/**
 * Re-sends spooled events. The file is claimed by renaming it first, so concurrent hooks never send twice;
 * anything that still can't be delivered is put back. A batch Buddy rejects is retried one by one so a single
 * malformed record can't block the rest forever.
 * @param {string} dataDir @param {{ baseUrl: string, token: string }} target
 */
export async function drainSpool(dataDir, target) {
  const file = spoolFile(dataDir);
  if (!existsSync(file)) return;
  const claimed = `${file}.${process.pid}.draining`;
  try {
    renameSync(file, claimed);
  } catch {
    return; // another hook claimed it
  }

  /** @type {string[]} */
  const keep = [];
  try {
    const lines = readFileSync(claimed, "utf8").split("\n").filter(Boolean);
    const now = lines.slice(0, DRAIN_MAX_EVENTS);
    keep.push(...lines.slice(DRAIN_MAX_EVENTS));
    for (let i = 0; i < now.length; i += BATCH) {
      const chunk = now.slice(i, i + BATCH);
      const events = chunk.flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          return []; // a corrupt line is dropped
        }
      });
      if (events.length === 0) continue;
      let outcome = await send(events, target);
      if (outcome === "drop" && events.length > 1) {
        // find the bad record(s): resend one at a time, dropping only those Buddy refuses
        for (const e of events) {
          const single = await send([e], target);
          if (single === "retry") keep.push(JSON.stringify(e));
        }
        continue;
      }
      if (outcome === "retry") {
        keep.push(...chunk, ...now.slice(i + BATCH));
        break;
      }
    }
  } catch {
    /* fall through to restore */
  } finally {
    try {
      if (keep.length > 0) appendFileSync(file, keep.join("\n") + "\n");
      rmSync(claimed, { force: true });
    } catch {
      /* ignore */
    }
  }
}

// ---- entry point -----------------------------------------------------------

/**
 * `buddy-hook.mjs <Event> [--agent claude-code|codex] [--data-dir <path>] [--port <n>] [--check]`. Flags (not env prefixes) because they
 * work the same in every shell the agent may use to launch a hook, including cmd and PowerShell.
 * @param {string[]} argv
 * @returns {{ event?: string, agent: "claude-code"|"codex", dataDir?: string, port?: number, check: boolean }}
 */
export function parseArgs(argv) {
  /** @type {{ event?: string, agent: "claude-code"|"codex", dataDir?: string, port?: number, check: boolean }} */
  const out = { check: false, agent: "claude-code" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") out.check = true;
    else if (a === "--data-dir" && argv[i + 1]) out.dataDir = argv[++i];
    else if (a === "--port" && argv[i + 1]) out.port = Number(argv[++i]);
    else if (a === "--agent" && argv[i + 1]) {
      const v = argv[++i];
      if (v === "codex") out.agent = "codex"; // anything else keeps the default: an unknown agent must not be recorded
    }
    else if (a && !a.startsWith("--") && out.event === undefined) out.event = a;
  }
  return out;
}

/** @param {number | undefined} port */
const validPort = (port) => (Number.isInteger(port) && /** @type {number} */ (port) > 0 && /** @type {number} */ (port) < 65536 ? /** @type {number} */ (port) : undefined);

/**
 * `--check`: prove the whole path (token, Buddy reachable, this folder is a Buddy project) without recording
 * anything. The one mode that prints, because the caller asked a question. Always exits 0.
 * @param {{ dataDir: string, port: number, cwd: string }} options
 */
export async function check({ dataDir, port, cwd }) {
  const token = readToken(dataDir);
  if (!token) return { ok: false, reason: "no_token" };
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/agent/ping?path=${encodeURIComponent(cwd)}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS * 2),
    });
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "token_rejected" };
    if (!res.ok) return { ok: false, reason: "buddy_error" };
    const body = /** @type {any} */ (await res.json());
    return body?.project ? { ok: true, project: String(body.project.name ?? "") } : { ok: false, reason: "not_a_project" };
  } catch {
    return { ok: false, reason: "not_running" };
  }
}

/** @param {NodeJS.ReadableStream} stream @param {number} timeoutMs */
async function readAll(stream, timeoutMs) {
  let data = "";
  const reading = (async () => {
    for await (const chunk of stream) data += chunk;
  })();
  await Promise.race([reading, new Promise((r) => setTimeout(r, timeoutMs).unref())]);
  return data;
}

/**
 * Runs the hook for one invocation. Never throws.
 * @param {{ stdin?: NodeJS.ReadableStream, env?: NodeJS.ProcessEnv, now?: number, argv?: string[], cwd?: string, out?: (line: string) => void }} [options]
 */
export async function main({ stdin = process.stdin, env = process.env, now = Date.now(), argv = process.argv.slice(2), cwd = process.cwd(), out = (line) => process.stdout.write(line + "\n") } = {}) {
  try {
    const args = parseArgs(argv);
    if (args.check) {
      const port = validPort(args.port) ?? validPort(Number(env.BUDDY_PORT)) ?? DEFAULT_PORT;
      out(JSON.stringify(await check({ dataDir: path.resolve(args.dataDir ?? env.BUDDY_DATA_DIR ?? defaultDataDir()), port, cwd })));
      return;
    }
    // Set off by Buddy's own status check (`claude mcp get`), not by a session: nothing to record.
    if (env.BUDDY_PROBE === "1" && args.agent === "claude-code") return;
    const raw = await readAll(stdin, STDIN_TIMEOUT_MS);
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return; // not JSON: nothing we can record
    }
    const events = normalizeAll(payload, now, path, args.agent);
    if (events.length === 0) return;

    const dataDir = path.resolve(args.dataDir ?? env.BUDDY_DATA_DIR ?? defaultDataDir());
    const token = readToken(dataDir);
    if (!token) return; // Buddy has never run here: nothing to deliver to, and no folder to create
    const port = validPort(args.port) ?? validPort(Number(env.BUDDY_PORT)) ?? DEFAULT_PORT;
    const target = { baseUrl: `http://127.0.0.1:${port}`, token };

    // At session start the briefing is fetched alongside the event, so the agent waits for one round trip, not two.
    const first = events[0];
    const briefing = first?.kind === "session_start" ? fetchBriefing(target, first.cwd, { agent: first.agent, sessionId: first.sessionId }) : Promise.resolve(null);
    const outcome = await send(events, target);
    const text = await briefing;
    if (text) out(briefingOutput(text));
    if (outcome === "retry") spool(dataDir, events);
    else if (outcome === "sent") await drainSpool(dataDir, target);
  } catch {
    /* fail open */
  }
}

// Run only when executed directly, not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
  process.exit(0);
}
