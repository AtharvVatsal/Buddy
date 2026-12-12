# Changelog

All notable changes to Buddy are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Until 1.0.0, a minor version (0.x.0) may include breaking changes; they are listed under **Changed** with what to do.

## [Unreleased]

### Added

- **Needs your attention:** one list on Overview of what needs you — the latest recorded test run when it failed, an agent touching a secret-looking file, uncommitted changes that score high or touch a recorded decision, suggested notes awaiting review, and notes whose files are gone. Computed on request; nothing is stored.
- **Suggest notes from your docs:** Memory → *Suggest from docs* offers sections of `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, design sections of the README and accepted ADRs as notes. Rule-based, read-only; chosen ones wait for your review like an agent's suggestion.
- **Decisions a change touches:** the Changes page and the change-impact tool list the decisions, restrictions, architecture notes and conventions linked to files you changed, quoting them, so the change can be checked against them.
- **Automatic re-indexing:** Buddy watches project folders and re-indexes (and re-analyses) shortly after files change. Settings → Indexing turns it off.

### Fixed

- `pnpm install` no longer compiles `better-sqlite3` from source; its bundled prebuilt binaries are used, so no C++ toolchain is needed.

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
