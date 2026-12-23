# Changelog

All notable changes to Buddy are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Until 1.0.0, a minor version (0.x.0) may include breaking changes; they are listed under **Changed** with what to do.

## [Unreleased]

### Added

- **History:** *Collect the history* reads a project's Git history (read-only, in the background, kept up to date as branches move, pausable) and the History page shows the record (counts and a chart of commits over the project's whole life), a timeline of milestone candidates cut by fixed rules (dates, areas touched, people, merges, what ended each, quiet spells), where the project stands (including branches not merged), and what the collected history can't show. A model's explanation and answers sit in a panel of their own, with each claim's evidence listed by name. Secret-looking file names are never stored and credentials in commit messages are blanked.
- **AI reasoning (optional, off by default):** connect any OpenAI-compatible endpoint (a local server such as Ollama or LM Studio, or a cloud service) to have the project explained and to ask questions about its history. Answers are claims, each citing its evidence with a label (documented, observed, inferred, hypothetical) and a confidence level with its reason. Buddy drops claims that cite nothing it supplied, relabels a claim whose label doesn't fit the kind of evidence it cites, lowers one whose evidence doesn't mention what it says (naming the missing words), and marks answers out of date when their evidence changes. Questions about who, how it started, what's recent, merges or how it developed are answered from counts Buddy works out from the whole history, which answers cite and the page opens. Settings recommends a model of about 7B parameters or more (smaller ones made up reasons in Buddy's tests), and requests wait up to 300 s by default. Per-project data controls choose what may be sent; a cloud endpoint gets nothing until allowed.

