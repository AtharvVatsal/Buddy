import { ServerCrash } from "lucide-react";
import { Outlet } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { AddProjectDialog } from "@/features/projects/AddProjectDialog";
import { useCurrentProject } from "@/features/projects/queries";
import { ApiClientError } from "@/lib/api";
import { WelcomePage } from "@/pages/WelcomePage";
import { TopBar } from "./TopBar";

export function AppShell() {
  const { isPending, isError, error, refetch, isFetching, projects } = useCurrentProject();

  let body;
  if (isPending) {
    body = <ShellSkeleton />;
  } else if (isError) {
    body = (
      <CenteredScreen>
        <State
          tone="danger"
          icon={ServerCrash}
          title={error instanceof ApiClientError && error.code === "network" ? "Can't reach the Buddy service" : "Buddy hit a problem"}
          action={
            <Button onClick={() => void refetch()} disabled={isFetching}>
              {isFetching ? "Trying again…" : "Try again"}
            </Button>
          }
        >
          {error instanceof ApiClientError && error.code === "network" ? (
            <>
              The app is open but the local service isn't answering. Start it with <code className="font-mono text-fg">pnpm dev</code> from the Buddy
              folder, then try again.
            </>
          ) : (
            error.message
          )}
        </State>
      </CenteredScreen>
    );
  } else if (projects.length === 0) {
    body = <WelcomePage />;
  } else {
    body = <Frame />;
  }

  return (
    <>
      {body}
      <AddProjectDialog />
    </>
  );
}

/**
 * The project frame: the top bar, then the page. The skip link is the first stop for the keyboard, past the bar to the
 * screen itself.
 */
function Frame() {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only z-[80] rounded-control bg-primary px-3 py-2 text-ui font-semibold text-primary-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <TopBar />
      <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
        <Outlet />
      </main>
    </div>
  );
}

function CenteredScreen({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-screen place-items-center p-6">{children}</div>;
}

function ShellSkeleton() {
  return (
    <div className="flex min-h-screen flex-col" aria-busy="true" aria-label="Loading Buddy">
      <div className="flex h-14 items-center gap-3 border-b border-line bg-bar px-4">
        <Skeleton className="size-6" />
        <Skeleton className="h-4 w-28" />
        <Skeleton className="mx-auto hidden h-8 w-[480px] tabs:block" />
      </div>
      <div className="flex-1 space-y-6 p-10">
        <LoadingNote>Opening Buddy…</LoadingNote>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-64 w-full max-w-3xl" />
      </div>
    </div>
  );
}
