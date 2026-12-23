import type { ConnectPlan, IntegrationScope, IntegrationStatus } from "@buddy/shared";
import type { AgentUi } from "./agents";

/** One place a connection writes to, and what happens there. */
export interface Effect {
  where: string;
  /** The file, as the server named it: from the project's root when it is inside the project. */
  file?: string;
  text: string;
  /** It reaches further than the choice made: every project, though one was chosen. */
  wide?: boolean;
}

export interface ProjectPlace {
  name: string;
  rootPath: string;
}

/** `file` from the project's root, or null when it is outside it. */
export function fileInProject(file: string, rootPath: string): string | null {
  const slashes = (p: string) => p.replaceAll("\\", "/");
  const root = `${slashes(rootPath).replace(/\/+$/, "")}/`;
  const path = slashes(file);
  // Windows paths differ in case without being different places
  const same = /^[a-z]:\//i.test(root) ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root);
  return same ? path.slice(root.length) : null;
}

const REPO = "In your repository";
const ONE = "Outside it, for this project only";
const ALL_FROM_ONE = "Outside it, for all your projects";
const ALL = "For all your projects";

/** What connecting changes and where, from the server's own plan. The repository always comes first, changed or not. */
export function connectEffects(plan: ConnectPlan, agent: AgentUi, project: ProjectPlace): Effect[] {
  const hooks = plan.steps.find((s) => s.id === "hooks");
  const mcp = plan.steps.find((s) => s.id === "mcp");
  const one = plan.scope === "project";
  const write = !hooks?.fileExists
    ? "Buddy creates this file and adds its hooks to it."
    : hooks.changes.length === 0
      ? "Buddy's hooks are already in this file, so its settings stay as they are."
      : "Buddy updates this file: it adds or updates its own hooks and keeps everything else.";
  const file = hooks?.file ? { file: (one ? fileInProject(hooks.file, project.rootPath) : null) ?? hooks.file } : {};

  const server: Effect = !mcp?.available
    ? { where: one && !agent.sharedMcp ? ONE : one ? ALL_FROM_ONE : ALL, text: `Nothing changes: the ${agent.command} command wasn't found, so Buddy's MCP server can't be registered.` }
    : !one
      ? { where: ALL, text: `Buddy registers its MCP server with ${agent.name}, so it can read and suggest notes.` }
      : agent.sharedMcp
        ? {
            where: ALL_FROM_ONE,
            text: `${agent.name} keeps one MCP registration for every project, not only ${project.name}, so Buddy's MCP server is registered for all of them.`,
            wide: true,
          }
        : { where: ONE, text: `Buddy registers its MCP server with ${agent.name}, so it can read and suggest notes.` };

  if (one) return [{ where: REPO, ...file, text: `${write} ${agent.name} then runs them as it works in this project. Your application code isn't changed.` }, server];
  return [{ where: REPO, text: "Nothing changes." }, { where: ALL, ...file, text: `${write} ${agent.name} then runs them in every project you open with it.` }, server];
}

/** What disconnecting changes and where, from the status last read. It claims no change where there is nothing to remove. */
export function disconnectEffects(status: IntegrationStatus, scope: IntegrationScope, agent: AgentUi, project: ProjectPlace): Effect[] {
  const one = scope === "project";
  const { state, file } = status.hooks[scope];
  const inRepo = fileInProject(status.hooks.project.file, project.rootPath) ?? status.hooks.project.file;
  const elsewhere = status.hooks.user.state !== "missing";
  const after = one
    ? elsewhere
      ? `${agent.name} still runs Buddy's hooks for all your projects, this one included.`
      : `Buddy no longer sees what ${agent.name} does in this project.`
    : status.hooks.project.state === "missing"
      ? `Buddy no longer sees what ${agent.name} does, except in projects connected on their own.`
      : `Buddy still sees what ${agent.name} does in this project, which is also connected on its own.`;
  const text =
    state === "missing"
      ? "Nothing changes: Buddy has no hooks in this file."
      : state === "unreadable"
        ? "Nothing changes: Buddy can't read this file, so it leaves it alone."
        : `Buddy removes its own hooks and keeps everything else. The file itself stays. ${after}`;

  const hooks: Effect[] = one
    ? [{ where: REPO, file: inRepo, text }]
    : [
        { where: REPO, text: status.hooks.project.state === "missing" ? "Nothing changes." : `Nothing changes: Buddy's hooks in ${inRepo} stay.` },
        { where: ALL, file, text },
      ];
  return [...hooks, serverRemoval(status, one, agent)];
}

function serverRemoval({ mcp }: IntegrationStatus, one: boolean, agent: AgentUi): Effect {
  const where = !one ? ALL : agent.sharedMcp ? ALL_FROM_ONE : ONE;
  if (agent.sharedMcp && one && mcp.state !== "missing" && mcp.state !== "unknown")
    return { where, text: `${agent.name} shares one MCP registration between all projects, so the MCP server stays registered. Choose “All my projects” to remove it.`, wide: true };
  if (agent.sharedMcp && one) return { where, text: "Nothing changes: disconnecting one project never removes the MCP registration all your projects share." };
  if (mcp.state === "unknown") return { where, text: `Buddy couldn't check its MCP server. It is unregistered if ${agent.name} has it for ${one ? "this project" : "all your projects"}.` };
  const registered = mcp.state !== "missing" && (agent.sharedMcp || mcp.scope === (one ? "project" : "user"));
  if (!registered) return { where, text: `Nothing changes: Buddy's MCP server isn't registered for ${one ? "this project" : "all your projects"}.` };
  return one ? { where, text: `Buddy unregisters its MCP server from ${agent.name}.` } : { where, text: `Buddy unregisters its MCP server from ${agent.name}, for every project.`, wide: true };
}
