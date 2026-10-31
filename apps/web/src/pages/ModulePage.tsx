import { GitCompareArrows, type LucideIcon } from "lucide-react";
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
  changes: {
    title: "Changes",
    icon: GitCompareArrows,
    tagline: "What a change could affect, and why it matters.",
    heading: "No changes to analyse",
    body: "Changes made by agents will be shown with the files they touch, what depends on them and the reasons for any warning. Change analysis isn't available yet.",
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
