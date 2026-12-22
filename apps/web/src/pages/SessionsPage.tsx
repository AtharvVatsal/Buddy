import { useQueries } from "@tanstack/react-query";
import { Activity, ArrowLeft, SearchX, ServerCrash, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { IntegrationStatus } from "@buddy/shared";
import { Button, buttonStyles } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { AGENTS } from "@/features/integrations/agents";
import { useAgentStatus } from "@/features/integrations/queries";
import { memoryKeys } from "@/features/memory/queries";
import { useSettings } from "@/features/settings/queries";
import type { Filter } from "@/features/sessions/describe";
import { useDeleteSession, useSession, useSessions } from "@/features/sessions/queries";
import { SessionIndex } from "@/features/sessions/SessionIndex";
import { SessionInspector } from "@/features/sessions/SessionInspector";
import { SessionTimeline } from "@/features/sessions/SessionTimeline";
import { AgentMark, agentName, STATE_LABEL, StateDot } from "@/features/sessions/SessionViews";
import { durationPhrase, sessionDuration, stateSentence, timelineItems } from "@/features/sessions/observatory";
import { useCurrentProject } from "@/features/projects/queries";
import { api, ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";

/** The list asks for the API's maximum, so a file search reaches as far back as the list does. */
const LIST_LIMIT = 100;

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

export function SessionsPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <SessionsContent key={project.id} projectId={project.id} />;
}

const hooksOn = (s: IntegrationStatus | undefined) => s?.overall === "connected" || s?.hooks.project.state === "installed" || s?.hooks.user.state === "installed";

function SessionsContent({ projectId }: { projectId: string }) {
  const [params, setParams] = useSearchParams();
  const sessions = useSessions(projectId, LIST_LIMIT);
  const settings = useSettings();
  const claude = useAgentStatus(projectId, "claude", { poll: false });
  const codex = useAgentStatus(projectId, "codex", { poll: false });
  const paused = settings.data?.privacy.recordSessions === false;
  const list = sessions.data?.sessions ?? [];
  const [query, setQuery] = useState("");
  const [agent, setAgent] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  // Deep links (`?s=<id>`) win; otherwise the newest session, so the page is useful immediately.
  const requested = params.get("s");
  const selectedId = requested ?? list[0]?.id ?? null;
  const select = (id: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set("s", id);
      else next.delete("s");
      return next;
    });

  // `/` finds, from anywhere on the page but a field or a dialog.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector("[role=dialog]")) return;
      if (!search.current) return;
      e.preventDefault();
      search.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const statusKnown = claude.data !== undefined || codex.data !== undefined;
  const connected = hooksOn(claude.data) || hooksOn(codex.data);
  const notice = paused ? (
    <p role="status" className="rounded-r-control border-l-2 border-signal bg-signal-soft px-3 py-2 text-meta text-signal">
      Recording is paused, so new agent activity is being ignored.{" "}
      <Link to="/settings#privacy-heading" className="font-medium underline underline-offset-2">
        Turn it back on in Settings
      </Link>
    </p>
  ) : statusKnown && !connected ? (
    <p role="status" className="rounded-r-control border-l-2 border-line-strong bg-surface px-3 py-2 text-meta text-muted">
      No agent is connected, so new sessions won't appear.{" "}
      <Link to="/integrations" className="font-medium text-accent underline-offset-2 hover:underline">
        Connect one
      </Link>
    </p>
  ) : null;

  if (sessions.isError && !sessions.data) {
    return (
      <Frame>
        <h1 className="mb-6 text-title font-bold">Sessions</h1>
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
      </Frame>
    );
  }
  if (sessions.isPending) {
    return (
      <Frame>
        <h1 className="mb-6 text-title font-bold">Sessions</h1>
        <div aria-busy="true" aria-label="Loading sessions" className="max-w-xl space-y-3">
          <LoadingNote>Loading sessions…</LoadingNote>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      </Frame>
    );
  }
  if (list.length === 0) {
    return (
      <Frame>
        <h1 className="mb-6 text-title font-bold">Sessions</h1>
        <NoSessions paused={paused} claude={claude.data} codex={codex.data} />
      </Frame>
    );
  }

  return (
    <div className="grid min-h-0 flex-1 tabs:h-[calc(100dvh-3.5rem)] tabs:flex-none tabs:grid-cols-[19rem_minmax(0,1fr)] tabs:grid-rows-[minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)]">
      <div className={cn("min-h-0 min-w-0 border-line tabs:flex tabs:flex-col tabs:border-r tabs:bg-bar", requested && "max-tabs:hidden")}>
        <SessionIndex
          ref={search}
          projectId={projectId}
          sessions={list}
          atLimit={list.length >= LIST_LIMIT}
          selectedId={selectedId}
          onSelect={select}
          query={query}
          onQuery={setQuery}
          agent={agent}
          onAgent={setAgent}
          notice={notice}
          linked={requested !== null}
        />
      </div>
      <div className={cn("relative min-h-0 min-w-0 tabs:overflow-y-auto roomy:overflow-hidden", !requested && "max-tabs:hidden")}>
        {selectedId ? (
          <Detail
            key={selectedId}
            projectId={projectId}
            sessionId={selectedId}
            retentionDays={settings.data?.privacy.sessionRetentionDays ?? null}
            dropped={(list.find((s) => s.id === selectedId)?.agent === "codex" ? codex.data : claude.data)?.droppedEvents?.count ?? null}
            onBack={() => select(null)}
          />
        ) : null}
      </div>
    </div>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-[1600px] px-4 pb-24 pt-6 sm:px-7 sm:pt-8 roomy:px-10 roomy:pt-10">{children}</div>;
}

function NoSessions({ paused, claude, codex }: { paused: boolean; claude: IntegrationStatus | undefined; codex: IntegrationStatus | undefined }) {
  const connectedAgents = [hooksOn(claude) ? AGENTS.claude.name : null, hooksOn(codex) ? AGENTS.codex.name : null].filter((n): n is string => n !== null);
  const connected = connectedAgents.length > 0;
  const how = "Buddy records each session's tool calls, the project files they touched, the kinds of commands run and their reported results. It never records prompts, replies, command text, output or file contents.";

  if (paused) {
    return (
      <State
        icon={Activity}
        title="No sessions recorded yet"
        action={
          <Link to="/settings#privacy-heading" className={buttonStyles({ variant: "primary" })}>
            Turn it back on in Settings
          </Link>
        }
      >
        Recording is paused, so new agent activity is being ignored, even from a connected agent. {how}
      </State>
    );
  }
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
        ? `${connectedAgents.join(" and ")} ${connectedAgents.length > 1 ? "are" : "is"} connected. Start ${connectedAgents.length > 1 ? "one" : "it"} in this project's folder and its session will appear here as it works. `
        : "Once Claude Code or Codex is connected, each working session appears here as a timeline. "}
      {how}
    </State>
  );
}

