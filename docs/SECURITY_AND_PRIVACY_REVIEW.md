# Security and privacy review

Reviewed 2026-12-18 against the code on `main` plus the trust and reliability changes. Each control names the test
that checks it; a control without a test is listed under **Residual risks** instead. This document reviews; the
design itself is in [ARCHITECTURE.md §7](ARCHITECTURE.md#7-security-model) and the user-facing summary in the
[README](../README.md#privacy-and-security).

## What is protected

| Asset | Where it lives |
|---|---|
| The developer's source code and repositories | Their own folders. Buddy reads them; it never writes to them (one exception, below) |
| Notes, session records, history, answers | `buddy.db` in Buddy's data folder |
| The agent token | `agent-token` in the data folder (mode 0600 on POSIX, the user profile's ACL on Windows) |
| A model API key, if set | `secrets/` in the data folder: never in the database, backups or the browser |
| Agent configuration (`~/.claude/settings.json`, `.mcp.json`, Codex config) | The agent's own files; Buddy changes them only through the connect wizard |

## Trust boundaries

1. **Web pages in the same browser** → Buddy's local API (port 47321).
2. **Agents** (hooks, MCP server) → `/api/agent/*` with the token.
3. **Repositories** → Buddy, through Git and file reads. A repository's own config and files are input, not instructions.
4. **Buddy** → a model endpoint the developer configured (off by default).

## Threats and controls

| Threat | Control | Evidence |
|---|---|---|
| A web page calls the local API (CSRF, DNS rebinding) | `Host` must be loopback on a Buddy port; a browser `Origin` must be Buddy's own; checked before any handler, static files included | `local-guard.test.ts`: "rejects non-loopback Host headers (DNS rebinding)", "blocks cross-origin writes before they reach a handler" |
| Something other than an agent uses agent routes | 256-bit token, compared in constant time; a request with an `Origin` is refused even with the token; the token is never echoed | `agent.test.ts`: "rejects requests without a valid bearer token", "never serves a browser, even with a valid token", "does not echo the token in any response" |
| A request reads files outside the project | Roots are canonicalised; paths are checked against the index; indexing never follows symlinks | `codeintel.test.ts` (`../../etc/passwd` → 404), `indexing.test.ts`, `agent.test.ts` |
| Buddy changes a user's repository | Every Git call goes through one function that allows only read-only subcommands, refuses `--output` and ref-moving `symbolic-ref`, and is refused before Git starts | `run-git.test.ts`: "refuses … without running it", "refuses an option that would make a read-only command write a file" |
| **A repository's config runs a program when Buddy reads it** (found and fixed in this review) | `core.fsmonitor` is turned off for Buddy's commands; `diff`, `log` and `show` run with `--no-textconv --no-ext-diff`, so diff drivers named in `.gitattributes` don't run | `run-git.test.ts`: "doesn't let the repository's own settings run a program…", "doesn't run a repository's diff conversion program…" |
| Secrets are stored or sent | Credential-looking files are skipped by name before any read and their names aren't stored; tokens and keys in commit messages and outbound text are blanked; a secret file never goes to a model, even locally | `classify.test.ts`, `data-controls.test.ts` ("replaces tokens and keys, and counts them", "never lets a secret file through…"), `history-ingest.test.ts` |
| Project content goes to a cloud model unasked | AI reasoning is off by default; to a non-local endpoint nothing is sent until the project allows it, then only the chosen kinds of text; requests never follow redirects | `data-controls.test.ts` ("to a cloud endpoint: nothing until the project allows it…"), `model-provider.test.ts` ("never follows a redirect…", "warns when a key would travel unencrypted…") |
| The API key leaks | Kept in its own file, never in the database or a backup; removed when the endpoint moves to another host | `model-settings.test.ts`: "is never in the database file or in a backup", "removes the key when the endpoint moves to another host…" |
| Agent activity records hold prompts, commands or output | The hook keeps an allowlist of fields; command text and output are never sent | `hook.test.ts`: "never lets prompts, messages, commands, output, file contents or the environment through", "only ever emits the allowed fields" |
| Agent configuration is overwritten | Preview, explicit confirmation, a backup before every edit, a minimal edit, verification, and Disconnect | `claude-integration.test.ts` and `codex-integration.test.ts`: "previews without changing anything", "will not change anything without an explicit confirmation…" |
| Buddy breaks the agent's workflow | Hooks time out quickly, never throw and always exit 0; MCP tools answer with a plain message when Buddy is down | `hook.test.ts` ("exits 0 and prints nothing when its data folder is unusable", "is quick when Buddy is down"), MCP: "tells the agent to carry on when Buddy is unavailable" |
| Activity is lost without a trace | When the hook's 2 MB backlog is full, it counts what it drops (counts and times only); Integrations shows drops from the last 30 days | `hook.test.ts`: "counts the events a full spool drops…"; `dropped-events.test.ts` |
| A model's answer states false details as fact | Claims marked documented or observed are checked against their evidence: wrong hashes, numbers, dates, file names, reasons, authors, or a reverted commit lower the claim, with the reason shown | `claims.test.ts` ("checking claims against the facts they name"), `benchmark.test.ts` |
| Large inputs exhaust memory | Request bodies are limited to 256 KB; Git output buffers are bounded; an agent batch holds at most `MAX_EVENTS_PER_REQUEST` events | `app.ts` (`bodyLimit`), `run-git.ts`, `IngestRequestSchema`; `sessions.test.ts` ("rejects malformed batches without storing anything") |

## Fixed in this review

- **Read-only Git was a convention, not a check.** It is now enforced in code, before Git starts.
- **A repository could make `git status` run a program** through `core.fsmonitor`, and `git log --remerge-diff`
  (used to find merge conflicts) could run a diff driver's `textconv` program. Both are now turned off for every Git call Buddy makes. Exploiting
  either needed write access to the repository's local config, which a clone doesn't carry, so the realistic exposure
  was a repository someone else had set up on the same machine.
- **Commit messages in Latin-1 repositories** were stored as replacement characters (a correctness bug, found by the
  new collection tests).

## Residual risks

| Risk | Why it stays | Mitigation |
|---|---|---|
| The database is not encrypted | Buddy relies on the operating system's file permissions, like most local developer tools | Documented; keep the data folder in the user profile |
| Request URLs, including search words and file paths in query strings, appear in the server's terminal log | Fastify's request logging; the log is not written to disk by Buddy | Treat the terminal as local; don't paste it publicly |
| Anyone running as the same OS user can read the token and the API key | Same-user processes are inside the trust boundary of a local tool | None beyond file permissions |
| Turning `core.fsmonitor` off makes `git status` slower on very large repositories that relied on it | Safety over speed for a background reader | None needed so far: status on a 7,000-file repository stays well under a second |
| Git hooks and filters defined globally by the user (not per repository) still apply to read commands Git runs them for | They are the user's own configuration | — |
| Attention dismissal reasons are stored but not yet summarised | Feedback is collected first; a report is planned | Visible per item in the Dismissed list |

## How to report a problem

Open an issue on the repository, or for something sensitive, contact the maintainer privately through GitHub before
publishing details.
