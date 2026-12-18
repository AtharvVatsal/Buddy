import { Activity, ArrowLeft, SearchX, ServerCrash, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, buttonStyles } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { AGENTS } from "@/features/integrations/agents";
import { useAgentStatus } from "@/features/integrations/queries";
import { useSettings } from "@/features/settings/queries";
import type { Filter } from "@/features/sessions/describe";
import { useDeleteSession, useSession, useSessions } from "@/features/sessions/queries";
import { SessionList, SessionPanel } from "@/features/sessions/SessionViews";
import { useCurrentProject } from "@/features/projects/queries";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { PageHeader } from "@/layout/PageHeader";

export function SessionsPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <SessionsContent key={project.id} projectId={project.id} />;
}

function SessionsContent({ projectId }: { projectId: string }) {
  const [params, setParams] = useSearchParams();
  const sessions = useSessions(projectId);
  const settings = useSettings();
  const paused = settings.data?.privacy.recordSessions === false;
  const list = sessions.data?.sessions ?? [];
  // Deep links (`?s=<id>`) win; otherwise show the newest session so the page is useful immediately.
  const requested = params.get("s");
  const selectedId = requested ?? list[0]?.id ?? null;

  const select = (id: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set("s", id);
      else next.delete("s");
      return next;
    });

  return (
    <>
      <PageHeader title="Sessions" description="What coding agents did in this project, from the activity they report." className="max-w-[1680px]" />
      <div className="max-w-[1680px] px-4 pb-16 pt-1 sm:px-6 lg:px-10 2xl:px-12">
        {paused ? (
          <p role="status" className="mb-6 max-w-2xl rounded-r-panel border-l-2 border-signal bg-signal-soft px-4 py-2.5 text-meta text-signal">
            Recording is paused, so new agent activity is being ignored.{" "}
            <Link to="/settings" className="underline underline-offset-2">
              Turn it back on in Settings
            </Link>
            .
          </p>
        ) : null}
        {sessions.isError && !sessions.data ? (
          <State
            tone="danger"
            icon={ServerCrash}
            title="Couldn't load sessions"
            action={
              <Button size="sm" onClick={() => void sessions.refetch()}>
                Try again
              </Button>
            }
          >
            The Buddy service didn't return this project's sessions.
          </State>
        ) : sessions.isPending ? (
          <div aria-busy="true" aria-label="Loading sessions" className="max-w-xl space-y-3">
            <LoadingNote>Loading sessions…</LoadingNote>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <NoSessions projectId={projectId} />
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)] xl:gap-8 2xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
            <div className={cn("min-w-0", requested && "hidden lg:block")}>
              <SessionList sessions={list} selectedId={selectedId} onSelect={select} />
              <p className="mt-3 max-w-sm px-1 text-micro leading-relaxed text-faint">
                Buddy records which tools ran and which project files they touched. It does not record prompts, commands, output or file contents.
              </p>
            </div>
            <div className={cn("min-w-0 lg:border-l lg:border-line lg:pl-8 xl:pl-10", !requested && "hidden lg:block")}>
              <Detail projectId={projectId} sessionId={selectedId} onBack={() => select(null)} onDeleted={() => select(null)} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function NoSessions({ projectId }: { projectId: string }) {
  const claude = useAgentStatus(projectId, "claude", { poll: false });
  const codex = useAgentStatus(projectId, "codex", { poll: false });
  const hooksOn = (s: typeof claude.data) => s?.overall === "connected" || s?.hooks.project.state === "installed" || s?.hooks.user.state === "installed";
  const connectedAgents = [hooksOn(claude.data) ? AGENTS.claude.name : null, hooksOn(codex.data) ? AGENTS.codex.name : null].filter((n): n is string => n !== null);
  const connected = connectedAgents.length > 0;

  return (
    <State
      icon={Activity}
      title="No sessions recorded yet"
      action={
        connected ? undefined : (
          <Link to="/integrations" className={buttonStyles({ variant: "primary" })}>
            Connect Claude Code
          </Link>
        )
      }
    >
      {connected
        ? `${connectedAgents.join(" and ")} ${connectedAgents.length > 1 ? "are" : "is"} connected. Start ${connectedAgents.length > 1 ? "one" : "it"} in this project's folder and its session will appear here as it works.`
        : "Once Claude Code or Codex is connected, each working session appears here with a timeline of the tools it used, the files it changed and its commands."}
    </State>
  );
}

function Detail({ projectId, sessionId, onBack, onDeleted }: { projectId: string; sessionId: string | null; onBack: () => void; onDeleted: () => void }) {
  const [filter, setFilter] = useState<Filter>("all");
  const one = useSession(projectId, sessionId);

  if (!sessionId) return null;
  return (
    <div className="max-w-[60rem]">
      <Button variant="ghost" size="sm" className="-ml-2 mb-3 lg:hidden" onClick={onBack}>
        <ArrowLeft className="size-4" /> All sessions
      </Button>
      {one.isPending ? (
        <div aria-busy="true" aria-label="Loading session" className="space-y-3">
          <LoadingNote>Loading the session…</LoadingNote>
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : one.isError ? (
        <State
          icon={one.error instanceof ApiClientError && one.error.code === "not_found" ? SearchX : ServerCrash}
          title={one.error instanceof ApiClientError && one.error.code === "not_found" ? "This session no longer exists" : "Couldn't load this session"}
          action={
            <Button size="sm" onClick={onBack}>
              Back to the list
            </Button>
          }
        />
      ) : (
        <>
          <SessionPanel detail={one.data} filter={filter} onFilter={setFilter} />
          <div className="mt-8 border-t border-line pt-5">
            <DeleteSession projectId={projectId} sessionId={sessionId} onDeleted={onDeleted} />
          </div>
        </>
      )}
    </div>
  );
}

function DeleteSession({ projectId, sessionId, onDeleted }: { projectId: string; sessionId: string; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteSession(projectId);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" /> Delete this record
      </Button>
      <DialogContent title="Delete this session record?" description="Buddy forgets this session and its timeline. Your project and Claude Code's own history are not affected. This can't be undone.">
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Keep it</Button>
          </DialogClose>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(sessionId, {
                onSuccess: () => {
                  setOpen(false);
                  onDeleted();
                },
              })
            }
          >
            {remove.isPending ? "Deleting…" : "Delete record"}
          </Button>
        </div>
        {remove.isError ? (
          <p role="alert" className="mt-3 text-meta text-danger">
            Couldn't delete the record. Try again.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
