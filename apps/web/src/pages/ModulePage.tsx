import { Activity, Brain, GitCompareArrows, Network, PlugZap, type LucideIcon } from "lucide-react";
import { State } from "@/components/ui/state";
import { PageHeader } from "@/layout/PageHeader";

interface ModuleCopy {
  title: string;
  icon: LucideIcon;
  tagline: string;
  heading: string;
  body: string;
}

/** Modules from the spec that are not built yet. Each says plainly what it will do. */
const MODULES = {
  sessions: {
    title: "Sessions",
    icon: Activity,
    tagline: "What your coding agents did, in order.",
    heading: "No sessions recorded",
    body: "Once Claude Code is connected, each working session will appear here with a timeline of files read, files changed and test runs. Connecting agents isn't available yet.",
  },
  memory: {
    title: "Memory",
    icon: Brain,
    tagline: "Decisions, conventions and lessons that outlive a chat.",
    heading: "No memories yet",
    body: "This is where decisions, conventions and debugging lessons will be saved, searched and edited, each with its source. Memory isn't available yet.",
  },
  codebase: {
    title: "Codebase",
    icon: Network,
    tagline: "How the project fits together.",
    heading: "Nothing indexed yet",
    body: "Buddy will list the files, languages and dependencies it finds, and draw how the parts connect. Repository indexing isn't available yet.",
  },
  changes: {
    title: "Changes",
    icon: GitCompareArrows,
    tagline: "What a change could affect, and why it matters.",
    heading: "No changes to analyse",
    body: "Changes made by agents will be shown with the files they touch, what depends on them and the reasons for any warning. Change analysis isn't available yet.",
  },
  integrations: {
    title: "Integrations",
    icon: PlugZap,
    tagline: "Connect Buddy to your coding agents.",
    heading: "No agents connected",
    body: "Claude Code will be connected here, with a preview and a backup of any setting Buddy changes. Integrations aren't available yet.",
  },
} satisfies Record<string, ModuleCopy>;

export type ModuleKey = keyof typeof MODULES;

export function ModulePage({ module }: { module: ModuleKey }) {
  const m: ModuleCopy = MODULES[module];
  return (
    <>
      <PageHeader title={m.title} description={m.tagline} />
      <div className="px-6 py-14 lg:px-10">
        <State icon={m.icon} title={m.heading}>
          {m.body}
        </State>
      </div>
    </>
  );
}
