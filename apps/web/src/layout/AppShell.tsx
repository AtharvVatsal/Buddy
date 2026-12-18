import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Menu, ServerCrash, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { AddProjectDialog } from "@/features/projects/AddProjectDialog";
import { useCurrentProject } from "@/features/projects/queries";
import { ApiClientError } from "@/lib/api";
import { WelcomePage } from "@/pages/WelcomePage";
import { useSidebarCollapsed } from "@/store/layout";
import { LogoMark } from "./Logo";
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
 * The project frame. From 1024px wide the sidebar stands beside the page (collapsible to icons); narrower, a slim
 * bar on top opens the same sidebar as a drawer, so no screen is ever more than two steps away.
 */
function Frame() {
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[auto_minmax(0,1fr)]">
      {/* the first stop for the keyboard: past the sidebar to the screen itself */}
      <a
        href="#main"
        className="sr-only z-[80] rounded-control bg-primary px-3 py-2 text-ui font-semibold text-primary-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <aside aria-label="Sidebar" className="sticky top-0 z-30 hidden h-screen lg:block">
        <Sidebar collapsed={collapsed} onCollapsedChange={setCollapsed} />
      </aside>
      <div className="flex min-h-screen min-w-0 flex-col">
        <MobileBar />
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function MobileBar() {
  const [open, setOpen] = useState(false);
  const { project } = useCurrentProject();
  const location = useLocation();
  // following a link in the drawer closes it
  useEffect(() => setOpen(false), [location.pathname, location.search]);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-bar/95 px-4 backdrop-blur lg:hidden">
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Trigger className="grid size-9 place-items-center rounded-control text-muted transition-colors hover:bg-surface hover:text-fg" aria-label="Open navigation">
          <Menu aria-hidden className="size-5" />
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-bar/75 backdrop-blur-[2px] data-[state=open]:animate-[fade-in_160ms_ease-out]" />
          <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-[60] flex outline-none data-[state=open]:animate-[drawer-in_200ms_var(--ease-out)]">
            <DialogPrimitive.Title className="sr-only">Navigation</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">Every screen of Buddy, and the project switcher.</DialogPrimitive.Description>
            <Sidebar
              collapsed={false}
              brandAside={
                <DialogPrimitive.Close className="grid size-8 place-items-center rounded-control text-faint transition-colors hover:bg-surface hover:text-fg" aria-label="Close navigation">
                  <X aria-hidden className="size-4" />
                </DialogPrimitive.Close>
              }
            />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <LogoMark className="size-6 shrink-0" />
      <span className="min-w-0 truncate text-ui font-semibold">{project?.name}</span>
    </header>
  );
}

function CenteredScreen({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-screen place-items-center p-6">{children}</div>;
}

function ShellSkeleton() {
  return (
    <div className="flex min-h-screen" aria-busy="true" aria-label="Loading Buddy">
      <div className="hidden w-[232px] shrink-0 space-y-4 border-r border-line bg-bar p-4 lg:block">
        <Skeleton className="h-7 w-24" />
        <Skeleton className="h-20 w-full" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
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
