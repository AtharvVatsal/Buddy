import { execFile } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClaudeStatus, ConnectPlan, ConnectResult, HooksState, IntegrationScope, PlanStep, Verification } from "@buddy/shared";
import { AppError } from "../../../lib/errors";
import { defaultDataDir, DEFAULT_PORT } from "../../../config";
import { runGit } from "../../git/run-git";
import type { ProjectService } from "../../projects/service";
import type { SessionService } from "../../sessions/service";
import type { ClaudeCli } from "./cli";
import { applyHooks, HOOK_MARKER, inspectHooks, parseSettings, previewBlock, removeHooks, SettingsShapeError, stringifySettings, type ParseResult, type Settings } from "./settings-edit";

export const MCP_SERVER_NAME = "buddy";
const BACKUPS_KEPT = 30;

export interface ClaudeIntegrationOptions {
  projects: Pick<ProjectService, "getRootPath">;
  sessions: Pick<SessionService, "list">;
  cli: ClaudeCli;
  /** Buddy's own data folder and port — what the hook and MCP server must be told if they differ from the defaults. */
  dataDir: string;
  port: number;
  /** Where Claude Code keeps its configuration. Defaults to ~/.claude (and ~/.claude.json); `CLAUDE_CONFIG_DIR` moves both. */
  claudeConfigDir?: string | undefined;
  homeDir?: string;
  /** The Buddy repository root, where the hook script and MCP server live. */
  repoRoot?: string;
  nodeBin?: string;
}

const fwd = (p: string) => p.replaceAll("\\", "/");

/**
 * The connect wizard's brains: shows exactly what will change, backs files up, makes the minimum edit,
 * verifies, and can undo only what Buddy added. It never edits a file it cannot parse, never writes a path
 * received from a client, and never touches anything inside a project except the one file Claude Code itself
 * designates for personal settings (`.claude/settings.local.json`).
 */
