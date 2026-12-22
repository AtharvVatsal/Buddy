import { AgentPanel } from "@/features/integrations/AgentPanel";
import { AGENTS } from "@/features/integrations/agents";
import { climb, sentence } from "@/features/integrations/ladder";
import { useAgentStatus, useWriteState } from "@/features/integrations/queries";
import { useCurrentProject } from "@/features/projects/queries";
import { PageHeader } from "@/layout/PageHeader";

export function IntegrationsPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Content key={project.id} projectId={project.id} projectName={project.name} />;
}

function Content({ projectId, projectName }: { projectId: string; projectName: string }) {
  // the same queries the panels read (shared cache), to sum the agents up and put one that needs repair first
  const claude = useAgentStatus(projectId, "claude");
  const codex = useAgentStatus(projectId, "codex");
  const c = claude.data ? climb(claude.data, AGENTS.claude) : null;
  const x = codex.data ? climb(codex.data, AGENTS.codex) : null;
  const codexFirst = x?.headline.kind === "attention" && c?.headline.kind !== "attention";
  const order = codexFirst ? [AGENTS.codex, AGENTS.claude] : [AGENTS.claude, AGENTS.codex];
  const known = [c, x].flatMap((l) => (l ? [sentence(l)] : []));
  const checking = claude.isPending || codex.isPending;
  // a write whose outcome isn't known makes what was read before it old news
  const unresolved = [useWriteState("claude"), useWriteState("codex")].includes("unknown");
  const stale = (claude.isError && c) || (codex.isError && x) || unresolved;
  return (
    <>
      <PageHeader
        title="Integrations"
        className="max-w-[1560px]"
        description={
          <>
            {known.length > 0 || checking ? <p className="text-fg">{known.length > 0 ? `${stale ? "Last known: " : ""}${known.join(" ")}` : `Checking the coding agents for ${projectName}…`}</p> : null}
            <p className="mt-1 text-meta">Before it connects an agent, Buddy shows what it will write and copies the files it changes. If Buddy stops, your agents keep working.</p>
          </>
        }
      />
      <div className="grid max-w-[1560px] items-start gap-6 px-4 pb-16 pt-1 sm:px-6 lg:px-10 xl:grid-cols-2 2xl:px-12">
        {order.map((agent) => (
          <AgentPanel key={agent.agent} projectId={projectId} agent={agent} />
        ))}
      </div>
    </>
  );
}
