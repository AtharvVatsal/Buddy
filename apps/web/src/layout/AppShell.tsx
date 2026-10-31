import { ServerCrash } from "lucide-react";
import { Outlet } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { AddProjectDialog } from "@/features/projects/AddProjectDialog";
import { useCurrentProject } from "@/features/projects/queries";
import { ApiClientError } from "@/lib/api";
import { WelcomePage } from "@/pages/WelcomePage";
import { Sidebar } from "./Sidebar";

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
      <div className="grid min-h-screen grid-cols-[3.75rem_minmax(0,1fr)] lg:grid-cols-[15rem_minmax(0,1fr)]">
        <Sidebar />
        <div className="flex min-w-0 flex-col">
          <Outlet />
        </div>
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
    <div className="grid min-h-screen grid-cols-[3.75rem_minmax(0,1fr)] lg:grid-cols-[15rem_minmax(0,1fr)]" aria-busy="true" aria-label="Loading Buddy">
      <div className="space-y-4 border-r border-line p-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-60 w-full" />
      </div>
      <div className="space-y-6 p-10">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-64 w-full max-w-3xl" />
      </div>
    </div>
  );
}
