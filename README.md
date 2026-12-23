# Buddy

[![CI](https://github.com/AtharvVatsal/Buddy/actions/workflows/ci.yml/badge.svg)](https://github.com/AtharvVatsal/Buddy/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Your coding agent's memory, map and mission control.**

Buddy is a local-first companion for AI coding agents such as **Claude Code** and **Codex**. It remembers what matters about your project — decisions, conventions, lessons, the shape of the code — hands that knowledge to your agent when a session starts, and shows you what each agent session actually did.

Buddy is **not** a coding agent. It never writes or changes your code, and it keeps what it learns on your computer.

> **Status: 0.1.0, early.** Everything below is built and tested, and Buddy is usable day to day **from a checkout on Windows**. macOS and Linux are covered by CI but haven't been used in practice yet. There is no installer or npm package yet. See [What isn't built yet](#what-isnt-built-yet).

---

## Contents

- [Why Buddy](#why-buddy)
- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [Getting started](#getting-started)
- [Connecting Claude Code and Codex](#connecting-claude-code-and-codex)
- [Privacy and security](#privacy-and-security)
- [The `buddy` command](#the-buddy-command)
- [Configuration and data](#configuration-and-data)
- [Supported agents and platforms](#supported-agents-and-platforms)
- [What isn't built yet](#what-isnt-built-yet)
- [Development](#development)
- [License](#license)

---

## Why Buddy

Coding agents start every session knowing nothing about your project. You explain the architecture again, remind them of the rule they broke last week, and hope they don't undo a decision made three sessions ago. Meanwhile you can't easily see what an agent touched, which tests it ran, or what its changes might break.

Buddy keeps that knowledge in one place on your machine and puts it in front of the agent — and in front of you:

- **Memory** that survives between sessions and between agents.
- **A briefing** handed to the agent before your first message.
- **A record** of what each agent session did, without storing your prompts or code.
- **A map** of how your code depends on itself, and what uncommitted changes could affect.
- **A history** of how the project came to be, read from Git, and, if you connect a model, explanations checked claim by claim against that history.

The guiding rule is *evidence, not opinion*: Buddy shows where everything it says comes from, labels guesses as guesses, and never presents a heuristic as a fact.

---

## What it does

### Project memory

Write down what a new session would otherwise have to be told again. Each note has a kind:

| Kind | For example |
|---|---|
| **Decision** | "Use PostgreSQL for orders — we need transactions." |
| **Restriction** | "Never run state-changing git commands against a user's repo." |
| **Convention** | "API errors are `{ error: { code, message } }`." |
| **Architecture** | "The MCP server and hooks are thin HTTP clients of one core process." |
| **Debugging lesson** | "Fastify skips plugin hooks for unknown URLs — use an app-wide hook." |
| **Known issue** | "Large repos make the first analysis slow." |

Notes can be pinned, marked outdated or archived, and linked to files. Full-text search (SQLite FTS5) looks through titles, text and reasons, with stemming — "authenticating" finds "authentication". When a linked file disappears from the project, the note warns you it may be stale. While you type a new note, Buddy points out existing ones with the same title.

**Start from your docs.** *Suggest from docs* reads your `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, the design sections of your README and your accepted decision records (ADRs), and offers their sections as notes — by fixed rules, without changing the files. The ones you pick wait for review like an agent's suggestion.

**Agents can only suggest.** When an agent saves a note, it waits in a review queue and is invisible to every agent until you approve it — so a confused or prompt-injected agent can't plant instructions for the next session.

### Session briefing

When a Claude Code or Codex session starts, Buddy's hook hands the agent a short briefing before your first message:

- **About this project** — a few sentences you write once (Buddy can draft them from your README).
- **How it's built** — languages, the packages your code uses most, and the main folders, from Buddy's own analysis.
- **Your rules** — reviewed restrictions and pinned notes.
- A pointer to ask Buddy for anything else relevant to the task.

It is written as plain statements of fact, capped at 6,000 characters, and sent again after the agent compacts its conversation. The Overview page shows the exact text under **What agents see at start**, and Settings can switch it off. If Buddy isn't running, the agent simply starts without it.

### Context on demand (MCP)

Buddy runs a local [MCP](https://modelcontextprotocol.io) server with nine tools the agent can call:

| Tool | What the agent gets |
|---|---|
| `buddy_get_context` | The notes relevant to a task or a set of files, each with the reason it was chosen |
| `buddy_search_memory` | Notes matching a search |
| `buddy_get_decisions` | Decisions and restrictions, optionally on a topic |
| `buddy_get_project_overview` | Branch, file and language counts, how many notes exist |
| `buddy_remember` | Suggest a new note (held for your review) |
| `buddy_get_related_files` | What a file imports, what uses it, and its tests |
| `buddy_check_change_impact` | What a set of changed files could affect |
| `buddy_find_symbol` | Where a function, class or type is defined |
| `buddy_get_architecture` | The architecture diagram, if you have made one: components, their folders, and which arrows the code's imports show. With a folder's `path`, the inside of that component |

Everything the tools return is framed as reference information, never as instructions, and only notes you have reviewed are ever included. If Buddy is down, the tools say so politely and the agent carries on.

### What each session did

Buddy's hook records agent activity as it happens and turns it into a session timeline:

- which tools ran, which project files were read or changed, how long things took;
- each shell command's **kind** (test, build, lint, install, git…) and whether it failed;
- the latest test result after the last change;
- a warning when the agent touched a file whose name looks like it holds secrets.

**It never records prompts, the agent's replies, command text, command output or file contents.** The hook builds each record field by field from an allowlist, and the server checks it again.

### What agents were given

Buddy also records which notes it handed to which session — through the briefing or any tool — so you can see:

- on each session: *"Briefing at session start · 2 notes"*, *"Asked for context · 4 notes"*, with links to the notes;
- on each note: *"Given to agents 3 times, most recently 2 hours ago"*, or *"Never given to an agent"*;
- a filter for notes no agent has ever received — candidates for a better title, a linked file, or a pin;
- on Overview: how many notes reached agents this week, and which sessions got none.

Buddy can see what it **gave**; it can't see whether the model **used** it, and never claims it did. What the agent asked for (task text, search words) is not stored.

### Code intelligence

Buddy reads **TypeScript, JavaScript and Python** with [tree-sitter](https://tree-sitter.github.io) and builds a dependency graph:

- **Symbols** — functions, classes, methods, interfaces, types, enums, constants — with symbol search.
- **Imports resolved like the real tools do**: relative paths, `tsconfig` paths and `baseUrl`, workspace packages, and Python's module search. Checked against `tsc --traceResolution` (466 of 466 edges) and Python's own import machinery on 577 standard-library files (2,422 of 2,422).
- **Detected vs inferred**: an import found in the code is *detected*; a test linked to a source file only by name is *inferred*. The UI and the agent tools always say which.
- **A module map** — a layered graph of how the project's folders depend on each other.
- **A file inspector** — what a file defines, imports, what uses it and its tests.

The index and the analysis **update themselves** a moment after files change (Buddy watches the project folder; Settings → Indexing turns this off). Only changed files are re-read.

### Change impact

The **Changes** page looks at your uncommitted work (read-only `git status` and `git diff`):

- which files depend on what you changed, up to three steps away;
- which tests are related, and whether a test run was seen since the change;
- **decisions the change touches** — restrictions, decisions, architecture notes and conventions linked to the changed files, quoted so you (or the agent, through the impact tool) can check the change against them. Buddy can't tell whether a change agrees with a note, only that it touches what the note is about;
- other notes linked to the changed files;
- an **attention score** from 0 to 100.

The score is a set of transparent rules — sensitive areas such as auth or payments, database or API files, how many files depend on the change, its size, code without tests, tests not run or failing, earlier problems in the same files. Every point comes with its evidence, what Buddy couldn't see is listed, and the score is explicitly **not a probability** that anything will break. The weights are a starting point, not yet calibrated against real outcomes.

### History

When you choose *Collect the history* for a project, Buddy reads its Git history: every commit a branch or tag reaches, with its message, author, date and changed files, plus the project's README, instruction files and decision records. Git is only ever read. Collection runs in the background, keeps up as branches move, and can be paused. The **History** page then shows:

- **The record:** how many commits, by how many contributors, since when; branches, tags, merges, fixes and docs read; and a chart of commits per day, week or month over the project's whole life, with the milestone candidates marked under it. Busy stretches and long pauses show at a glance. The counts are also available as a table.
- **How it developed:** milestone candidates on a timeline, which are stretches of the main branch cut by fixed rules (tags, version changes in a manifest or changelog, pauses of 30 days or more). For each one: its dates and commit count, the areas of the code it touched most, who worked on it, the branches merged in, new areas, and its first and last commit (open either one). What ended it (a tag or a version) and long quiet spells are drawn between them. They are candidates, not confirmed releases. Select one on the chart or the timeline to see it on the other.
- **Where it stands:** the current branch, uncommitted changes, the latest commit, and branches not merged into the main branch.
- **What this history can't show:** commits no branch reaches, the file changes inside merges, renamed files, and remote branches newer than your last fetch (Buddy never fetches).

All of this comes from rules, not a model. The collected history is also the evidence AI reasoning works from.

**How long it takes.** Measured on a laptop CPU (Intel Core i5-12500H) with Django's full history (53,000 commits, 528 tags): the first collection took under 3 minutes at a peak of about 700 MB, and Buddy kept answering agents meanwhile (the longest pause was 1.5 s). Later runs read only new commits; with nothing new, a run took 4 s. Projects with a few hundred commits are collected in about 2 s.

### AI reasoning (optional)

AI reasoning is off until you turn it on in Settings and point it at a model. Any endpoint with the OpenAI-compatible chat API works: a local server such as [Ollama](https://ollama.com) or LM Studio, or a cloud service. Once it's on, the History page can, in a panel of its own beside the record (so a model's words are never mixed with what Git shows):

- **Explain what the project is**, how it got here and where it stands.
- **Answer questions** about the history ("why was X built this way?", "when did Y change?"), with follow-ups in a conversation.

Answers are shown as separate claims, never as one block of text. Each claim:

- cites the commits, docs, notes, milestone candidates or counts it rests on, listed by name (a commit by its message and date); you can open each one, and a cited milestone candidate is shown on the timeline, which in turn says how many claims cite it;
- is labelled **documented** (a cited message, doc or note says it), **observed** (the cited history shows it), **inferred** or **hypothetical**;
- has a confidence level with the reason for it, never a percentage.

**Counts from the whole history.** Questions such as "who has worked on this?", "how did it start?", "what changed most recently?", "are merges used?" or "how did it develop?" can't be answered from a few commits that happen to share their words. So Buddy also sends counts it works out from the whole collected history (every commit a branch or tag reaches): commits and their dates, people and how many commits each made, merge commits per year, branches and tags. Depending on the question, it also sends the first or latest commits, or puts the milestone candidates first. A claim can cite the counts, and you can open them from the answer.

Buddy checks every claim before showing it:

- A claim that cites nothing Buddy supplied is dropped.
- A label must fit the kind of evidence cited. Something written (a commit message, doc or note) makes a claim *documented*; the history itself (commits, files, milestone candidates, counts) makes it *observed*. Buddy relabels a claim that mixes the two up.
- A documented or observed claim whose evidence doesn't mention most of its key words is lowered to *inferred*, with low confidence and the missing words named. High confidence needs nearly all of them, whatever the label.

The page says when Buddy relabelled or lowered a claim. What the evidence doesn't establish is listed separately. You can confirm or reject each answer, and answers are marked out of date when the history they rest on changes.

**What a citation doesn't prove.** The word check is a rough guard, not understanding. It catches a claim whose evidence doesn't mention what it says, such as a made-up reason or a wrong date. A claim can still repeat its evidence's words and get it wrong ("X replaced Y" from a commit that mentions both). Read the cited evidence before relying on an answer.

**What to expect from small local models.** We checked every claim by hand in answers about three real projects, before and after the checks and counts above. With a 7B model (Mistral), 70% of the claims were backed by what they cited and 13% weren't (64% and 23% before), and 94% of the claims Buddy left documented or observed were right (70% before). The answers covered more of the facts we expected (35, up from 24) and contradicted fewer (7, down from 14). A 1.5B model (Qwen 2.5) backed only a third of its claims and kept making up reasons. Buddy now lowers most of those to inferred, but the answers stay poor, and one in seven ran past its length limit. Even the 7B model sometimes went along with a false premise ("why did Buddy move from PostgreSQL to SQLite?"). So Settings recommends a model of about 7B parameters or more. On a CPU, that takes one to two minutes per answer, and Buddy waits up to five minutes by default. Treat answers as pointers into the history, not as findings.

**What is sent.** Only what the question needs, chosen from the collected history, within the model's context size. Per project, you choose which kinds of text may be sent: commit messages, file paths, doc text, note text and code excerpts. A local endpoint (one whose address resolves only to this computer) may receive all of them by default. A cloud endpoint receives nothing until you allow it for the project, and then only the kinds you switch on. Secret-looking files are never sent, and keys, tokens and passwords found in text are blanked first. You can also exclude paths.

### Architecture diagram (with AI reasoning)

The Codebase page opens on a diagram of the project's architecture: its main components, how they are grouped, and how they depend on each other. You make it with a button. Every diagram you make is kept, and the newest is shown.

The model you set up for AI reasoning proposes the components and names them, working from a description Buddy builds of the code: folders with their size and language, which folders import which, the outside packages each uses, and, when the data controls allow, exported names and the README's opening. Buddy then checks the proposal against the code before showing it:

- **Every arrow is decided by the imports, not by the model.** An arrow the imports show is drawn solid, with the imports behind it to open. An arrow only the model drew is dashed and marked *inferred, not in the code*. An arrow pointing against the imports is turned around.
- **Dependencies the model left out are added**, marked as added by Buddy.
- **Paths must exist.** A component's folder or file is checked against the project's files; one that isn't there is removed. A folder belongs to one component only, since the code can't tell which of its files would be whose. An outside service counts as confirmed only when the code imports a package for it.
- **Every change is listed** next to the diagram, along with how much of the code the components cover and what was sent to the model.
- **It says when it's out of date**: when a component's folder is gone, an import it drew is gone, or two components start depending on each other.

Each group has its own colour. Click a component to see its description, its folder and each arrow in and out with the imports behind it, and a profile Buddy computes from the code:

- its size and languages, its key files (the ones the rest of the project imports most) and its likely entry points (files nothing imports, marked as inferred from the imports);
- the names its key files export and the outside packages it uses;
- its tests, inside it or named after its files elsewhere (the second kind is inferred);
- how often it changed in the last 30 days, once you've collected the project's history;
- your notes and decisions about its files, with whether you've reviewed them.

**Open the code** shows a file in the file inspector and a folder in *Files and structure*, as a list of its files.

**Go inside** (or double-click) a component marked ▸ to see its own parts. A folder of 12 code files or fewer is drawn by Buddy at once, from its files and the imports between them, with no model. A larger one is drawn like the overview: the model names its parts and Buddy checks them, and every path must lie inside the folder. Around the inside, the busiest components it connects to are drawn faint and dashed; click one to go back up. A breadcrumb shows where you are, and the address keeps it, so the browser's back button and a link work. Each level is kept and marked out of date on its own.

**Earlier diagrams** of a level stay until you delete them. Pick one from the list above the diagram to see it again, or delete the one shown (after a confirmation; the flows traced on it go with it). *Compare with…* puts an older diagram of the same level next to the one shown: components are matched by their folder or file (ones without a path by name), and the diagram marks what was added, renamed and removed, with removed components drawn back as faint dashed boxes; *What changed* lists them, and the dependencies the imports showed in one diagram and not the other. Arrows only the model drew aren't compared, since they can change between two answers without the code changing.

**Trace a flow** asks how something happens across the diagram's components ("How does an order get saved?"). The model answers with steps from one component to the next, and Buddy checks each step against the arrows the imports showed:

- **found in the code** when the first component imports the second, with the imports to open;
- **inferred, not in the code** when the imports show nothing between them, and **inferred: the code shows the reverse** when they show the opposite direction (the step is kept as the model gave it, never turned around);
- **left out**, with the reason, when it names something that isn't a component of the diagram.

The steps are numbered in the panel and along the arrows they follow; the rest of the diagram dims. Flows are traced on the newest diagram of a level, through the same data controls as the diagram, with the question's secrets blanked; each one is kept with its diagram until you delete it, and says when its diagram has been replaced or is out of date. As with the components, the steps' wording is the model's.

You can pan, zoom, fit, view it full screen, copy it as [Mermaid](https://mermaid.js.org), or download it as SVG or PNG. You can also add instructions for the model ("focus on how a payment flows").

Like answers, the components and their descriptions are the model's reading of the code: a small model may name things oddly, merge parts that belong apart, or describe a part wrongly. What the diagram shows as solid is checked; the rest isn't. With a 7B model on a CPU, making one takes a few minutes; the inside of a large folder can take longer, and when an answer is cut off for length Buddy asks again for fewer parts. Without AI reasoning, the *Files and structure* tab still has the module map, drawn from the code alone.

### Needs your attention

The Overview opens with one list of what needs you, gathered from the other pages: the latest recorded test run if it failed, an agent touching a secret-looking file, uncommitted changes that score high or touch a recorded decision, suggested notes awaiting review, and notes whose linked files are gone. Each item says why it's there and links to where to deal with it; it disappears once its cause is gone.

### Your data, your control

- **Pause recording** at any time; Buddy then ignores agent activity.
- **Retention**: keep sessions 7, 30, 90 or 365 days, or until you delete them. A shorter period asks first, because saving it deletes older sessions in every project.
- **Delete** one session or all of a project's sessions.
- **Back up** from Settings or `buddy backup` — a consistent, integrity-checked copy; the newest ten are kept.
- **Restore** with `buddy restore` while Buddy is stopped; the database it replaces is kept, so a restore can be undone.

---

## How it works

```mermaid
flowchart LR
  subgraph agent["Your coding agent"]
    CC["Claude Code / Codex"]
    HOOK["Buddy hook<br/>(one short process per event)"]
    MCP["Buddy MCP server<br/>(stdio)"]
  end
  subgraph core["Buddy (one local process)"]
    API["HTTP API on 127.0.0.1:47321"]
    MOD["Projects · Index · Memory · Sessions<br/>Code analysis · Changes · History · Settings"]
    DB[("SQLite<br/>buddy.db")]
  end
  UI["Web app in your browser"]
  REPO["Your project folder<br/>(code and Git are only read)"]

  CC -- "hook events" --> HOOK
  HOOK -- "allowlisted activity · briefing request" --> API
  HOOK -- "briefing (session start)" --> CC
  CC <-->|tool calls| MCP
  MCP -- "token-protected requests" --> API
  UI --> API
  API --> MOD --> DB
  MOD -- "file list, tree-sitter, git status, git log" --> REPO
  LLM["Model endpoint you choose<br/>(optional)"]
  MOD -. "AI reasoning: allowed evidence only" .-> LLM
```

- **One core process** (Node.js, Fastify, SQLite via Drizzle) serves the API and the web app. No cloud, no accounts, no background services of its own. The only outbound requests go to a model endpoint, and only if you set up AI reasoning.
- **The hook** is a small plain-JavaScript script the agent runs for each event. It has a short timeout and **always exits successfully**, so a problem in Buddy can never break your agent's session. If Buddy is down, it queues events on disk and delivers them later.
- **The MCP server** is a single bundled file the agent starts. It asks the core for answers over local HTTP with a token.
- Buddy keeps its own copies of the hook and MCP server in its data folder, so moving or updating the checkout doesn't break your agent's configuration.

---

## Getting started

### Requirements

- **Node.js 22 or newer**
- **pnpm 10** — `npm i -g pnpm@10`, or `corepack pnpm@10 <command>` without installing
- **Git**
- For agents: [Claude Code](https://docs.claude.com/en/docs/claude-code) and/or [Codex](https://github.com/openai/codex)

### Install and run

```bash
git clone https://github.com/AtharvVatsal/Buddy.git
cd Buddy
pnpm install
pnpm build                              # the web app and the single-file MCP server
node packages/cli/bin/buddy.mjs start   # starts Buddy and opens http://127.0.0.1:47321
```

To have a `buddy` command on your PATH, run `pnpm link --global` inside `packages/cli`.

### First steps

1. **Add a project** — paste the absolute path of a project folder. Buddy indexes it in the background and then analyses the code. Registering never writes anything into the folder.
2. **Describe it** — on Overview, press *Write a description* and write a few sentences, or start from your README there with *Start from README*.
3. **Write a few notes** — the decisions and rules you keep repeating to agents.
4. **Connect your agent** — see below.
5. **Work as usual.** Afterwards, open **Sessions** to see what happened and what Buddy gave the agent.

To update later: `git pull`, `pnpm install`, `pnpm build`, then restart Buddy.

---

## Connecting Claude Code and Codex

Open **Integrations** and press **Connect** on the agent's card. The wizard:

1. **Previews** every change — the exact text it would write, every file it would touch, and where it would back each one up. Nothing changes until you confirm.
2. **Backs up** each file first.
3. **Edits minimally** — Buddy's entries are added as separate, tagged groups; your own settings are left alone. Files it can't fully parse are refused, never rewritten.
4. **Registers the MCP server** with the agent's own command (`claude mcp add` / `codex mcp add`) rather than editing private config files.
5. **Verifies** that the hook reaches Buddy and the MCP server starts.

**Disconnect** removes only what Buddy added. You can connect **this project** only (recommended) or **all projects**.

**Codex note:** Codex only runs hooks you have reviewed. After connecting, open Codex and approve Buddy's hooks with `/hooks`. Codex reports less than Claude Code (no exit codes, failures or durations), so Buddy shows those as *"not reported"* rather than guessing.

---

## Privacy and security

Buddy is built to be safe to leave running next to your work. The [security and privacy review](docs/SECURITY_AND_PRIVACY_REVIEW.md) lists each threat, the control and the test that checks it.

| | |
|---|---|
| **Local only** | The API listens on `127.0.0.1` only and rejects requests whose `Host` or `Origin` isn't Buddy's own, which blocks DNS-rebinding and cross-site requests from web pages you visit. |
| **Agent access** | Everything agents call lives under `/api/agent/` and needs a random 256-bit token stored in Buddy's data folder. Browsers can't use it, even with the token. |
| **What agents can do** | Read reviewed notes and code facts; suggest notes. They can't edit, delete, approve or read unreviewed notes. |
| **Secrets** | Files that look like credentials (`.env`, keys, certificates, cloud credentials…) are never opened or stored — not even their names. |
| **No content stored** | No agent prompts, replies, command text, command output or file contents are stored. The index holds file metadata, symbols and import specifiers only. If you collect a project's history, commit messages and changed-file names are stored (secret-looking names are never stored, and credentials in messages are blanked). Questions you ask AI reasoning and its answers are stored until you delete them; the evidence sent with a question is not. An architecture diagram is stored with counts of what was sent, never the text; a traced flow is stored with its question (secrets blanked) and the model's steps, until you delete it. |
| **Models** | AI reasoning is off by default. It sends nothing to a cloud endpoint unless you allow it per project, and then only the kinds of text you choose. An API key is kept in a file of its own that only your user account can read: never in the database, in backups or in the browser. Model requests are logged as counts and timings only. |
| **Your repository** | Git access is read-only. Buddy never writes into a project folder except, with your confirmation, the agent settings file the connect wizard previews. |
| **Fail-open** | Hooks time out quickly and always succeed; MCP tools answer with a plain message when Buddy is unavailable. |

---

## The `buddy` command

```text
buddy start [--port 47321] [--data-dir <dir>] [--no-open]   run Buddy and open it in the browser
buddy doctor                                                check the whole setup and say how to fix problems
buddy backup                                                write a checked copy of the database
buddy restore <file> [--yes]                                replace the database with a backup (Buddy must be stopped)
buddy --version
```

`buddy doctor` checks Node.js, the data folder, the database, whether Buddy is running, the web app build, the agent files, Git, the `claude` and `codex` commands, and each project's connections.

---

## Configuration and data

| Variable | Default | Meaning |
|---|---|---|
| `BUDDY_PORT` | `47321` | Port of the local API and web app (always on `127.0.0.1`) |
| `BUDDY_DATA_DIR` | see below | Where Buddy keeps its database, backups and agent files |

Command-line flags take precedence over these variables.

**Data folder:** `%APPDATA%\Buddy` on Windows, `~/Library/Application Support/Buddy` on macOS, `$XDG_DATA_HOME/buddy` (or `~/.local/share/buddy`) on Linux. It holds `buddy.db`, `backups/`, the agent token, `bin/` with the hook and MCP server agents run, and `secrets/` with a model API key if you set one.

---

## Supported agents and platforms

| | Status |
|---|---|
| **Claude Code** | Verified with 2.1.316: hooks, MCP, the connect wizard and the session briefing, in real sessions |
| **Codex** | Verified with 0.164: hooks, MCP and the connect wizard. The session briefing follows Codex's documented format but hasn't been seen working yet, and hooks didn't run in automated tests with 0.166 |
| **Windows** | Developed and tested here |
| **macOS, Linux** | Unit and browser tests run in CI; not yet used in practice |
| **Languages analysed** | TypeScript, TSX, JavaScript, Python |
| **Browser** | Tested in Google Chrome |

---

## What isn't built yet

- An installer, npm package or desktop app — Buddy runs from a checkout.
- Running as a background service — closing the terminal stops Buddy (hooks queue events until it's back).
- Languages beyond TypeScript, JavaScript and Python; call graphs; semantic (embedding) search.
- A calibrated attention score — the weights are informed judgement.
- Telling which names and emails belong to one person, beyond the repository's `.mailmap`: History records likely matches (same name, or the same email name at another domain) as suggestions and doesn't apply them, so one person can count as several contributors.
- Search by meaning (embeddings) for AI reasoning: evidence is chosen by matching words.
- Scheduled or human-readable (JSON/Markdown) backups; encryption of backups.
- Light theme, notifications, per-project recording settings.

See the [changelog](CHANGELOG.md) for what each version contains.

---

## Development

A pnpm workspace in TypeScript. Internal packages are consumed as source, so there is no per-package build step.

```text
apps/server        the core: Fastify API, modules (projects, indexing, memory, sessions, code analysis, …)
apps/web           the web app: React, Vite, Tailwind CSS, TanStack Query
packages/shared    the API contract as Zod schemas, shared by server and web
packages/database  SQLite schema, migrations (drizzle-kit) and backups
packages/hook      the hook script agents run (plain JavaScript, no dependencies)
packages/mcp       the MCP server (bundled into one file by `pnpm build`)
packages/cli       the `buddy` command
e2e                browser tests (Playwright with the installed Chrome)
```

```bash
pnpm dev           # API on :47321 and the web app on http://127.0.0.1:5173, data in ./.buddy-data
pnpm typecheck     # TypeScript in every package
pnpm test          # unit and integration tests (Vitest) in every package
pnpm test:e2e      # build, then the browser tests in Google Chrome
pnpm build         # the web app and the MCP bundle
pnpm db:generate   # a new migration after changing packages/database/src/schema.ts
```

Server tests run the real app against an in-memory database and real temporary Git repositories. A dedicated test upgrades a database from every schema version that has shipped, so existing data survives every release. CI runs all of it on Windows, macOS and Linux.

---

## License

[MIT](LICENSE) © 2026 Atharv Vatsal
