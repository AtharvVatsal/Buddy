# Buddy

**Your coding agent's memory, map and mission control.**

Buddy is a local-first intelligence layer that runs alongside coding agents such as Claude Code. It keeps what matters about a project — decisions, conventions, lessons, the shape of the code — and makes that history available to you and your agent. Buddy is not a coding agent and never changes your code.

> **Status:** early development — Phases 0–1 done. You can register local projects, see live Git state, and get an index of each project's files (languages, lines, folders) with secret-looking files skipped. Memory and agent integrations are not built yet. See `docs/ROADMAP.md`.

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
