import { ServerCrash } from "lucide-react";
import { Outlet } from "react-router-dom";
import { Button } from "@/components/ui/button";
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
    body = (
      <div className="flex min-h-screen flex-col">
        <TopBar />
        <main className="flex min-w-0 flex-1 flex-col">
          <Outlet />
        </main>
      </div>
    );
  }

  return (
    <>
      {body}
      <AddProjectDialog />
    </>
  );
}

function CenteredScreen({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-screen place-items-center p-6">{children}</div>;
}

function ShellSkeleton() {
  return (
    <div className="min-h-screen" aria-busy="true" aria-label="Loading Buddy">
      <div className="flex h-[52px] items-center gap-4 border-b border-line bg-bar px-6">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-6 w-96 max-w-full" />
      </div>
      <div className="space-y-6 p-10">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-64 w-full max-w-3xl" />
      </div>
    </div>
  );
}