export class ClaudeIntegration {
  private readonly home: string;
  private readonly repoRoot: string;
  private readonly claudeConfigDir: string | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly o: ClaudeIntegrationOptions) {
    this.home = o.homeDir ?? homedir();
    this.claudeConfigDir = o.claudeConfigDir;
    this.repoRoot = o.repoRoot ?? fileURLToPath(new URL("../../../../../../", import.meta.url));
  }

  // ---- locations -----------------------------------------------------------

  private settingsFile(scope: IntegrationScope, projectRoot: string): string {
    return scope === "project" ? join(projectRoot, ".claude", "settings.local.json") : join(this.claudeConfigDir ?? join(this.home, ".claude"), "settings.json");
  }

  /** Claude Code's own state file, where `claude mcp add` records servers. */
  private claudeJson(): string {
    return this.claudeConfigDir ? join(this.claudeConfigDir, ".claude.json") : join(this.home, ".claude.json");
  }

  private get hookScript(): string {
    return fwd(join(this.repoRoot, "packages", "hook", HOOK_MARKER));
  }

  private get mcpEntry(): string[] {
    return [this.o.nodeBin ?? "node", fwd(join(this.repoRoot, "packages", "mcp", "node_modules", "tsx", "dist", "cli.mjs")), fwd(join(this.repoRoot, "packages", "mcp", "src", "main.ts"))];
  }

  /** The command Claude Code runs for a hook event. Flags (not env prefixes) so it works in any shell. */
  private hookCommand = (event: string): string => {
    const flags = [resolve(this.o.dataDir) !== resolve(defaultDataDir()) ? `--data-dir "${fwd(this.o.dataDir)}"` : "", this.o.port !== DEFAULT_PORT ? `--port ${this.o.port}` : ""].filter(Boolean);
    return [`${this.o.nodeBin ?? "node"} "${this.hookScript}"`, event, ...flags].join(" ");
  };

  private mcpEnv(): Record<string, string> {
    return { BUDDY_DATA_DIR: fwd(resolve(this.o.dataDir)), ...(this.o.port !== DEFAULT_PORT ? { BUDDY_PORT: String(this.o.port) } : {}) };
  }

  /** Paths go into config files and command lines; refuse anything that could break out of the quoting. */
  private assertSafePaths(): void {
    for (const p of [this.hookScript, ...this.mcpEntry, fwd(this.o.dataDir)]) {
      if (/["\r\n\0`$%]/.test(p)) throw AppError.validation(`Buddy's install path contains a character that can't be used safely in a command ("${p}"). Move Buddy to a simpler path.`);
    }
  }

  // ---- reading -------------------------------------------------------------

  private async readSettings(file: string): Promise<{ exists: boolean; text: string; parsed: ParseResult }> {
    try {
      const text = await readFile(file, "utf8");
      return { exists: true, text, parsed: parseSettings(text) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { exists: false, text: "", parsed: parseSettings("") };
      return { exists: true, text: "", parsed: { ok: false, error: `could not be read (${(err as NodeJS.ErrnoException).code ?? "error"})` } };
    }
  }

  async status(projectId: string): Promise<ClaudeStatus> {
    const root = this.o.projects.getRootPath(projectId);
    const [version, mcp] = await Promise.all([this.o.cli.version(), this.o.cli.mcpGet(root, MCP_SERVER_NAME)]);

    const hooks = {} as ClaudeStatus["hooks"];
    for (const scope of ["project", "user"] as const) {
      const file = this.settingsFile(scope, root);
      const { exists, parsed } = await this.readSettings(file);
      const state: HooksState = !exists ? "missing" : !parsed.ok ? "unreadable" : inspectHooks(parsed.value, this.hookCommand);
      hooks[scope] = { file, state };
    }

    const hooksOn = (["project", "user"] as const).some((s) => hooks[s].state === "installed" || hooks[s].state === "outdated" || hooks[s].state === "partial");
    const mcpState = mcp.exists === true ? mcp.state : mcp.exists === false ? "missing" : "unknown";
    const mcpOn = mcp.exists === true;
    const last = this.o.sessions.list(projectId, 1)[0];

    return {
      installed: version !== null,
      version,
      hooks,
      mcp: { state: mcpState, scope: mcp.exists === true ? mcp.scope : null, detail: mcp.exists === true ? mcp.detail : mcp.exists === null ? mcp.detail : null },
      overall: hooksOn && mcpOn ? "connected" : hooksOn || mcpOn ? "partial" : "not_connected",
      lastSession: last ? { state: last.state, lastEventAt: last.lastEventAt } : null,
    };
  }

  // ---- planning ------------------------------------------------------------

  async plan(projectId: string, scope: IntegrationScope): Promise<ConnectPlan> {
    this.assertSafePaths();
    const root = this.o.projects.getRootPath(projectId);
    const file = this.settingsFile(scope, root);
    const { exists, parsed } = await this.readSettings(file);
    if (!parsed.ok) throw AppError.validation(`Buddy will not edit ${file}: it ${parsed.error}. Fix or remove it, then try again.`);

    let changes: string[];
    try {
      changes = applyHooks(parsed.value, this.hookCommand).changes;
    } catch (err) {
      if (err instanceof SettingsShapeError) throw AppError.validation(`Buddy will not edit ${file}: ${err.message}.`);
      throw err;
    }

    const warnings: string[] = [];
    const willBackUp: string[] = [];
    if (exists) willBackUp.push(file);

    const [version, mcp] = await Promise.all([this.o.cli.version(), this.o.cli.mcpGet(root, MCP_SERVER_NAME)]);
    const mcpAvailable = version !== null;
    if (!mcpAvailable) warnings.push("The `claude` command was not found, so the MCP server can't be registered. Hooks can still be set up; install Claude Code's command line and connect again to add the MCP server.");
    if (!existsSync(this.mcpEntry[1]!)) warnings.push(`The MCP server's launcher was not found at ${this.mcpEntry[1]}. Run \`pnpm install\` in the Buddy folder first.`);

    if (scope === "project") {
      if (!exists) changes.unshift(`Create ${basename(dirname(file))}/${basename(file)} in the project`);
      const ignored = await this.isGitIgnored(root, file);
      if (ignored === false) warnings.push("This file is not git-ignored in the project, and it contains paths specific to this computer. Add `.claude/settings.local.json` to the project's .gitignore so it is not committed.");
    } else {
      warnings.push("These hooks run for every project you open in Claude Code. Buddy ignores projects you haven't added to it, but the hook still starts (about a tenth of a second per event).");
    }
    if (mcpAvailable && mcp.exists === true && mcp.scope === "other") warnings.push("A `buddy` MCP server is already registered in a place Buddy doesn't manage (for example a project .mcp.json). Registering another may duplicate it.");
    if (mcpAvailable) willBackUp.push(this.claudeJson());

    const replacing = mcp.exists === true && mcp.scope === (scope === "project" ? "project" : "user");
    const mcpCommand = `claude mcp add ${MCP_SERVER_NAME} -s ${scope === "project" ? "local" : "user"} ${Object.entries(this.mcpEnv()).map(([k, v]) => `-e ${k}=${v}`).join(" ")} -- ${this.mcpEntry.join(" ")}`;

    const steps: PlanStep[] = [
      {
        id: "hooks",
        title: "Record what Claude Code does",
        detail: `Adds ${changes.filter((c) => !c.startsWith("Create")).length} hooks to ${file}. They send Buddy only the tool used, a project-relative file path, a command category and its exit code — never prompts, commands, output or file contents.`,
        available: true,
        file,
        fileExists: exists,
        after: previewBlock(this.hookCommand),
        changes,
      },
      {
        id: "mcp",
        title: "Let Claude read and suggest project memory",
        detail: mcpAvailable ? `Registers the "${MCP_SERVER_NAME}" MCP server with Claude Code (${scope === "project" ? "this project only" : "all projects"}).` : "Unavailable: the `claude` command was not found.",
        available: mcpAvailable,
        after: mcpCommand,
        changes: mcpAvailable ? [replacing ? `Replace the existing "${MCP_SERVER_NAME}" registration` : `Register the "${MCP_SERVER_NAME}" MCP server`] : [],
      },
    ];
    return { scope, steps, warnings, willBackUp };
  }

  /** `true` ignored, `false` not ignored, `null` not applicable (not a git repository, or git unavailable). */
  private async isGitIgnored(root: string, file: string): Promise<boolean | null> {
    const rel = fwd(file).slice(fwd(root).length + 1);
    const r = await runGit(root, ["check-ignore", "-q", "--", rel], 5_000);
    if (r.ok) return true;
    if (r.reason === "failed" && r.stderr.trim() === "") return false; // exit 1: not ignored
    return null;
  }

  // ---- doing ---------------------------------------------------------------

  /** One wizard action at a time per Buddy, so a double click can't interleave two edits of the same file. */
  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  connect(projectId: string, scope: IntegrationScope): Promise<ConnectResult> {
    return this.serialized(async () => {
      const plan = await this.plan(projectId, scope); // also validates the target file
      const root = this.o.projects.getRootPath(projectId);
      const file = this.settingsFile(scope, root);
      const steps: ConnectResult["steps"] = [];
      const backups: string[] = [];

      // 1. back up everything we are about to touch
      for (const target of plan.willBackUp) {
        const copy = await this.backup(target);
        if (copy) backups.push(copy);
      }

      // 2. hooks: minimal edit, atomic write
      try {
        const { parsed } = await this.readSettings(file);
        if (!parsed.ok) throw new Error(parsed.error);
        const { settings } = applyHooks(parsed.value, this.hookCommand);
        await this.writeAtomic(file, stringifySettings(settings, parsed));
        steps.push({ id: "hooks", ok: true, message: `Hooks written to ${file}.` });
      } catch (err) {
        steps.push({ id: "hooks", ok: false, message: `Could not write the hooks: ${err instanceof Error ? err.message : "unknown error"}.` });
      }

      // 3. MCP server
      const mcpStep = plan.steps.find((s) => s.id === "mcp")!;
      if (!mcpStep.available) {
        steps.push({ id: "mcp", ok: false, message: "Skipped: the `claude` command was not found." });
      } else {
        const claudeScope = scope === "project" ? "local" : "user";
        const existing = await this.o.cli.mcpGet(root, MCP_SERVER_NAME);
        if (existing.exists === true && existing.scope === (scope === "project" ? "project" : "user")) await this.o.cli.mcpRemove(root, claudeScope, MCP_SERVER_NAME);
        const added = await this.o.cli.mcpAdd(root, claudeScope, MCP_SERVER_NAME, this.mcpEnv(), this.mcpEntry);
        steps.push({ id: "mcp", ok: added.ok, message: added.ok ? "MCP server registered." : `Could not register the MCP server: ${added.message}` });
      }

      const verification = await this.verifyInternal(root, scope);
      const status = await this.status(projectId);
      return { ok: steps.every((s) => s.ok) && verification.hooks.ok && verification.mcp.ok, steps, backups, verification, status };
    });
  }

  disconnect(projectId: string, scope: IntegrationScope): Promise<ConnectResult> {
    return this.serialized(async () => {
      const root = this.o.projects.getRootPath(projectId);
      const file = this.settingsFile(scope, root);
      const steps: ConnectResult["steps"] = [];
      const backups: string[] = [];

      const { exists, parsed } = await this.readSettings(file);
      if (!exists) {
        steps.push({ id: "hooks", ok: true, message: "No settings file; nothing to remove." });
      } else if (!parsed.ok) {
        steps.push({ id: "hooks", ok: false, message: `Left ${file} alone: it ${parsed.error}.` });
      } else {
        try {
          const { settings, removed } = removeHooks(parsed.value);
          if (removed > 0) {
            const copy = await this.backup(file);
            if (copy) backups.push(copy);
            await this.writeAtomic(file, stringifySettings(settings, parsed));
          }
          steps.push({ id: "hooks", ok: true, message: removed > 0 ? `Removed ${removed} Buddy hook${removed === 1 ? "" : "s"} from ${file}. Your other settings were left as they were.` : "No Buddy hooks were present." });
        } catch (err) {
          steps.push({ id: "hooks", ok: false, message: `Could not remove the hooks: ${err instanceof SettingsShapeError ? err.message : "unknown error"}.` });
        }
      }

      const info = await this.o.cli.mcpGet(root, MCP_SERVER_NAME);
      if (info.exists === true && info.scope === (scope === "project" ? "project" : "user")) {
        const copy = await this.backup(this.claudeJson());
        if (copy) backups.push(copy);
        const removed = await this.o.cli.mcpRemove(root, scope === "project" ? "local" : "user", MCP_SERVER_NAME);
        steps.push({ id: "mcp", ok: removed.ok, message: removed.ok ? "MCP server unregistered." : `Could not unregister the MCP server: ${removed.message}` });
      } else {
        steps.push({ id: "mcp", ok: true, message: info.exists === null ? "Could not check the MCP server (the `claude` command was unavailable)." : "No Buddy MCP server was registered here." });
      }

      return { ok: steps.every((s) => s.ok), steps, backups, verification: null, status: await this.status(projectId) };
    });
  }

  verify(projectId: string): Promise<Verification> {
    return this.serialized(async () => {
      const root = this.o.projects.getRootPath(projectId);
      const status = await this.status(projectId);
      const scope: IntegrationScope = status.hooks.project.state !== "missing" ? "project" : "user";
      return this.verifyInternal(root, scope);
    });
  }

  /** Proves the pieces work: the hook can reach Buddy and Buddy recognises this folder; Claude Code can start the MCP server. */
  private async verifyInternal(root: string, scope: IntegrationScope): Promise<Verification> {
    const file = this.settingsFile(scope, root);
    const { parsed } = await this.readSettings(file);
    const state = parsed.ok ? inspectHooks(parsed.value, this.hookCommand) : "unreadable";

    let hooks: Verification["hooks"];
    if (state !== "installed") {
      hooks = { ok: false, message: state === "missing" ? "No Buddy hooks are installed." : state === "unreadable" ? "The settings file can't be read." : "The hooks are only partly installed or point somewhere else." };
    } else {
      const r = await this.runHookCheck(root);
      if (r.ok) {
        hooks = { ok: true, message: `The hook reached Buddy and recognised this folder as "${r.project}".` };
      } else {
        const why: Record<typeof r.reason, string> = {
          no_token: "Buddy has no access token yet. Start Buddy once, then try again.",
          not_running: "The hook could not reach Buddy. Is it running on the expected port?",
          token_rejected: "Buddy rejected the hook's token.",
          not_a_project: "Buddy does not recognise this folder as a project.",
          buddy_error: "Buddy answered with an error.",
          script_error: "The hook script could not be run. Is Node.js on the PATH?",
        };
        hooks = { ok: false, message: why[r.reason] };
      }
    }

    const mcp = await this.o.cli.mcpGet(root, MCP_SERVER_NAME);
    const mcpResult: Verification["mcp"] =
      mcp.exists === true
        ? mcp.state === "connected"
          ? { ok: true, message: "Claude Code started the Buddy MCP server successfully." }
          : { ok: false, message: `Claude Code could not start the Buddy MCP server${mcp.detail ? `: ${mcp.detail}` : "."}` }
        : mcp.exists === false
          ? { ok: false, message: "The Buddy MCP server is not registered." }
          : { ok: false, message: mcp.detail };
    return { hooks, mcp: mcpResult };
  }

  /** Runs the real hook script in "check" mode, from the project folder, exactly as Claude Code would start it. */
  private runHookCheck(cwd: string): Promise<{ ok: true; project: string } | { ok: false; reason: "no_token" | "not_running" | "token_rejected" | "not_a_project" | "buddy_error" | "script_error" }> {
    const args = [this.hookScript, "--check", "--data-dir", resolve(this.o.dataDir), "--port", String(this.o.port)];
    return new Promise((done) => {
      execFile(this.o.nodeBin ?? "node", args, { cwd, timeout: 8_000, windowsHide: true, encoding: "utf8" }, (error, stdout) => {
        if (error) return done({ ok: false, reason: "script_error" });
        try {
          const parsed = JSON.parse(stdout.trim().split(/\r?\n/).pop() ?? "");
          done(parsed.ok ? { ok: true, project: String(parsed.project ?? "") } : { ok: false, reason: parsed.reason ?? "buddy_error" });
        } catch {
          done({ ok: false, reason: "script_error" });
        }
      });
    });
  }

  // ---- files ---------------------------------------------------------------

  /** Copies `file` into Buddy's backup folder. Returns the copy's path, or null if there was nothing to copy. */
  private async backup(file: string): Promise<string | null> {
    try {
      await stat(file);
    } catch {
      return null;
    }
    const dir = join(this.o.dataDir, "backups", "claude");
    await mkdir(dir, { recursive: true });
    const copy = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${basename(file).replace(/^\./, "")}`);
    await copyFile(file, copy);
    await this.pruneBackups(dir);
    return copy;
  }

  private async pruneBackups(dir: string): Promise<void> {
    try {
      const names = (await readdir(dir)).sort();
      for (const old of names.slice(0, Math.max(0, names.length - BACKUPS_KEPT))) await rm(join(dir, old), { force: true });
    } catch {
      /* housekeeping only */
    }
  }

  /** Writes next to the target and renames, so a crash can never leave a half-written settings file. */
  private async writeAtomic(file: string, text: string): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.buddy-${process.pid}.tmp`;
    await writeFile(tmp, text, "utf8");
    try {
      await rename(tmp, file);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }
}

export type { Settings };
