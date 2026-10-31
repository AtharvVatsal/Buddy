import { FolderPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoMark } from "@/layout/Logo";
import { useUi } from "@/store/ui";

export function WelcomePage() {
  const openAdd = useUi((s) => s.setAddProjectOpen);

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden px-6">
      {/* A single faint commit-rail motif; the one decorative element in the app. */}
      <svg aria-hidden className="pointer-events-none absolute inset-y-0 left-[max(2rem,calc(50%-34rem))] hidden h-full w-8 md:block" preserveAspectRatio="none">
        <line x1="16" y1="0" x2="16" y2="100%" stroke="var(--color-line)" strokeWidth="1.5" />
        {[18, 31, 47, 62, 79].map((top) => (
          <circle key={top} cx="16" cy={`${top}%`} r="4" fill="var(--color-canvas)" stroke={top === 47 ? "var(--color-accent)" : "var(--color-line-strong)"} strokeWidth="1.5" />
        ))}
      </svg>

      <div className="relative w-full max-w-xl">
        <LogoMark className="size-10" />
        <h1 className="mt-8 text-balance text-4xl font-semibold leading-[1.1] tracking-tight sm:text-[2.75rem]">
          Your projects have history. Your coding agents should understand it.
        </h1>
        <p className="mt-5 max-w-lg text-pretty text-base leading-relaxed text-muted">
          Buddy runs next to Claude Code and keeps what matters about a project: the decisions, the dead ends and the shape of the code. It all stays on
          this computer.
        </p>
        <div className="mt-9 flex flex-wrap items-center gap-4">
          <Button variant="primary" size="md" className="h-10 px-5" onClick={() => openAdd(true)}>
            <FolderPlus className="size-4" />
            Add a project
          </Button>
          <span className="text-sm text-faint">Buddy reads your repository and never changes it.</span>
        </div>
      </div>
    </main>
  );
}
