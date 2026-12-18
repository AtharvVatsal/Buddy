import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConnectPlan, ConnectResult, HooksState, IntegrationScope, IntegrationStatus, PlanStep, Verification } from "@buddy/shared";
import { AppError } from "../../../lib/errors";
import type { RuntimePaths } from "../../../runtime"
import { defaultDataDir, DEFAULT_PORT } from "../../../config";
import type { ProjectService } from "../../projects/service";
import type { SessionService } from "../../sessions/service";
import { backupFile, fwd, HOOK_CHECK_MESSAGES, isGitIgnored, readSettingsFile, runHookCheck, Serial, writeAtomic } from "../common";
import { applyHooks, CODEX_HOOKS, HOOK_MARKER, inspectHooks, previewBlock, removeHooks, SettingsShapeError, stringifySettings } from "../claude/settings-edit";
import type { CodexCli, CodexMcpInfo } from "./cli";
import { readDroppedEvents } from "../dropped-events";

export const MCP_SERVER_NAME = "buddy";

export interface CodexIntegrationOptions {
  projects: Pick<ProjectService, "getRootPath">;
  sessions: Pick<SessionService, "list">;
  cli: CodexCli;
  /** Buddy's own data folder and port — what the hook and MCP server must be told if they differ from the defaults. */
  dataDir: string;
  port: number;
  /** Where Codex keeps its configuration (`CODEX_HOME`, default ~/.codex). */
  codexHome?: string | undefined;
  homeDir?: string;
  /** The Buddy repository root, where the hook script and MCP server live. */
  repoRoot?: string;
  nodeBin?: string;
  /** Runtime files kept in Buddy's data folder. When present, agents are pointed at them instead of at the checkout. */
  runtime?: RuntimePaths | null;
}

/** What Buddy asks the developer to do inside Codex: it will not run a hook the developer has not reviewed. */
const REVIEW_HOOKS = "Open Codex in this project and review Buddy's hooks (the /hooks command in the Codex CLI). Codex runs only hooks you have trusted, so nothing is recorded until you do.";
const TRUST_PROJECT = "Codex loads a project's .codex folder only for projects you have trusted in Codex.";

/**
 * The Codex counterpart of the Claude Code wizard, with the same promises: show exactly what will change, back
 * files up, make the minimum edit, verify, undo only what Buddy added. Differences that matter:
 *  - hooks live in `hooks.json` (project: `<project>/.codex/hooks.json`, user: `$CODEX_HOME/hooks.json`) and are
 *    plain JSON, so Buddy edits them; `config.toml` (where Codex keeps MCP servers) is only ever changed by
 *    Codex's own `codex mcp add`;
 *  - Codex registers MCP servers for all projects (there is no per-project registration);
 *  - Codex runs only hooks the developer has reviewed, which Buddy cannot and must not do for them;
 *  - Codex gives Buddy no way to test an MCP server, so that part is "registered", not "connected".
 */
export class CodexIntegration {
  private readonly home: string;
  private readonly codexDir: string;
  private readonly repoRoot: string;
  private readonly serial = new Serial();

  constructor(private readonly o: CodexIntegrationOptions) {
    this.home = o.homeDir ?? homedir();
    this.codexDir = o.codexHome ?? join(this.home, ".codex");
    this.repoRoot = o.repoRoot ?? fileURLToPath(new URL("../../../../../../", import.meta.url));
  }

  // ---- locations -----------------------------------------------------------

  private hooksFile(scope: IntegrationScope, projectRoot: string): string {
    return scope === "project" ? join(projectRoot, ".codex", "hooks.json") : join(this.codexDir, "hooks.json");
  }

  private get hookScript(): string {
    return this.o.runtime ? fwd(this.o.runtime.hookScript) : fwd(join(this.repoRoot, "packages", "hook", HOOK_MARKER));
  }

  private get mcpEntry(): string[] {
    if (this.o.runtime?.mcpBundle) return [this.o.nodeBin ?? "node", fwd(this.o.runtime.mcpBundle)];
    return [this.o.nodeBin ?? "node", fwd(join(this.repoRoot, "packages", "mcp", "node_modules", "tsx", "dist", "cli.mjs")), fwd(join(this.repoRoot, "packages", "mcp", "src", "main.ts"))];
  }

  /** The command Codex runs for a hook event. Flags (not env prefixes) so it works in any shell. */
  private hookCommand = (event: string): string => {
    const flags = [resolve(this.o.dataDir) !== resolve(defaultDataDir()) ? `--data-dir "${fwd(this.o.dataDir)}"` : "", this.o.port !== DEFAULT_PORT ? `--port ${this.o.port}` : ""].filter(Boolean);
    return [`${this.o.nodeBin ?? "node"} "${this.hookScript}"`, event, "--agent codex", ...flags].join(" ");
  };

