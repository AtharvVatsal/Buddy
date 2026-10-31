import type { CliResult } from "../src/modules/integrations/claude/cli";
import type { CodexCli, CodexMcpInfo } from "../src/modules/integrations/codex/cli";

export interface CodexRegistration {
  env: Record<string, string>;
  command: string[];
}

/**
 * An in-memory stand-in for the `codex` command line. Codex keeps one global list of MCP servers, so there is
 * one map. Used so no test can touch real Codex configuration.
 */
export class FakeCodexCli implements CodexCli {
  installed = true;
  versionText = "codex-cli 0.164.0-alpha.11.1";
  enabled = true;
  failAdd: string | null = null;
  readonly servers = new Map<string, CodexRegistration>();
  readonly calls: string[] = [];

  async version() {
    this.calls.push("version");
    return this.installed ? this.versionText : null;
  }

  async mcpGet(name: string): Promise<CodexMcpInfo> {
    this.calls.push(`get ${name}`);
    if (!this.installed) return { exists: null, detail: "The codex command was not found." };
    const entry = this.servers.get(name);
    if (!entry) return { exists: false };
    const [command = "", ...args] = entry.command;
    return { exists: true, enabled: this.enabled, command, args, env: entry.env };
  }

  async mcpAdd(name: string, env: Record<string, string>, command: string[]): Promise<CliResult> {
    this.calls.push(`add ${name}`);
    if (this.failAdd) return { ok: false, message: this.failAdd };
    this.servers.set(name, { env, command });
    return { ok: true, message: `Added global MCP server '${name}'.` };
  }

  async mcpRemove(name: string): Promise<CliResult> {
    this.calls.push(`remove ${name}`);
    this.servers.delete(name);
    return { ok: true, message: `Removed global MCP server '${name}'.` };
  }
}
