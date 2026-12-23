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
      { id: "project", title: "This project only", text: "Recommended. Changes one settings file inside this project." },
      { id: "user", title: "All my projects", text: "Changes nothing in your repository. The hook also starts in projects you haven't added, and ignores them." },
    ],
    mcpFailedPrefix: "Registered, but Claude Code couldn't start it",
  },
  codex: {
    agent: "codex",
    name: "Codex",
    command: "codex",
    sharedMcp: true,
    blurb: "Lets Codex read this project's memory and suggest notes, and lets Buddy show what it did. Codex does not report whether a tool call succeeded, so Buddy shows those results as \"not reported\".",
    scopes: [
      { id: "project", title: "This project only", text: "Recommended. Changes one file inside this project. Codex's MCP registration still covers all your projects." },
      { id: "user", title: "All my projects", text: "Changes nothing in your repository. The hook also starts in projects you haven't added, and ignores them." },
    ],
    hooksNote: "Codex only runs hooks you have reviewed. After connecting, open Codex in this project and review Buddy's hooks with /hooks. Buddy can't see whether you have.",
  },
};
