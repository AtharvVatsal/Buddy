import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { AddProjectForm, ADDING_ONLY_READS } from "@/features/projects/AddProjectForm";
import { LogoMark } from "@/layout/Logo";

/**
 * What each screen does once a project is added, in the words the screens use for themselves. `x` and `y` place it on
 * the map (px): five readings fanning out from the repository.
 */
const READINGS = [
  { name: "Memory", text: "Notes the project should remember, handed to agents when they matter.", dot: "bg-chart-1", wire: "var(--color-chart-1)", x: 226, y: 44 },
  { name: "Sessions", text: "What coding agents did, from the activity they report.", dot: "bg-chart-2", wire: "var(--color-chart-2)", x: 266, y: 152 },
  { name: "Codebase", text: "How the parts depend on each other, checked against the imports.", dot: "bg-chart-3", wire: "var(--color-chart-3)", x: 280, y: 260 },
  { name: "Changes", text: "What your uncommitted changes could affect, and why.", dot: "bg-chart-4", wire: "var(--color-chart-4)", x: 266, y: 368 },
  { name: "History", text: "How the project came to be, from what Git records.", dot: "bg-chart-5", wire: "var(--color-chart-5)", x: 226, y: 476 },
] as const;

/** First run, or the last project was removed: what Buddy does and what it changes, then the way to add a project. */
export function WelcomePage() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line bg-bar px-4">
        <LogoMark className="size-6" />
        <span className="text-section font-extrabold tracking-[-0.02em]">Buddy</span>
      </header>

      <main className="mx-auto grid w-full max-w-[1280px] flex-1 content-start gap-x-14 gap-y-12 px-4 pb-16 pt-10 sm:px-10 sm:pt-14 lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">
        <div>
          <h1 className="max-w-[17ch] text-balance text-[2.25rem] font-extrabold leading-[1.04] tracking-[-0.04em] sm:text-[3rem]">A map of your project, for you and your coding agents.</h1>
          <p className="mt-4 max-w-[56ch] text-pretty text-[1rem] leading-relaxed text-muted">Buddy runs beside Claude Code and Codex, and keeps what matters about a project: its decisions, its shape and what happened in it.</p>

          <section aria-labelledby="add-heading" className="mt-8 rounded-panel bg-panel px-5 py-5 shadow-panel sm:px-6">
            <h2 id="add-heading" className="text-lead font-bold">
              Add a project
            </h2>
            <p className="mt-1.5 max-w-[60ch] text-body text-fg">{ADDING_ONLY_READS}</p>
            <p className="mb-5 mt-3 max-w-[64ch] border-l-2 border-accent pl-3.5 text-body leading-relaxed text-muted">
              <strong className="font-semibold text-fg">Buddy doesn't edit your application code.</strong> It reads your project to build context and understand its history. When you connect an agent for “This project only”, Buddy may add or update that agent's project-level configuration file in your repository.
            </p>
            <AddProjectForm />
          </section>
        </div>

        <ReadingsMap />

        <div className="grid gap-x-10 gap-y-7 border-t border-line pt-8 md:grid-cols-3 lg:col-span-2">
          <Fact title="What is kept, and what is sent">
            Buddy keeps what it learns in its data folder on this computer, with no account. Connected agents send what Buddy gives them to their own services. AI reasoning, if you switch it on, sends to the endpoint you choose.
          </Fact>
          <Fact title="What agents get">When a connected agent starts a session, Buddy gives it the project's description, how it's built, and your reviewed restrictions and pinned notes. The agent can ask for more.</Fact>
          <Fact title="What connecting an agent changes">
            Buddy names each file and what it will do there before you confirm. Codex keeps one MCP registration for all your projects, so connecting it for one registers Buddy for all. Disconnecting removes only what Buddy added.
          </Fact>
        </div>
      </main>
    </div>
  );
}

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-section font-bold">{title}</h2>
      <p className="mt-1.5 max-w-[60ch] text-pretty text-ui leading-relaxed text-muted">{children}</p>
    </section>
  );
}

const ROOT = { right: 168, y: 260 };

/** The repository and Buddy's five readings of it: fanned out where there is room, down one line where there isn't. */
function ReadingsMap() {
  return (
    <div className="relative self-start lg:mt-2 xl:mt-6 xl:h-[560px] xl:bg-[radial-gradient(var(--color-line)_1px,transparent_1px)] xl:bg-[length:26px_26px]">
      <svg aria-hidden width="300" height="560" className="absolute left-0 top-0 hidden xl:block">
        {READINGS.map(({ name, wire, x, y }) => (
          <path key={name} d={`M${ROOT.right} ${ROOT.y}C${ROOT.right + 60} ${ROOT.y} ${x - 60} ${y} ${x} ${y}`} fill="none" stroke={wire} strokeOpacity="0.6" strokeWidth="1.6" />
        ))}
      </svg>
      <div className="relative w-fit rounded-[12px] border border-line-strong bg-panel px-4 py-2.5 xl:absolute xl:left-0 xl:top-[230px] xl:w-[168px]">
        <p className="text-ui font-bold">Your repository</p>
        <p className="text-meta text-muted">Its files and Git history</p>
      </div>
      <ul aria-label="What you get for each project" className="ml-5 pt-2 xl:static xl:ml-0 xl:pt-0">
        {READINGS.map(({ name, text, dot, x, y }) => (
          <li key={name} style={{ "--x": `${x}px`, "--y": `${y - 11}px` } as React.CSSProperties} className="group relative py-2.5 pl-6 last:pb-0 md:max-lg:grid md:max-lg:grid-cols-[7rem_minmax(0,1fr)] md:max-lg:items-baseline xl:absolute xl:left-[var(--x)] xl:right-0 xl:top-[var(--y)] xl:py-0 xl:pl-5">
            <span aria-hidden className="absolute -top-2 bottom-0 left-0 w-px bg-line-strong group-last:bottom-auto group-last:h-[25px] xl:hidden" />
            <span aria-hidden className={cn("absolute -left-[5px] top-[17px] size-2.5 rounded-full ring-4 ring-canvas xl:left-0 xl:top-[6px] xl:ring-0", dot)} />
            <p className="text-section font-bold">{name}</p>
            <p className="mt-0.5 max-w-[44ch] text-ui md:max-lg:mt-0 md:max-lg:max-w-none leading-relaxed text-muted">{text}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
