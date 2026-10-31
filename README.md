# Buddy

**Your coding agent's memory, map and mission control.**

Buddy is a local-first intelligence layer that runs alongside coding agents such as Claude Code. It keeps what matters about a project — decisions, conventions, lessons, the shape of the code — and makes that history available to you and your agent. Buddy is not a coding agent and never changes your code.

> **Status:** early development — Phases 0–4 done. You can register local projects, see live Git state, get an index of each project's files (secret-looking files skipped), and keep a searchable memory of decisions, conventions and lessons per project. **Claude Code** can read that memory and suggest notes through Buddy's MCP server, and Buddy shows what each Claude Code session did (files read and changed, commands, test results) on a live timeline — without storing prompts, command text, output or file contents. The **Integrations** page connects Claude Code with a preview, a backup and a clean disconnect. Codex, code and change analysis, and packaging are not built yet. See `docs/ROADMAP.md`.

## Quick start
```
pnpm install
pnpm dev          # then open http://127.0.0.1:5173
```
Full setup, commands and troubleshooting: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## Documentation
| File | What it is |
|---|---|
| [`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md) | Product vision and requirements |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System design and security model |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Phases, risks, spec contradictions, open decisions |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) | How to run, test and extend |
| [`context.md`](context.md) | Living project memory: state, decisions and why |
| [`CLAUDE.md`](CLAUDE.md) | Instructions for Claude Code working in this repo |