  private mcpEnv(): Record<string, string> {
    // BUDDY_AGENT fixes who suggested notes are attributed to, rather than trusting whatever name the MCP client announces.
    return { BUDDY_DATA_DIR: fwd(resolve(this.o.dataDir)), BUDDY_AGENT: "codex", ...(this.o.port !== DEFAULT_PORT ? { BUDDY_PORT: String(this.o.port) } : {}) };
  }

  /** Paths go into config files and command lines; refuse anything that could break out of the quoting. */
  private assertSafePaths(): void {
    for (const p of [this.hookScript, ...this.mcpEntry, fwd(this.o.dataDir)]) {
      if (/["\r\n\0`$%]/.test(p)) throw AppError.validation(`Buddy's install path contains a character that can't be used safely in a command ("${p}"). Move Buddy to a simpler path.`);
    }
  }

  /** Is the registration in Codex's config the one Buddy would write today? */
  private mcpMatches(info: Extract<CodexMcpInfo, { exists: true }>): boolean {
    const [command, ...args] = this.mcpEntry;
    const want = this.mcpEnv();
    return info.command === command && info.args.length === args.length && info.args.every((a, i) => fwd(a) === args[i]) && Object.entries(want).every(([k, v]) => info.env[k] !== undefined && fwd(info.env[k]!) === v);
  }

  // ---- reading -------------------------------------------------------------

  private mcpStatus(mcp: CodexMcpInfo): IntegrationStatus["mcp"] {
    if (mcp.exists === null) return { state: "unknown", scope: null, detail: mcp.detail };
    if (mcp.exists === false) return { state: "missing", scope: null, detail: null };
    if (!mcp.enabled) return { state: "failed", scope: "user", detail: "The Buddy MCP server is registered but switched off in Codex." };
    if (!this.mcpMatches(mcp)) return { state: "failed", scope: "user", detail: "Registered, but it points at a different Buddy location. Reconnect to update it." };
    return { state: "registered", scope: "user", detail: null };
  }

  async status(projectId: string): Promise<IntegrationStatus> {
    const root = this.o.projects.getRootPath(projectId);
    const [version, mcp] = await Promise.all([this.o.cli.version(), this.o.cli.mcpGet(MCP_SERVER_NAME)]);

    const hooks = {} as IntegrationStatus["hooks"];
    for (const scope of ["project", "user"] as const) {
      const file = this.hooksFile(scope, root);
      const { exists, parsed } = await readSettingsFile(file);
      const state: HooksState = !exists ? "missing" : !parsed.ok ? "unreadable" : inspectHooks(parsed.value, this.hookCommand, CODEX_HOOKS);
      hooks[scope] = { file, state };
    }
    const hooksOn = (["project", "user"] as const).some((s) => ["installed", "outdated", "partial"].includes(hooks[s].state));
    const mcpStatus = this.mcpStatus(mcp);
    const mcpOn = mcp.exists === true;
    const last = this.o.sessions.list(projectId, 100).find((s) => s.agent === "codex");

    return {
      installed: version !== null,
      version,
      hooks,
      mcp: mcpStatus,
      overall: hooksOn && mcpOn ? "connected" : hooksOn || mcpOn ? "partial" : "not_connected",
      lastSession: last ? { state: last.state, lastEventAt: last.lastEventAt } : null,
      droppedEvents: readDroppedEvents(this.o.dataDir, "codex"),
    };
  }

  // ---- planning ------------------------------------------------------------

  async plan(projectId: string, scope: IntegrationScope): Promise<ConnectPlan> {
    this.assertSafePaths();
    const root = this.o.projects.getRootPath(projectId);
    const file = this.hooksFile(scope, root);
    const { exists, parsed } = await readSettingsFile(file);
    if (!parsed.ok) throw AppError.validation(`Buddy will not edit ${file}: it ${parsed.error}. Fix or remove it, then try again.`);

    let changes: string[];
    try {
      changes = applyHooks(parsed.value, this.hookCommand, CODEX_HOOKS).changes;
    } catch (err) {
      if (err instanceof SettingsShapeError) throw AppError.validation(`Buddy will not edit ${file}: ${err.message}.`);
      throw err;
    }

    const warnings: string[] = [];
    const willBackUp: string[] = [];
    if (exists) willBackUp.push(file);

    const [version, mcp] = await Promise.all([this.o.cli.version(), this.o.cli.mcpGet(MCP_SERVER_NAME)]);
    const mcpAvailable = version !== null;
    if (!mcpAvailable) warnings.push("The `codex` command was not found, so the MCP server can't be registered. Hooks can still be set up; install the Codex command line and connect again to add the MCP server.");
    if (!existsSync(this.mcpEntry[1]!)) warnings.push(`The MCP server's launcher was not found at ${this.mcpEntry[1]}. Run \`pnpm install\` in the Buddy folder first.`);

    if (scope === "project") {
      if (!exists) changes.unshift(`Create ${basename(dirname(file))}/${basename(file)} in the project`);
      const ignored = await isGitIgnored(root, file);
      if (ignored === false) warnings.push("This file is not git-ignored in the project, and it contains paths specific to this computer. Add `.codex/hooks.json` to the project's .gitignore so it is not committed.");
      warnings.push(TRUST_PROJECT);
    } else {
      warnings.push("These hooks run for every project you open in Codex. Buddy ignores projects you haven't added to it, but the hook still starts (about a tenth of a second per event).");
    }
    warnings.push("Codex does not tell Buddy whether a tool call succeeded or what a command's exit code was. Buddy shows those calls as \"result not reported\" instead of guessing.");
    if (mcpAvailable) {
      warnings.push("Codex registers MCP servers for all your projects (there is no per-project registration). The Buddy server only answers for folders you have added to Buddy.");
      willBackUp.push(join(this.codexDir, "config.toml"));
    }

    const replacing = mcp.exists === true;
    const mcpCommand = `codex mcp add ${MCP_SERVER_NAME} ${Object.entries(this.mcpEnv()).map(([k, v]) => `--env ${k}=${v}`).join(" ")} -- ${this.mcpEntry.join(" ")}`;

    const steps: PlanStep[] = [
      {
        id: "hooks",
        title: "Record what Codex does",
        detail: `Adds ${changes.filter((c) => !c.startsWith("Create")).length} hooks to ${file}. They send Buddy only the tool used, a command category and — for file edits — a project-relative path; never prompts, commands, output or file contents.`,
        available: true,
        file,
        fileExists: exists,
        after: previewBlock(this.hookCommand, CODEX_HOOKS),
        changes,
      },
      {
        id: "mcp",
        title: "Let Codex read and suggest project memory",
        detail: mcpAvailable ? `Registers the "${MCP_SERVER_NAME}" MCP server in Codex's configuration, using Codex's own \`codex mcp add\` command. Buddy does not edit config.toml itself.` : "Unavailable: the `codex` command was not found.",
        available: mcpAvailable,
        after: mcpCommand,
        changes: mcpAvailable ? [replacing ? `Replace the existing "${MCP_SERVER_NAME}" registration` : `Register the "${MCP_SERVER_NAME}" MCP server`] : [],
      },
    ];
    return { scope, steps, warnings, willBackUp, afterwards: [REVIEW_HOOKS] };
  }

  // ---- doing ---------------------------------------------------------------

  connect(projectId: string, scope: IntegrationScope): Promise<ConnectResult> {
    return this.serial.run(async () => {
      const plan = await this.plan(projectId, scope); // also validates the target file
      const root = this.o.projects.getRootPath(projectId);
      const file = this.hooksFile(scope, root);
      const steps: ConnectResult["steps"] = [];
      const backups: string[] = [];

      for (const target of plan.willBackUp) {
        const copy = await this.backup(target);
        if (copy) backups.push(copy);
      }

      try {
        const { parsed } = await readSettingsFile(file);
        if (!parsed.ok) throw new Error(parsed.error);
        const { settings } = applyHooks(parsed.value, this.hookCommand, CODEX_HOOKS);
        await writeAtomic(file, stringifySettings(settings, parsed));
        steps.push({ id: "hooks", ok: true, message: `Hooks written to ${file}.` });
      } catch (err) {
        steps.push({ id: "hooks", ok: false, message: `Could not write the hooks: ${err instanceof Error ? err.message : "unknown error"}.` });
      }

      const mcpStep = plan.steps.find((s) => s.id === "mcp")!;
      if (!mcpStep.available) {
        steps.push({ id: "mcp", ok: false, message: "Skipped: the `codex` command was not found." });
      } else {
        const existing = await this.o.cli.mcpGet(MCP_SERVER_NAME);
        if (existing.exists === true) await this.o.cli.mcpRemove(MCP_SERVER_NAME);
        const added = await this.o.cli.mcpAdd(MCP_SERVER_NAME, this.mcpEnv(), this.mcpEntry);
        steps.push({ id: "mcp", ok: added.ok, message: added.ok ? "MCP server registered." : `Could not register the MCP server: ${added.message}` });
      }

      const verification = await this.verifyInternal(root, scope);
      const status = await this.status(projectId);
      return { ok: steps.every((s) => s.ok) && verification.hooks.ok && verification.mcp.ok, steps, backups, verification, status, afterwards: [REVIEW_HOOKS] };
    });
  }

  disconnect(projectId: string, scope: IntegrationScope): Promise<ConnectResult> {
    return this.serial.run(async () => {
      const root = this.o.projects.getRootPath(projectId);
      const file = this.hooksFile(scope, root);
      const steps: ConnectResult["steps"] = [];
      const backups: string[] = [];

      const { exists, parsed } = await readSettingsFile(file);
      if (!exists) {
        steps.push({ id: "hooks", ok: true, message: "No hooks file; nothing to remove." });
      } else if (!parsed.ok) {
        steps.push({ id: "hooks", ok: false, message: `Left ${file} alone: it ${parsed.error}.` });
      } else {
        try {
          const { settings, removed } = removeHooks(parsed.value);
          if (removed > 0) {
            const copy = await this.backup(file);
            if (copy) backups.push(copy);
            await writeAtomic(file, stringifySettings(settings, parsed));
          }
          steps.push({ id: "hooks", ok: true, message: removed > 0 ? `Removed ${removed} Buddy hook${removed === 1 ? "" : "s"} from ${file}. Your other hooks were left as they were.` : "No Buddy hooks were present." });
        } catch (err) {
          steps.push({ id: "hooks", ok: false, message: `Could not remove the hooks: ${err instanceof SettingsShapeError ? err.message : "unknown error"}.` });
        }
      }

      // Codex has one MCP registration for every project. Removing it while disconnecting a single project would
      // silently cut the others off, so only "all projects" removes it; a project disconnect says how to.
      const info = await this.o.cli.mcpGet(MCP_SERVER_NAME);
      if (info.exists === true && scope === "user") {
        const copy = await this.backup(join(this.codexDir, "config.toml"));
        if (copy) backups.push(copy);
        const removed = await this.o.cli.mcpRemove(MCP_SERVER_NAME);
        steps.push({ id: "mcp", ok: removed.ok, message: removed.ok ? "MCP server unregistered." : `Could not unregister the MCP server: ${removed.message}` });
      } else if (info.exists === true) {
        steps.push({ id: "mcp", ok: true, message: "The MCP server was left registered because Codex shares it between all projects. Disconnect \"All my projects\" to remove it, or run `codex mcp remove buddy`." });
      } else {
        steps.push({ id: "mcp", ok: true, message: info.exists === null ? "Could not check the MCP server (the `codex` command was unavailable)." : "No Buddy MCP server was registered." });
      }

      return { ok: steps.every((s) => s.ok), steps, backups, verification: null, status: await this.status(projectId), afterwards: [] };
    });
  }

  verify(projectId: string): Promise<Verification> {
    return this.serial.run(async () => {
      const root = this.o.projects.getRootPath(projectId);
      const status = await this.status(projectId);
      const scope: IntegrationScope = status.hooks.project.state !== "missing" ? "project" : "user";
      return this.verifyInternal(root, scope);
    });
  }

  /**
   * Proves what can be proven: the hook can reach Buddy and Buddy recognises this folder; Codex's config holds the
   * server Buddy would write. It cannot prove that Codex *runs* the hooks (that needs the developer's review in
   * Codex) or that the MCP server starts; the Sessions page shows the first real event.
   */
  private async verifyInternal(root: string, scope: IntegrationScope): Promise<Verification> {
    const file = this.hooksFile(scope, root);
    const { parsed } = await readSettingsFile(file);
    const state = parsed.ok ? inspectHooks(parsed.value, this.hookCommand, CODEX_HOOKS) : "unreadable";

    let hooks: Verification["hooks"];
    if (state !== "installed") {
      hooks = { ok: false, message: state === "missing" ? "No Buddy hooks are installed." : state === "unreadable" ? "The hooks file can't be read." : "The hooks are only partly installed or point somewhere else." };
    } else {
      const r = await runHookCheck({ nodeBin: this.o.nodeBin ?? "node", hookScript: this.hookScript, dataDir: this.o.dataDir, port: this.o.port, cwd: root });
      hooks = r.ok ? { ok: true, message: `The hook reached Buddy and recognised this folder as "${r.project}". Codex still has to be told to trust the hooks.` } : { ok: false, message: HOOK_CHECK_MESSAGES[r.reason] };
    }

    const mcp = await this.o.cli.mcpGet(MCP_SERVER_NAME);
    const status = mcp.exists === true ? this.mcpStatus(mcp) : null;
    const mcpResult: Verification["mcp"] =
      mcp.exists === true && status
        ? status.state === "registered"
          ? { ok: true, message: "The Buddy MCP server is registered in Codex and switched on. Codex starts it when a session begins; Buddy can't test that from outside." }
          : { ok: false, message: status.detail ?? "The Buddy MCP server is registered but not usable." }
        : mcp.exists === false
          ? { ok: false, message: "The Buddy MCP server is not registered." }
          : { ok: false, message: (mcp as { detail: string }).detail };
    return { hooks, mcp: mcpResult };
  }

  private backup = (file: string) => backupFile(this.o.dataDir, "codex", file);
}
