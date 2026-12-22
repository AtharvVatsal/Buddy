import { AiReasoningSettings, ProjectHistorySettings } from "@/features/history/HistorySettings";
import { useDataControls, useHistoryState, useModelSettings } from "@/features/history/queries";
import { useCurrentProject, useHealth } from "@/features/projects/queries";
import { Agents, Indexing } from "@/features/settings/AppSections";
import { Privacy } from "@/features/settings/Privacy";
import { useSettings, useStorage } from "@/features/settings/queries";
import { SectionNav } from "@/features/settings/SectionNav";
import { Service, Storage } from "@/features/settings/Storage";
import { PageHeader } from "@/layout/PageHeader";

export function SettingsPage() {
  const { project } = useCurrentProject();
  if (!project) return null; // the frame shows Settings only once there is a project
  return <Content key={project.id} projectId={project.id} projectName={project.name} />;
}

/** One document: every setting in seven sections, each saying whether it covers every project or the open one. */
function Content({ projectId, projectName }: { projectId: string; projectName: string }) {
  // the sections' own queries (shared cache), to know when the document has its real height
  const loaded = [useSettings(), useModelSettings(), useHistoryState(projectId), useDataControls(projectId), useStorage(), useHealth()].every((q) => !q.isPending);
  return (
    <>
      <PageHeader title="Settings" description={<p className="text-balance">Everything stays on this computer unless a setting below, or an agent you connected, sends it on.</p>} className="max-w-[1240px]" />
      <div className="grid max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-6 px-4 pb-24 sm:px-6 tabs:grid-cols-[11.5rem_minmax(0,1fr)] lg:px-10 2xl:px-12">
        <SectionNav loaded={loaded} />
        <div className="min-w-0 max-w-[56rem] space-y-12">
          <Privacy projectId={projectId} projectName={projectName} />
          <Agents />
          <AiReasoningSettings />
          <ProjectHistorySettings projectId={projectId} projectName={projectName} />
          <Indexing />
          <Storage />
          <Service />
        </div>
      </div>
    </>
  );
}
