import { Activity, Brain, FolderPlus, GitCompareArrows, History, Network, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoMark } from "@/layout/Logo";
import { useUi } from "@/store/ui";

/** What each screen does once a project is added, in the words the screens use for themselves. */
const SCREENS: { icon: LucideIcon; name: string; text: string }[] = [
  { icon: Brain, name: "Memory", text: "Notes the project should remember, handed to agents when they matter." },
  { icon: Activity, name: "Sessions", text: "What coding agents did, from the activity they report." },
  { icon: Network, name: "Codebase", text: "How the parts depend on each other, checked against the imports." },
  { icon: GitCompareArrows, name: "Changes", text: "What your uncommitted changes could affect, and why." },
  { icon: History, name: "History", text: "How the project came to be, from what Git records." },
];

export function WelcomePage() {
  const openAdd = useUi((s) => s.setAddProjectOpen);

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden px-6 py-16">
      {/* the app's one atmospheric touch, as on a project's Overview */}
      <div aria-hidden className="aurora-glow pointer-events-none absolute inset-0 opacity-80" />
      {/* A single faint commit-rail motif beside the text. */}
      <svg aria-hidden className="pointer-events-none absolute inset-y-0 left-[max(2rem,calc(50%-36rem))] hidden h-full w-8 md:block" preserveAspectRatio="none">
        <line x1="16" y1="0" x2="16" y2="100%" stroke="var(--color-line)" strokeWidth="1.5" />
        {[18, 31, 47, 62, 79].map((top) => (
          <circle key={top} cx="16" cy={`${top}%`} r="4" fill="var(--color-canvas)" stroke={top === 47 ? "var(--color-accent)" : "var(--color-line-strong)"} strokeWidth="1.5" />
        ))}
      </svg>

      <div className="relative w-full max-w-[44rem]">
        <LogoMark className="size-10" />
        <h1 className="mt-8 max-w-[22ch] text-balance text-[2.5rem] font-bold leading-[1.08] tracking-[-0.025em] sm:text-[2.875rem]">
          Your projects have history. Your coding agents should understand it.
        </h1>
        <p className="mt-5 max-w-[60ch] text-pretty text-body leading-relaxed text-muted">
          Buddy runs next to Claude Code and keeps what matters about a project: the decisions, the dead ends and the shape of the code. It all stays on
          this computer.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-4">
          <Button variant="primary" size="md" className="h-10 px-5" onClick={() => openAdd(true)}>
            <FolderPlus className="size-4" />
            Add a project
          </Button>
          <span className="text-ui text-faint">Buddy reads your repository and never changes it.</span>
        </div>

        <ul aria-label="What you get for each project" className="mt-12 grid gap-px overflow-hidden rounded-panel border border-line bg-line sm:grid-cols-2">
          {SCREENS.map(({ icon: Icon, name, text }) => (
            <li key={name} className="flex gap-3 bg-surface/85 px-4 py-3.5 backdrop-blur-sm last:sm:col-span-2">
              <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
              <span>
                <span className="block text-ui font-semibold text-fg">{name}</span>
                <span className="mt-0.5 block text-meta leading-relaxed text-muted">{text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
