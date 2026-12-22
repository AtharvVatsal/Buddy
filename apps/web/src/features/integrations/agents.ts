import type { IntegrationAgent, IntegrationScope } from "@buddy/shared";

/** The wording that differs between agents; the flow and the guarantees are the same. */
export interface AgentUi {
  agent: IntegrationAgent;
  name: string;
  /** The command line Buddy needs for the MCP server. */
  command: string;
  /** The agent keeps one MCP registration for all projects, so it says nothing about a particular one. */
  sharedMcp: boolean;
  blurb: string;
  scopes: { id: IntegrationScope; title: string; text: string }[];
  /** What a disconnect removes, per scope. */
  removes: (scope: IntegrationScope) => string;
  /** Shown under the hooks state when the agent needs the developer to do something in the agent itself. */
  hooksNote?: string;
  /** Said before the detail when the MCP server is registered but the agent could not start it. */
  mcpFailedPrefix?: string;
}

export const AGENTS: Record<IntegrationAgent, AgentUi> = {
  claude: {
    agent: "claude",
    name: "Claude Code",
    command: "claude",
    sharedMcp: false,
    blurb: "Lets Claude read this project's memory before it works, suggest notes to save, and lets Buddy show what it did.",
    scopes: [
      { id: "project", title: "This project only", text: "Recommended. Buddy adds its hooks to the project's own local settings file and registers its MCP server for this project." },
      { id: "user", title: "All my projects", text: "Buddy adds its hooks to your user-wide Claude Code settings. Projects not added to Buddy are ignored, but the hook still starts for each event." },
    ],
    mcpFailedPrefix: "Registered, but Claude Code couldn't start it",
    removes: (scope) => `This removes Buddy's hooks from the ${scope === "project" ? "project's local" : "user"} settings file and unregisters its MCP server from Claude Code. Notes, memories and recorded sessions in Buddy are kept.`,
  },
  codex: {
    agent: "codex",
    name: "Codex",
    command: "codex",
    sharedMcp: true,
    blurb: "Lets Codex read this project's memory and suggest notes, and lets Buddy show what it did. Codex does not report whether a tool call succeeded, so Buddy shows those results as \"not reported\".",
    scopes: [
      { id: "project", title: "This project only", text: "Recommended. Buddy adds its hooks to the project's .codex/hooks.json. Codex has no per-project MCP setup, so the MCP server is registered for all your projects." },
      { id: "user", title: "All my projects", text: "Buddy adds its hooks to your user-wide Codex hooks file. Projects not added to Buddy are ignored, but the hook still starts for each event." },
    ],
    removes: (scope: IntegrationScope) =>
      scope === "project"
        ? "This removes Buddy's hooks from the project's .codex/hooks.json. Codex shares one MCP registration between all projects, so the MCP server stays registered; choose \"All my projects\" to remove it. Notes, memories and recorded sessions in Buddy are kept."
        : "This removes Buddy's hooks from your user-wide Codex hooks file and unregisters its MCP server from Codex. Notes, memories and recorded sessions in Buddy are kept.",
    hooksNote: "Codex only runs hooks you have reviewed. After connecting, open Codex in this project and review Buddy's hooks with /hooks. Buddy can't see whether you have.",
  },
};