function Detail({ projectId, sessionId, retentionDays, dropped, onBack }: { projectId: string; sessionId: string; retentionDays: number | null; dropped: number | null; onBack: () => void }) {
  const one = useSession(projectId, sessionId);
  const [filter, setFilter] = useState<Filter>("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [pane, setPane] = useState<"timeline" | "details">("timeline");

  // Suggested notes are placed on the timeline at the time Memory says they were created; until then they aren't placed.
  const noteIds = one.data?.suggestedMemories.map((m) => m.id) ?? [];
  const notes = useQueries({ queries: noteIds.map((id) => ({ queryKey: memoryKeys.one(projectId, id), queryFn: () => api.getMemory(projectId, id), retry: false, staleTime: 60_000 })) });
  const noteTimes = Object.fromEntries(noteIds.flatMap((id, i) => (notes[i]?.data ? [[id, notes[i]!.data!.createdAt]] : [])));
  const noteKey = JSON.stringify(noteTimes);
  const items = useMemo(() => (one.data ? timelineItems(one.data, noteTimes) : []), [one.data, noteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes the innermost thing open: the event first (handled on the timeline), then the file.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || typing(e.target) || document.querySelector("[role=dialog]")) return;
      if (openKey) setOpenKey(null);
      else if (file) setFile(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openKey, file]);

  const openFile = (path: string | null) => {
    setFile(path);
    if (path) setPane("details");
  };
  const openEvent = (key: string) => {
    setFilter("all");
    setOpenKey(key);
    setPane("timeline");
  };

  const back = (
    <Button variant="ghost" size="sm" className="-ml-2 mb-3 tabs:hidden" onClick={onBack}>
      <ArrowLeft className="size-4" /> All sessions
    </Button>
  );

  if (one.isPending) {
    return (
      <div className="px-4 py-6 sm:px-7 roomy:px-10">
        {back}
        <div aria-busy="true" aria-label="Loading session" className="max-w-3xl space-y-3">
          <LoadingNote>Loading the session…</LoadingNote>
          <Skeleton className="h-7 w-1/2" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }
  if (one.isError) {
    const gone = one.error instanceof ApiClientError && one.error.code === "not_found";
    return (
      <div className="px-4 py-6 sm:px-7 roomy:px-10">
        {back}
        <State
          icon={gone ? SearchX : ServerCrash}
          title={gone ? "This session isn't recorded anymore" : "Couldn't load this session"}
          action={
            <Button size="sm" onClick={onBack}>
              Show the newest session
            </Button>
          }
        >
          {gone
            ? `It was deleted, or removed by the retention setting${retentionDays ? `, which deletes sessions older than ${retentionDays} days` : ""}. The link may also come from another Buddy.`
            : "The Buddy service didn't return it. Try again in a moment."}
        </State>
      </div>
    );
  }

  const d = one.data;
  const s = d.session;
  return (
    <article aria-labelledby="session-title" className="roomy:grid roomy:h-full roomy:grid-cols-[minmax(0,1fr)_22rem] roomy:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[minmax(0,1fr)_25rem]">
      <div className="relative min-w-0 px-4 pb-16 pt-6 sm:px-7 roomy:overflow-y-auto roomy:px-10">
        {back}
        <header className="mb-6 flex items-start gap-3.5">
          <AgentMark agent={s.agent} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 id="session-title" className="text-title font-bold">
              {agentName(s.agent)} session
            </h2>
            <p className="mt-1 text-ui text-muted">
              Started {new Date(s.startedAt).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })} · {durationPhrase(sessionDuration(s))} · last event {timeAgo(s.lastEventAt)}
            </p>
            <div className="mt-2.5 flex items-start gap-2">
              <span className="mt-[5px] flex items-center gap-1.5">
                <StateDot state={s.state} />
                <span className="sr-only">{STATE_LABEL[s.state]}</span>
              </span>
              <p className={cn("max-w-prose text-meta", s.state === "active" ? "text-ok" : "text-muted")}>{stateSentence(s)}</p>
            </div>
          </div>
        </header>

        <div role="group" aria-label="Show" className="mb-5 inline-flex items-center gap-0.5 rounded-control border border-line bg-surface p-0.5 roomy:hidden">
          {(["timeline", "details"] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={pane === p}
              onClick={() => setPane(p)}
              className={cn("h-8 rounded-[5px] px-3 text-ui font-medium transition-colors duration-[120ms]", pane === p ? "bg-raised text-fg" : "text-muted hover:text-fg")}
            >
              {p === "timeline" ? "Timeline" : "Session details"}
            </button>
          ))}
        </div>

        <div className={cn(pane !== "timeline" && "max-roomy:hidden")}>
          <SessionTimeline detail={d} items={items} filter={filter} onFilter={setFilter} openKey={openKey} onOpen={setOpenKey} onFile={openFile} />
        </div>
      </div>

      <div className={cn("relative min-w-0 px-4 pb-16 sm:px-7 roomy:overflow-y-auto roomy:border-l roomy:border-line roomy:bg-surface/40 roomy:px-6 roomy:pt-6", pane !== "details" && "max-roomy:hidden")}>
        <div>
          <SessionInspector
            projectId={projectId}
            detail={d}
            file={file}
            onFile={openFile}
            onEvent={openEvent}
            context={{ droppedEvents: dropped, retentionDays }}
            remove={<DeleteSession projectId={projectId} sessionId={sessionId} onDeleted={onBack} />}
          />
        </div>
      </div>
    </article>
  );
}

function DeleteSession({ projectId, sessionId, onDeleted }: { projectId: string; sessionId: string; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteSession(projectId);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="ghost" size="sm" className="-ml-2 text-danger hover:text-danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" /> Delete this record
      </Button>
      <DialogContent title="Delete this session record?" description="Buddy forgets this session and its timeline. Your project and the agent's own history are not affected. This can't be undone.">
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Keep it</Button>
          </DialogClose>
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() =>
              void remove
                .mutateAsync(sessionId)
                .then(() => {
                  setOpen(false);
                  onDeleted();
                })
                .catch(() => undefined)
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
