# Buddy

[![CI](https://github.com/AtharvVatsal/Buddy/actions/workflows/ci.yml/badge.svg)](https://github.com/AtharvVatsal/Buddy/actions/workflows/ci.yml)

**Your coding agent's memory, map and mission control.**

Buddy is a local-first intelligence layer that runs alongside coding agents such as Claude Code. It keeps what matters about a project — decisions, conventions, lessons, the shape of the code — and makes that history available to you and your agent. Buddy is not a coding agent and never changes your code.

> **Status:** all seven planned phases are built; Buddy is usable day to day **from a checkout on Windows** (other systems untested). It indexes your projects, keeps a searchable memory of decisions and lessons, serves it to Claude Code and Codex through MCP, hands a connected agent a short project briefing (your description, the stack, your reviewed rules) when each session starts, shows which notes reached which agent session (and which never have), shows what each agent session did without storing prompts, command text, output or file contents, reads TypeScript, JavaScript and Python to show how code depends on itself and what your uncommitted changes could affect (with a rule-based score that always lists its reasons), and lets you pause recording, set how long sessions are kept, and back up or restore its database. Agents are wired to files Buddy keeps in its own data folder, so moving the checkout doesn't break them. Not built: an installer or packaged app, scheduled/readable backups, a calibrated risk score, other languages. See [`CHANGELOG.md`](CHANGELOG.md) for what each version contains.

## Quick start

```
pnpm install
pnpm build                              # the web app, and the single-file MCP server agents start
node packages/cli/bin/buddy.mjs start  # runs Buddy and opens it in your browser
```

`pnpm link --global` inside `packages/cli` puts the command on your PATH as `buddy` (`buddy start`, `buddy doctor`, `buddy backup`, `buddy restore <file>`). For development: `pnpm dev` and open http://127.0.0.1:5173.

Requirements: Node.js 22 or newer, pnpm 10, Git. Checks: `pnpm typecheck`, `pnpm test`, and `pnpm test:e2e` (browser tests in an installed Google Chrome).

## Documentation
| File | What it is |
|---|---|
| [`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md) | Product vision and requirements |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System design and security model |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed in each version |

## License

[MIT](LICENSE) © 2026 Atharv Vatsal