- **Architecture diagram:** the Codebase page opens on a diagram of the project's components and how they depend on each other. The model you set up for AI reasoning proposes and names the components from Buddy's description of the code; Buddy checks every path against the project and decides every arrow from the imports (solid when the code shows it, dashed and marked inferred when it doesn't), adds dependencies the model left out, and lists every change it made. Select a component to see the imports behind its arrows. Pan, zoom, full screen, copy as Mermaid, download as SVG or PNG. Marked out of date when the code no longer matches. Agents can read it with the new `buddy_get_architecture` tool.
- **Inside a component:** go inside any folder component of the architecture diagram (double-click, or *Go inside*). A folder of 12 code files or fewer is drawn by Buddy from its files and imports, at once and with no model; a larger one is drawn by the model and checked like the overview. The components around it are shown faint, a breadcrumb leads back, the address keeps the level, and every view made is kept. Each group has its own colour, and the model may now propose up to 30 components and 60 arrows (Buddy still adds the ones the code shows). Selecting a component shows a profile computed from the code (size, key files, likely entry points, exports, packages, tests, recent changes, your notes), and *Open the code* opens its file or lists its folder in *Files and structure*. `buddy_get_architecture` takes a folder's `path`.

- **Earlier diagrams and comparison:** every diagram of a level can be picked from a list, deleted (after a confirmation), or compared with an older one of the same level: added, renamed and removed components are marked on the diagram (removed ones drawn back faint) and listed with the dependencies the imports showed in one and not the other. No model is involved.
- **Trace a flow:** ask how something happens across a diagram's components; the model names the steps and Buddy checks each one against the imports (found in the code, inferred, or the code shows the reverse), leaves out steps naming something that isn't a component, and lights the path on the diagram. Flows are kept with their diagram until deleted and say when it has been replaced. Not exposed to agents.

- **Needs your attention:** one list on Overview of what needs you — the latest recorded test run when it failed, an agent touching a secret-looking file, uncommitted changes that score high or touch a recorded decision, suggested notes awaiting review, and notes whose files are gone. Computed on request; only dismissals are stored.
- **Dismiss an attention item:** each item has *Dismiss* with a reason (dealt with, not useful, wrong). A dismissed item stays hidden while its evidence is unchanged, is listed under *Show dismissed* with its reason and can be restored, and comes back, marked as such, when its evidence changes. A dismissal of an item that changed since it was shown is refused.
- **Renamed files in notes:** when the collected history shows that a file a note names was renamed, the note, Attention and the context given to agents say "renamed to …" with the file's current name, instead of calling it gone.
- **Unrecorded activity:** when Buddy isn't running and the hook's 2 MB backlog fills up, the hook counts the events it drops (counts and times only), and the Integrations page says how many weren't recorded and when.
- **Answer-quality benchmark for contributors:** `pnpm --filter @buddy/server bench` checks the claim check and the evidence answers get on a fixed repository, with a scripted model, in about ten seconds.
- **Suggest notes from your docs:** Memory → *Suggest from docs* offers sections of `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, design sections of the README and accepted ADRs as notes. Rule-based, read-only; chosen ones wait for your review like an agent's suggestion.
- **Decisions a change touches:** the Changes page and the change-impact tool list the decisions, restrictions, architecture notes and conventions linked to files you changed, quoting them, so the change can be checked against them.
- **Automatic re-indexing:** Buddy watches project folders and re-indexes (and re-analyses) shortly after files change. Settings → Indexing turns it off.

### Changed

- **A new design for the web app** (replaces the three looks described below):
  - A top bar replaces the sidebar: the project switcher with its branch, the six project screens as tabs, and Integrations, Settings and the service's status at the right. On narrow windows every screen is in a menu.
  - A dark teal palette with one mint accent for selection and the main action. Lavender marks what a model wrote, amber what needs you, green what passed and rose what failed.
  - **Overview** puts the project, what needs you and a small map side by side, above one timeline of commits, agent sessions, notes and findings. A count that couldn't be read shows a dash and the reason, never a zero.
  - **Sessions** has a list by day with search, a timeline whose events open in place, and a panel with what Buddy gave the agent, the files, commands and tests, and what couldn't be recorded.
  - **Memory** reads as a handbook: suggestions to review first, then chapters by kind. Each note shows where it came from and whether agents have received it.
  - **Codebase** opens a selected component as a lens with its connections around it.
  - **Changes** lists the changed files, explains the whole change or one file, and opens each point of the attention score to its evidence.
  - **History** is one timeline. Selecting a period shows its Git record, with the model's reading kept apart.
  - **Integrations** shows each check on its own and what is left to do, and works out "Connected" from those checks.
  - **Settings** opens with a table of where each kind of data goes with your current settings, and says which settings cover every project.
  - **Welcome** says what Buddy changes and what it doesn't before you add a project.
- **Connecting an agent names the file first:** the connect and disconnect dialogs say which file in your repository changes and how, and that Codex's MCP registration covers all your projects.
- **A shorter retention period asks first.** Choosing a period no longer saves it, and one that would delete sessions needs a confirmation.
- **AI reasoning no longer calls a model local:** Settings says only whether the endpoint is on this computer, once checked, and warns about model names that look like Ollama's cloud models.
- **A quieter, more open web app** (superseded above; kept the workspace layout below, its sidebar and its one-job-per-colour rule):
  - A neutral graphite palette. Primary buttons are off-white ink; a glacier blue marks selection, focus and links. Periwinkle still marks what a model said or inferred, amber what needs you, green what is healthy and rose what failed.
  - Pages are open instead of stacked in boxes. Sections sit under a heading and a hairline, columns meet at a hairline, and what needs you is a band ruled down its left side. Counts read as figures, not tiles, and tags are words, not pills.
  - The sidebar recedes, with smaller icons and a dimmer ground.
  - Overview uses the whole width at large sizes, with recent commits grouped by day beside Codebase, Memory and Agents.
  - Memory reads like a document. Before a note is chosen, it shows how many notes there are, how many wait for review or were never given to an agent, and how agents get them.
  - Codebase puts the find box, the diagram and its details in one frame, and a component's group colour is a mark inside its left edge.
  - Changes shows the attention score's reasons beside it. Integrations shows both agents side by side. Settings reads as one page beside its section list.
  - Up and Down move through the Memory and Sessions lists, opening each one. A session's timeline can show times as the clock or as time since it started.
  - Every page, address, filter and action works as before.
- **A workspace layout for the web app (superseded above):**
  - A sidebar replaces the top bar. It groups the screens as Workspace (Overview, Sessions, Memory), Intelligence (Codebase, Changes, History) and Configuration (Integrations, Settings), and it collapses to icons. On small screens it opens as a drawer. A "Skip to content" link comes first for the keyboard.
  - New palette: deep blue-grey with a mint accent. Each colour has one job: mint for selection and actions, periwinkle for what a model said or inferred, amber for what needs you, green for healthy, coral for failures.
  - What needs you is now a tinted callout sized to its importance, not a giant headline.
  - Overview reads as a command centre. Memory is a three-pane library with a list of kinds. Changes puts tests and notes beside the files. Integrations shows one panel per agent. Settings has an index of its sections.
  - **Exploring the architecture diagram:**
    - Hover a component to light its neighbours and see a summary.
    - Click an arrow to see whether the code shows it (the imports behind it) or only the model drew it, and why it might still be right.
    - Find a component by name.
    - A minimap shows while part of the diagram is out of view; Escape steps back.
  - Every page, address, filter and action works as before.
- **A new look for the web app (superseded above by the workspace layout, which keeps its fonts and its one-job-per-colour rule):** navigation moves from the sidebar to a top bar (icons and names, the project switcher showing the project's path, and the service status). The palette is olive and warm yellow instead of violet on navy, set in Schibsted Grotesk with Commit Mono for code (both self-hosted, OFL), with larger, higher-contrast text. Each colour has one job: yellow marks what needs you, green what's healthy, orange-red what failed. On every screen, what needs you comes first in large type with the button that resolves it — the first attention item on Overview, notes waiting for review on Memory, a high change score on Changes, a diagram that can't be made on Codebase, a failed test run in a session, a failed history collection, an agent connection that needs repair — and everything else sits quieter below. Suggested notes can be read and verified straight from Overview. Loading states say what is loading. Chart and diagram colours were rechecked for colour-blind readers. Nothing else changed: the same pages, data, actions and addresses.

- **Stricter claim check:** a claim marked documented or observed is now lowered, with the reason shown, when its evidence lacks a commit hash, number, date or file name it states, doesn't give the reason it states ("because …"), names someone who wrote none of the commits it cites, or rests on a commit that was later reverted.

### Fixed

- Buddy's own check of Claude Code's connection was recorded as an empty session. It isn't any more; sessions recorded that way before are left as they are.
- When Buddy's answer to a change was lost, the app could say it failed though it was made. It now reads what is saved before saying what happened, or says it isn't known.
- The README and the welcome page said Buddy never changes a repository and that nothing leaves your computer. Connecting an agent for one project writes a settings file in it, and agents send what Buddy gives them to their own services.
- Commit messages of a repository whose Git log output is set to Latin-1 were stored as replacement characters.

- An AI reasoning endpoint set to Buddy's own address is refused when saved, and an address that answers with a web page is reported as such ("not a model server") instead of as a model that can't list its models or give structured output.
- An architecture answer cut off at the model's length limit is asked for again with fewer parts, instead of the same request failing three times.
- AI reasoning no longer gives up on a model that takes more than five minutes to answer: requests now wait as long as the timeout set in Settings (up to 600 s).
- `pnpm install` no longer compiles `better-sqlite3` from source; its bundled prebuilt binaries are used, so no C++ toolchain is needed.

### Security

- Read-only Git access is now enforced in code: only read-only subcommands run, and options that would write (`--output`, a ref-moving `symbolic-ref`) are refused before Git starts.
- A repository's own `core.fsmonitor`, diff `textconv` or `diff.external` setting could make Git run a program while Buddy read the repository. Buddy now turns these off for its own Git commands. See [the security and privacy review](docs/SECURITY_AND_PRIVACY_REVIEW.md).

## [0.1.0] — 2026-11-02

The first version. Buddy runs from a checkout on Windows; macOS and Linux are untested.

### Added

- **Projects:** register a local folder by path; live Git summary (branch, changes, recent commits), read-only.
- **Indexing:** background file index that honours `.gitignore`, never reads secret-looking files, and updates incrementally.
- **Memory:** decisions, conventions, lessons, known issues, restrictions and architecture notes, with full-text search, pinning, archiving, related files and stale-file warnings.
- **Agents (MCP):** a local MCP server with eight tools — project context for a task, memory search, decisions, project overview, suggesting a note (held for your review), related files, change impact and symbol search. Agents only ever see notes you have reviewed.
- **Claude Code and Codex:** connect wizards that preview every change, back up first, edit minimally and can disconnect cleanly; hooks that record what each session did — tools, files, command categories, test results — without prompts, command text, output or file contents.
- **Session briefing:** when a session starts, connected agents get a short briefing with your project description, the stack, and your reviewed restrictions and pinned notes. Previewable on Overview; can be switched off. Verified with Claude Code; documented but not yet observed for Codex.
- **What agents were given:** each session shows which notes Buddy handed it; each note shows how often it reached an agent; a filter lists notes no agent has received.
- **Code intelligence:** TypeScript, JavaScript and Python symbols and imports via tree-sitter; a module map; what depends on a file; what uncommitted changes could affect, with a rule-based attention score that always lists its reasons and is not a probability.
- **Privacy and data:** pause recording, session retention, delete all sessions; checked backups and offline, undoable restore.
- **The `buddy` command:** `start`, `doctor`, `backup`, `restore`.

[Unreleased]: https://github.com/AtharvVatsal/Buddy/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/AtharvVatsal/Buddy/releases/tag/v0.1.0
