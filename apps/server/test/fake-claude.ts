import type { ClaudeCli, McpInfo } from "../src/modules/integrations/claude/cli";

export interface Registered {
  scope: "local" | "user";
  env: Record<string, string>;
  command: string[];
}

/**
 * An in-memory stand-in for the `claude` command line. Registrations are kept per (scope, folder) the way
 * Claude Code keeps "local" ones per project. Used so no test can touch real Claude Code configuration.
 */
export class FakeClaudeCli implements ClaudeCli {
  installed = true;
  versionText = "2.1.316 (Claude Code)";
  /** What `mcp get` reports for a registered server. */
  health: "connected" | "failed" = "connected";
  failAdd: string | null = null;
  readonly servers = new Map<string, Registered>();
  readonly calls: string[] = [];

  private key(scope: "local" | "user", cwd: string) {
    return scope === "user" ? "user" : `local:${cwd}`;
  }

  async version() {
    this.calls.push("version");
    return this.installed ? this.versionText : null;
  }

  async mcpGet(cwd: string, name: string): Promise<McpInfo> {
    this.calls.push(`get ${name}`);
    if (!this.installed) return { exists: null, detail: "The claude command was not found." };
    const entry = this.servers.get(this.key("local", cwd)) ?? this.servers.get("user");
    if (!entry) return { exists: false };
    return { exists: true, scope: entry.scope === "local" ? "project" : "user", state: this.health, detail: this.health === "failed" ? "CONNECTION_CLOSED: Connection closed" : null };
  }

  async mcpAdd(cwd: string, scope: "local" | "user", name: string, env: Record<string, string>, command: string[]) {
    this.calls.push(`add ${name} -s ${scope}`);
    if (this.failAdd) return { ok: false, message: this.failAdd };
    this.servers.set(this.key(scope, cwd), { scope, env, command });
    return { ok: true, message: `Added stdio MCP server ${name}` };
  }

  async mcpRemove(cwd: string, scope: "local" | "user", name: string) {
    this.calls.push(`remove ${name} -s ${scope}`);
    const removed = this.servers.delete(this.key(scope, cwd));
    return { ok: removed, message: removed ? `Removed MCP server "${name}"` : `No MCP server named "${name}".` };
  }
}
