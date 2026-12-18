# Buddy — Architecture

Status legend: **[Implemented]** exists and works · **[Planned]** committed direction, not built · **[Proposed]** idea, not yet agreed.
Product vision lives in `PRODUCT_SPEC.md` (note: the file contains the full spec twice; the first copy, lines 21–2623, is the complete one). Decisions and their reasoning live in `context.md` *(the maintainer's private design log, kept outside this repository)*.

## 1. Guiding constraints

1. **Buddy is supplementary.** It is the intelligence layer around a coding agent, never the agent. Buddy failing must never break Claude Code / Codex (fail-open).
2. **Local-first.** One machine, one user, no cloud, no telemetry, no login.
3. **One backend process, modular inside.** No microservices. The only extra processes are the thin ones agents themselves spawn (MCP stdio server, hook scripts) — and those only talk to Core over loopback HTTP.
4. **Evidence over opinion.** Anything Buddy asserts (risk, dependency, memory) carries its source. Detected vs inferred vs manual is always distinguishable.
5. **Developer in control.** Nothing is edited, installed or deleted without explicit approval; configuration changes are previewable, backed-up and reversible.

## 2. Process model

```
                         ┌──────────────────────────── developer machine ───────────────────────────┐
                         │                                                                          │
 Browser (Buddy UI)      │   Buddy Core  (Node.js + Fastify, one process, 127.0.0.1:47321)          │
 React SPA  ──HTTP (polling)─▶│   ├─ modules/projects     registry, path validation                       │
                         │   ├─ modules/git          read-only git CLI wrapper                       │
                         │   ├─ modules/indexing     [Implemented] listing, classify, line counts   │
                         │   ├─ modules/memory       [Implemented] CRUD + FTS5 search               │
                         │   ├─ modules/context      [Implemented] context packs (ranked, explained)│
                         │   ├─ modules/sessions     [Implemented] ingest + timelines               │
                         │   ├─ modules/integrations [Implemented] Claude Code + Codex wizards     │
                         │   ├─ modules/codeintel    [Implemented] tree-sitter symbols/imports,    │
                         │   │                       graph, change impact, attention score    │
                         │   └─ SQLite (better-sqlite3 + Drizzle) in OS app-data dir                 │
                         │                  ▲                                                        │
 Claude Code / Codex ────┼─ spawns ─▶ buddy-mcp (stdio) ──HTTP + token──┘                           │
        │                │                                                                          │
        └─ hook events ──┼─▶ buddy-hook script ──HTTP + token (short timeout, spool on failure)       │
                         └──────────────────────────────────────────────────────────────────────────┘
```

* The UI never touches the filesystem; it only calls Core's API.
* Core is the only writer of the database.
* MCP server and hook scripts are *clients* of Core's API (so they cannot corrupt the DB and Core stays the single place for validation/redaction). If Core is down they exit quickly and cleanly.

## 3. Repository layout

pnpm workspace monorepo. Only packages that have real content exist; the spec's remaining packages are created when their phase starts.

```
apps/
  web/        React + TS + Vite + Tailwind SPA                    [Implemented]
  server/     Fastify API, module services, app composition        [Implemented]
packages/
  shared/     Zod schemas + inferred types = the API contract      [Implemented]
  database/   Drizzle schema, migrations, connection factory       [Implemented]
  mcp/        stdio MCP server (thin client of Core)               [Implemented]
  hook/       Claude Code hook script, plain JS, no build          [Implemented]
docs/         PRODUCT_SPEC.md, ARCHITECTURE.md (the roadmap and development guide are kept privately by the maintainer)
```

Planned additions (not yet created): `cli/`. Code analysis lives in `apps/server/src/modules/codeintel` (no separate package: it has one consumer).

Internal packages are consumed **as TypeScript source** (package `exports` point at `src/`): no per-package build step; `tsx` runs them on the server, Vite bundles them for the web. Typechecking is `tsc --noEmit` per package.

## 4. Server design

* **Composition root** `createApp({ db, config })` builds a Fastify instance with injected dependencies — which makes API tests trivial (`app.inject`, temp DB).
* **Modules** are folders with `service.ts` (business logic, no HTTP), `routes.ts` (HTTP only: validate → call service → shape response) and, where needed, a repository. Services receive their dependencies explicitly; no global singletons.
* **Errors** are typed (`AppError` with `code`, `status`, `message`) and serialised as `{ error: { code, message } }`. Unknown errors are logged and returned as a generic 500 — no stack traces or filesystem paths leak to the client.
* **Validation** uses the Zod schemas from `@buddy/shared` on every inbound payload and path/query parameter.
* **Real-time:** index progress is polled (600 ms, only while a run is active) — see `context.md` D-019 *(the maintainer's private design log, kept outside this repository)*. Live sessions are polled too (1.5–2 s while a session is active; D-043). Server-Sent Events are not used.
* **Background work** (indexing) runs in-process as an async job with progress persisted to the DB (`index_runs`); runs interrupted by a restart are marked failed on startup. [Implemented]

## 5. Database

SQLite file in the OS application-data directory (`%APPDATA%\Buddy` on Windows, `~/Library/Application Support/Buddy` on macOS, `$XDG_DATA_HOME|~/.local/share/buddy` on Linux). `BUDDY_DATA_DIR` overrides. WAL mode, foreign keys ON, `busy_timeout` set.

Migrations are generated by drizzle-kit into `packages/database/migrations/` (committed) and applied automatically at Core start. Current schema is documented in `context.md` §Database *(the maintainer's private design log, kept outside this repository)*; `packages/database/src/schema.ts` is the public source of truth.

## 6. API conventions

* JSON over HTTP under `/api`; IDs are opaque strings (UUIDv7-style sortable ids are a [Proposed] improvement; currently `crypto.randomUUID()`).
* Timestamps are ISO-8601 UTC strings in the API, integer epoch-ms in SQLite.
* Responses for collections are plain arrays until pagination is needed.
* Route list is maintained in `context.md` §APIs *(the maintainer's private design log, kept outside this repository)*; the route files under `apps/server/src/modules/*/routes.ts` are the public source of truth.

## 7. Security model

| Concern | Control | State |
|---|---|---|
| Network exposure | Bind to `127.0.0.1` only | Implemented |
| DNS-rebinding / drive-by web pages hitting localhost | Reject requests whose `Host` is not loopback:port; reject browser requests whose `Origin` is not Buddy's own origin(s) | Implemented |
| Hook / MCP authentication | Random 256-bit token generated at first start, stored in the app-data dir (mode 0600 on POSIX; per-user profile ACL on Windows), required for every URL under `/api/agent/`, compared in constant time, never sent to the browser or logged; requests carrying an `Origin` header are refused even with the token | Implemented for MCP; hooks (Phase 4) will reuse it |
| Path handling | Project roots are canonicalised (`realpath`), must be existing directories; filesystem root rejected. Indexing never follows symlinks and lists files relative to the root (via `git ls-files` or a guarded walk), so it cannot leave the project | Implemented |
| Secrets | Credential-looking files (`.env`, keys, `.ssh/` …) are excluded **by name** before any read, never stored, only counted; no file contents are persisted. Event-field allowlists and no raw prompts/terminal output by default | Implemented for indexing; Planned for events |
| Git | Read-only commands only (`rev-parse`, `branch`, `status --porcelain`, `diff --numstat`, `log`, and for History `for-each-ref`, `rev-list`, `merge-base`, `check-mailmap`, `ls-tree`, `cat-file`); never `fetch`; no shell, args passed as array | Implemented |
| Config changes to agents | Preview → backup → minimal edit → verify → reversible | Planned |
| DB encryption | None. Not advertised. Protected by filesystem permissions | Documented |

## 8. Frontend design

* React 19 + Vite + TypeScript, Tailwind CSS v4 (CSS-first tokens), shadcn-style components (Radix primitives + `cva`), Lucide icons, self-hosted fonts (local-first: no CDN calls).
* Server state: TanStack Query. Client state: a very small Zustand store (selected project). Routing: React Router.
* Dark-first token system in `apps/web/src/styles.css`; light theme is a token swap [Planned].
* Every data view has explicit loading, empty and error states. Empty states explain how to get value, never show fake numbers.

## 9. Integration architecture

* **Claude Code** [Implemented]. Three small pieces, all clients of Core's token-gated `/api/agent/*`:
  * **MCP** — stdio server `packages/mcp` with nine tools (`buddy_get_context`, `buddy_search_memory`, `buddy_get_decisions`, `buddy_get_project_overview`, `buddy_remember`, since Phase 6 `buddy_get_related_files`, `buddy_check_change_impact`, `buddy_find_symbol`, and `buddy_get_architecture`, which reads a stored diagram and never makes one). It shares Claude Code's session id so suggested notes link to the session.
  * **Hook** — `packages/hook/buddy-hook.mjs`: plain Node (no tsx, no build), registered for six events (`SessionStart`, `UserPromptSubmit`, `PostToolUse`, `PostToolUseFailure`, `Stop`, `SessionEnd`). It builds an allowlisted event field by field (a project-relative path, a tool kind, ok/exit code, a command *category* — never prompts, command text, output or file contents), posts it with a 1.5 s timeout, spools to `<data dir>/spool/events.jsonl` when Core is unreachable, and always exits 0. It prints nothing except the session briefing at `SessionStart` (below). Core validates the event again, drops events from unregistered folders, never stores a secret-looking file name, and is idempotent per event id.
  * **Wizard** — `modules/integrations/claude`: preview → backup → minimal edit → verify → surgical disconnect. Hooks go into `settings.local.json` (project scope) or `~/.claude/settings.json` (user scope) as Buddy-tagged groups; the MCP server is registered with `claude mcp add`, never by editing `~/.claude.json`. Settings it can't fully parse are refused, not rewritten. See context.md D-044 *(the maintainer's private design log, kept outside this repository)*.
* **Sessions**: `sessions` + `session_events` tables, summaries computed in SQL, states active / quiet / ended (D-042).
* **Session briefing** [Implemented; verified with Claude Code 2.1.316, documented but not yet observed for Codex]. At `SessionStart` the hook asks Core for `GET /api/agent/briefing?path=<cwd>` while it sends the event, and prints `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"…"}}`, which both agents add to the model's context. The text (`modules/context/briefing.ts`) is the developer's project description, the stack from the index and code analysis (languages, most-used packages, main folders), and reviewed, active restrictions and pinned notes. It is worded as statements of fact, capped at 6,000 characters (agents' limits: Claude Code 10,000 characters, Codex about 2,500 tokens), and ends by pointing at `buddy_get_context`. Nothing is printed when Buddy is down, the folder isn't a project, the setting is off, or there is nothing to say. `SessionStart` also fires after compaction and on resume, so the briefing comes back when earlier context is gone. The Overview page previews the exact text; Settings → Agents turns it off. See context.md D-071 *(the maintainer's private design log, kept outside this repository)*.
* **What agents were given** [Implemented]. Every hand-over of reviewed notes — the briefing (the hook sends its agent and session id), `buddy_get_context`, memory search, decisions, and notes attached to a change-impact answer — is recorded in `context_deliveries` + `context_delivery_notes` (when, agent, the agent's own session id, channel, which notes). The request itself (task text, search words, file names) is never stored. Recording follows "Record agent activity" and the session retention period, and deleting sessions deletes it. Shown as "Context Buddy gave this session" on the session timeline (Claude Code fully; Codex only its briefing, because Codex gives Buddy's MCP server no session id), "Given to agents N times" on each note with a "Not given to agents yet" filter, and a weekly figure on Overview. It shows what Buddy *gave*, never whether the agent *used* it. See context.md D-072 *(the maintainer's private design log, kept outside this repository)*.
* **Codex** [Implemented]. Same three pieces. The hook is the same script run with `--agent codex` (registered in `.codex/hooks.json` for five events; Codex has no failure event); the MCP server is registered through `codex mcp add` (Buddy never edits Codex's `config.toml`) with `BUDDY_AGENT=codex`; the wizard shares `settings-edit.ts` and `integrations/common.ts` with the Claude one and is served by the same agent-generic routes. Codex reports no exit code, failure or duration, so a tool call's outcome is nullable end to end and the UI says "not reported". Codex runs only hooks the developer has reviewed (`/hooks`), which the wizard asks for but cannot do. See context.md D-048…D-053 *(the maintainer's private design log, kept outside this repository)*.
* **Planned:** a formal adapter interface (the two integrations share helpers, not a type). No file such as `CLAUDE.md` / `AGENTS.md` is ever modified without explicit user approval.
* Claude Code and Codex hook/MCP formats are **verified against the installed versions** before each adapter (Claude Code 2.1.316 and Codex 0.164/0.166 were used to capture fixtures).

## 10. Code intelligence [Implemented]

`modules/codeintel` reads source with **web-tree-sitter** (WASM; the `.wasm` grammars shipped in `tree-sitter-typescript`, `tree-sitter-javascript`, `tree-sitter-python`) for TypeScript, JavaScript and Python.

* **Pipeline:** after each index completes (or on request) `CodeIntelService` parses files whose size/mtime changed → `extract.ts` pulls out symbols and import specifiers → rows go into `file_symbols` / `file_imports` (no source text is kept) → a *linking* pass resolves every import with `ProjectResolver` (relative, tsconfig `paths`/`baseUrl`/`extends`, workspace packages, Python packages) and `infer.ts` adds test↔source links by file name.
* **Detected vs inferred:** `file_imports` holds only what is in the code; `file_links` only name-based guesses; every API shape and UI label carries the origin.
* **Reading it:** `CodeQueries`/`CodeGraph` build adjacency from the tables per request (module map, file detail, symbol search, dependents by breadth-first search). `ChangeService` combines read-only git (`status`, `diff --numstat`), the graph, linked notes and recorded sessions into a `ChangeAnalysis`; `risk.ts` turns it into an attention score from named rules with evidence. Nothing in the pipeline executes project code or writes to the project.
* **Surfaces:** Codebase page (module graph, symbol search, file inspector), Changes page, and the MCP tools `buddy_get_related_files`, `buddy_check_change_impact`, `buddy_find_symbol`.
* **Limits:** three languages; static imports only; folder-based modules; uncalibrated score. See context.md §8 and §11 *(the maintainer's private design log, kept outside this repository)*.

## 11. Running, packaging and data safety [Implemented]

* **`buddy` command** (`packages/cli`): `start` runs the server from the checkout through `tsx` (serving the built web app) and opens the browser; `doctor` diagnoses the installation and each project's agent connections; `backup`/`restore` copy and replace the database. It talks to a running Buddy over loopback HTTP where one exists and otherwise to the database file through `@buddy/database`.
* **Agent runtime files.** The hook script and a single-file bundle of the MCP server (built by `scripts/build-runtime.mjs` with esbuild) are copied into `<data>/bin/` whenever Buddy starts, and the connect wizards write *those* paths into agent configuration. Agents therefore need only `node` — not `tsx`, not the checkout.
* **Settings** (`app_settings` table): pause recording (enforced by the server, so even a stale hook is harmless) and a session retention period applied immediately and every few hours.
* **Backups:** SQLite's online backup, integrity-checked after writing, newest ten kept in `<data>/backups/data/`. **Restore is offline-only** and keeps the database it replaces; it refuses damaged files and databases from a newer Buddy.
* **Browser tests** (`e2e/`, Playwright with the installed Chrome) start Buddy through the real CLI.
* **Not built:** an installer or standalone package (context.md D-062 *(the maintainer's private design log, kept outside this repository)*), a background-service mode, scheduled backups, other operating systems.


## 12. History and AI reasoning [Implemented]

`modules/intelligence` reads a project's Git history into tables of its own (`kb_*`) and, optionally, has a model reason over it.

* **Collection** (`ingest.ts`, opt-in per project): read-only `git` commands (`for-each-ref`, `rev-parse`, `rev-list`, `merge-base`, `log` including `--remerge-diff` for merge conflicts, `check-mailmap`, `ls-tree`, `cat-file`), streamed and stored in batches, then incremental from the commits already known. A ref watcher starts a run when a branch moves. Stages, each timed in the log (`history_stage`): refs → commits → merge conflicts → people → ref events → derived data (files changed together, fixes and reverts, milestone candidates, branch lines) → docs. Derived data is rebuilt only when reachable commits, refs or the rules (a version number) changed, and is rebuilt by difference: compute in steps that yield to the event loop, then write only what changed, a few thousand rows per transaction, so other requests (agent hooks included) are answered meanwhile. Secret-looking paths are never stored and credentials in commit messages are blanked (`redaction.ts`).
* **Rules, not a model:** milestone candidates (tags, version changes, changelog versions, 30-day pauses), branch lines, co-change pairs, fixes and reverts only as messages state them, and identities resolved by `.mailmap` (other matches are stored as suggestions, never applied). Each result is labelled with how it was found.
* **AI reasoning** (off by default): one OpenAI-compatible client (`openai-compatible.ts`) for local and cloud endpoints, over `node:http`/`node:https` rather than `fetch` (whose 300 s limit on waiting for a reply's headers would cut short a slow local model), never following redirects, reading at most 16 MiB. For a question, evidence is chosen from the stored history by matching words (`context-evidence.ts`), filtered by the project's data controls (`outbound.ts`: kinds of text, excluded paths, secret paths, redaction; nothing goes to a non-loopback endpoint until the project allows it), and fitted to the model's context size. The model must answer in a JSON shape of claims; `claims.ts` drops claims that cite nothing supplied and lowers labels the evidence doesn't support. Answers are stored as insights with their claims and evidence references (not the evidence text) and are marked stale when what they cite changes. Model requests are logged as counts, timings and outcome only.
* **Page data:** besides the state, milestones, branch lines and single commits, `GET /api/projects/:id/intelligence/activity` gives commits per day, week (from Monday) or month by author date in UTC (`activity.ts`: by day up to 120 days of history, by week up to three years, by month beyond; contiguous buckets from the first commit to the latest collection, so quiet time shows as zeros), and `GET /api/projects/:id/intelligence/commit-refs?sha=…` (1 to 100 full ids) gives the subject, date and author of commits an answer cites, leaving out ids it doesn't know. Both answer 409 before the first completed collection.
* **Web** (`apps/web/src/pages/HistoryPage.tsx`, `features/history`): the record (a sentence of counts and the activity chart, plain HTML bars with the milestone candidates as bands, a tooltip and a table view), the timeline of milestone candidates ending in where the project stands, and a separate panel for the model's explanation and questions (tabs kept mounted, so a question being typed or asked survives switching). Selecting a milestone candidate on the chart, the timeline or a claim's evidence selects it everywhere; claims citing it are highlighted.
* **Limits:** the claim check proves a citation exists, not that it supports the claim; evidence is chosen by words, not meaning; renamed files aren't followed; merges carry no file changes. Measured on a 53,000-commit history (Django), see the README for figures.

## 13. Architecture diagrams [Implemented]

`modules/architecture` makes a project's architecture diagram with the configured model and checks it against the code analysis (§10). It needs AI reasoning switched on and a completed code analysis; it doesn't need the Git history. Besides the overview, it draws the inside of any folder component (a *level*), and computes a profile of any component.

* **Input** (`outline.ts`, `prompt.ts`): from the file index and the analysis, never from a model. Code files outside tests, examples, docs, build output and vendored folders are grouped into folders, starting from the module map's modules and splitting the largest into their subfolders (at most 40). Each folder line gives its size, language, the folders its files import (with counts), its outside packages (not Node's built-in modules or Python's standard library) and the exported names of its most-imported files. The README's opening and the developer's instructions follow. Everything passes the project's data controls: folder paths need *file paths* (required), names and packages need *code excerpts*, the README needs *doc text*; excluded and secret-looking paths are left out, and text is redacted. The request is fitted to the context window. Every split into folders (40 down to 6) is tried with full and then shorter lines (the three most-used entries of each list); within one, the README goes first, then the package list, then the smallest folders (counted, not described). The chosen one lists folders holding at least 90% of the code and, among those, the most folders; when none reaches 90%, the one listing the most code.
* **Generation** (`service.ts`): one request in the background per project, a JSON schema for the answer (`proposal.ts`: groups, components with kind, path and packages, arrows with labels, never whether an arrow is real), read leniently, with up to two more attempts when the answer is unusable, each told what was wrong; after an answer cut off at the length limit, the next attempt asks for half as many components and arrows. Logged as counts, timings, outcome and whether it was the overview or a folder (never the path). The retry loop is `ask.ts`, shared with traced flows; `slot.ts` allows one architecture model request at a time per project, a diagram or a flow, and cancels it on shutdown.
* **Check** (`check.ts`): a component's path must be a file or folder in the index, and belongs to one component only (the first to name it); files belong to the most specific component holding them. An arrow end naming a component by its path or label instead of its id is followed when it fits exactly one. Arrows are counted from the import graph between the components' files (and, for a component without a path, from files importing its packages): detected with up to five imports as evidence (one per importing file first), otherwise inferred. An arrow against the imports is turned around; detected dependencies not drawn are added, one arrow per pair; every change is recorded in words.
* **Levels** (`levels.ts`): a level's *scope* is a folder path inside the project (normalised: `\` to `/`, no leading `./` or trailing `/`); it must hold code or a stored view, and excluded or secret-looking paths are refused like everywhere else. A folder with at most 12 code files (`FILE_VIEW_MAX`) is drawn by Buddy, synchronously and without a model: one component per file, labelled with its path inside the folder, arrows from the imports between them (at most 60; the rest are listed as undrawn), descriptions from exported names. A larger folder goes through the same outline, prompt and check as the overview, rooted at the folder (no README; the prompt names the folder and the label the level above gave it, and a path outside the folder is removed). Each component of a level says whether it has an inside, and how it would be made (`inside`: `buddy`, `model` or none).
* **Neighbours:** a level is drawn with the components of the level above that its files import or are imported by: the six with the most imports, the rest folded into *Elsewhere in the project*. They have `role: "neighbour"` and are never parts of the level.
* **Trail:** from the overview down to the level, labelled by the components that were opened (a folder's last segment when the level above was never drawn). Neighbours, trail, `inside` markers and staleness are computed on read, not stored.
* **Storage and staleness:** every view is kept in `architecture_views` (migrations 0020, which copies the earlier `architecture_diagrams` rows as overviews, and 0021, which drops that table): project, scope (`""` for the overview), made by `model` or `buddy`, model and prompt version (none for Buddy's), the checked graph, the changes, coverage, what was sent (counts and switches; none for Buddy's) and the dependencies left undrawn; the newest per scope is shown. On every read the view is re-checked against the current analysis: gone paths, gone imports and new dependencies make it stale, and for a Buddy-drawn level, a file added to the folder.
* **Kept views and comparison** (`compare.ts`): every view of a level is listed in the state (`views`, newest first, at most 100), any can be read by id (`?view=`; an id of another level or project is a 404), and any can be deleted (refused while a flow is being traced on it). A comparison reads the two stored graphs as they were checked when made, so it needs no model and doesn't change with today's code: components are matched by path, pathless ones by label ignoring case; *renamed* means the same path with a new label; dependencies are compared only where the import graph showed them. Removed components come back with ids prefixed `gone:`, which no component id can contain. Only two views of the same level can be compared (409 otherwise).
* **Traced flows** (`trace.ts`, `traces.ts`): on the newest view of a level only. The model gets the view's parts (not its neighbours) as JSON lines (id, label, kind, path, description; descriptions are dropped when they wouldn't fit the context) and the question, and answers with at most 12 steps `{from, to, what}` and what the components can't show; a cut-off answer is asked again for half as many steps. Each step is checked against the view's detected arrows: `detected` with that arrow's imports and evidence, `inside` for a step within one component, otherwise `inferred`, with `reverse` set (and the other direction's evidence) when the imports show the opposite way. An end named by label or path is followed when it fits exactly one part; otherwise the step is left out and the reason kept. Components whose path the data controls hold back are not sent (counted as withheld); file paths must be allowed; the question is redacted before it is sent or stored; the log has counts and timings, never text. Stored in `architecture_traces` (migration 0022: project, view (deleted with it), model, question, checked steps, steps left out, what can't be shown, what was sent as counts). A failed attempt stores nothing; staleness is computed on read (a newer view of the level, or the view being out of date).
* **Profile** (`profile.ts`): for a component's file or folder, from the index and the analysis only: code files, lines and languages; key files (most imported from outside it, tests not counted); likely entry points (code files nothing in the project imports, labelled inferred); exported names of the key files; outside packages; tests inside it and tests elsewhere named after its files (inferred); commits in the last 30 days and the latest, once the history is collected; notes about its files that aren't archived, with status and whether reviewed. Lists are capped and say how many more there are. It is shown on this computer and never sent to a model, so, like the file inspector, it isn't limited by the data controls (secret-looking files are never indexed). It answers in well under a second on Django (874 code files in `django/`).
* **API:** `GET /api/projects/:id/architecture[?path=][&view=]` and `POST` with `{ path?, instructions? }` (200 with the drawn view for a Buddy-drawn level, 202 for a model request; the page polls); `DELETE /api/projects/:id/architecture/views/:viewId`; `GET /api/projects/:id/architecture/compare?from=&to=`; `GET` and `POST` (`{ question }`, 202) `/api/projects/:id/architecture/views/:viewId/traces` and `DELETE /api/projects/:id/architecture/traces/:traceId`; `GET /api/projects/:id/architecture/profile?path=`; `GET /api/projects/:id/codebase/folder?path=` (a folder's indexed files, at most 500); `GET /api/agent/projects/:id/architecture[?path=]` for the MCP tool (no kept views, comparisons or flows for agents), whose `buddy_get_architecture` takes an optional `path` and tells the agent which paths can be opened.
* **Web** (`apps/web/src/features/architecture`): layout by `@dagrejs/dagre` (MIT) with groups as compound nodes, drawn as Buddy's own SVG in the design tokens, each group in one of eight layer colours (`--color-layer-1…8`, declared static so they always reach the page and exports); pan, zoom, fit, full screen, keyboard selection, a details panel with the evidence and the profile. The level is in the address (`?path=`), with a breadcrumb; ▸ marks a component that can be opened (double-click or *Go inside*); neighbours are dashed and lead back up. *Open the code* opens a file in the inspector or a folder in *Files and structure* (`?view=structure&path=`). An older diagram is `?diagram=<id>` and the one it's compared with `?compare=<id>` (`view` is the page's tab); a comparison redraws the diagram with the removed components and lost dependencies added back and marked. A chosen flow lights the arrows it follows with their step numbers and dims the rest; its steps replace the diagram's description in the panel until it is closed (or Escape). `toMermaid` (`@buddy/shared`) writes Mermaid deterministically, escaping every character Mermaid gives a meaning to; SVG and PNG exports are drawn fresh with the theme's colours written in.
* **Limits:** components, names and descriptions are the model's reading; only arrows are checked (a Buddy-drawn level has no model reading at all). Imports show dependencies inside the code, not calls over a network, a queue or the file system, which stay inferred. Languages are those of §10.
