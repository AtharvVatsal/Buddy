import { Loader2, PlugZap, RefreshCw, ServerCrash } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { IntegrationStatus, Verification } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { AgentMark } from "@/features/sessions/SessionViews";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import type { AgentUi } from "./agents";
import { CheckGlyph } from "./CheckGlyph";
import { ConnectDialog } from "./ConnectDialog";
import { CHECK_WORDS, checkParts, climb, connectionKey, type Check, type HeadlineKind, type Rung } from "./ladder";
import { useAgentStatus, useAgentVerify, useReconcile, useWriteState } from "./queries";

const HEADLINE: Record<HeadlineKind, { check: Check; tone: string }> = {
  working: { check: "ok", tone: "text-ok" },
  connected: { check: "ok", tone: "text-ok" },
  attention: { check: "attention", tone: "text-signal" },
  unknown: { check: "unknown", tone: "text-fg" },
  shared_only: { check: "off", tone: "text-muted" },
  not_connected: { check: "off", tone: "text-muted" },
  not_found: { check: "off", tone: "text-muted" },
};
const PART_WORDS = { ok: "passed", attention: "didn't pass", unknown: "no answer" } as const;

/** One agent as a ladder of checks: what holds, what doesn't, what couldn't be told, and what to do about it. */
export function AgentPanel({ projectId, agent }: { projectId: string; agent: AgentUi }) {
  const status = useAgentStatus(projectId, agent.agent);
  const verify = useAgentVerify(projectId, agent.agent);
  const [dialog, setDialog] = useState<"connect" | "disconnect" | null>(null);
  /** The latest check's result and the connection it describes. */
  const [check, setCheck] = useState<{ of: string; found: Verification } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const headingId = `${agent.agent}-heading`;

  const s = status.data;
  const checked = s && check?.of === connectionKey(s) ? check.found : null;

  // A write whose answer was lost blocks every other one until the checks have been read again, also after this page
  // was left or reloaded.
  const write = useWriteState(agent.agent);
  const reconcile = useReconcile(projectId, agent.agent);
  const { isIdle, mutate: readAgain, reset: forget } = reconcile;
  useEffect(() => {
    if (write === "writing") forget();
    if (write === "unknown" && isIdle) readAgain(undefined, { onSuccess: (r) => setCheck({ of: connectionKey(r.status), found: r.verification }) });
  }, [write, isIdle, readAgain, forget]);
  const ladder = s ? climb(s, agent, checked) : null;
  const stale = !!s && (status.isError || write === "unknown");
  const readAt = timeAgo(new Date(status.dataUpdatedAt).toISOString());
  const kind = ladder?.headline.kind;
  const head = kind ? HEADLINE[kind] : null;

  const refresh = () => {
    setRefreshing(true);
    void status.refetch().finally(() => setRefreshing(false));
  };

  return (
    <section aria-labelledby={headingId} className={cn("min-w-0 rounded-panel bg-panel px-4 py-5 shadow-panel sm:px-6", kind === "attention" && "ring-1 ring-inset ring-signal/45")}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          <AgentMark agent={agent.agent === "claude" ? "claude-code" : agent.agent} size="lg" />
          <h2 id={headingId} className="text-lead font-bold">
            {agent.name}
          </h2>
        </div>
        {ladder && head ? (
          <p className="flex items-center gap-2 text-section font-semibold">
            {stale ? <span className="font-normal text-muted">Last known:</span> : null}
            <CheckGlyph check={head.check} className={stale ? "text-faint" : undefined} />
            <span data-headline className={stale ? "text-muted" : head.tone}>
              {ladder.headline.text}
            </span>
          </p>
        ) : null}
      </div>
      <p className="mt-3 max-w-[68ch] text-ui leading-relaxed text-muted">{agent.blurb}</p>

      {status.isPending ? (
        <div aria-busy="true" aria-label={`Checking ${agent.name}`} className="mt-5 space-y-3">
          <LoadingNote>Checking {agent.name}…</LoadingNote>
          <Skeleton className="h-5 w-72 max-w-full" />
          <Skeleton className="h-5 w-96 max-w-full" />
          <Skeleton className="h-5 w-64 max-w-full" />
        </div>
      ) : !s || !ladder ? (
        <div className="mt-5">
          <State
            tone="danger"
            icon={ServerCrash}
            title={`Couldn't check ${agent.name}`}
            action={
              <Button size="sm" onClick={() => void status.refetch()}>
                Try again
              </Button>
            }
          >
            The Buddy service didn't answer.
          </State>
        </div>
      ) : (
        <>
          {write === "unknown" ? (
            <div role="alert" className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-control bg-signal-soft px-3 py-2 text-meta text-signal">
              <span className="min-w-0">
                {`Buddy doesn't know yet what the last change did, so nothing more can be changed for ${agent.name}. ${reconcile.isError ? "It still isn't answering." : "It is reading each check again."}`}
              </span>
              {reconcile.isError ? (
                <Button size="sm" onClick={() => readAgain()}>
                  Read the checks again
                </Button>
              ) : null}
            </div>
          ) : status.isError ? (
            <p role="alert" className="mt-4 rounded-control bg-signal-soft px-3 py-2 text-meta text-signal">
              {`Couldn't refresh: the Buddy service didn't answer. This is the last known status, read ${readAt}.`}
            </p>
          ) : null}

          <ol aria-label={`${agent.name} checks`} className="mt-4">
            {ladder.rungs.map((r, i) => (
              <RungRow key={r.id} rung={r} last={i === ladder.rungs.length - 1} note={r.id === "hooks-project" && ladder.setUp && kind !== "shared_only" ? agent.hooksNote : undefined}>
                {r.id === "session" && s.lastSession ? (
                  <Link to="/sessions" className="shrink-0 text-meta text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">
                    View sessions
                  </Link>
                ) : null}
              </RungRow>
            ))}
          </ol>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button variant={kind === "attention" ? "signal" : kind === "connected" || kind === "working" || kind === "unknown" ? "secondary" : "primary"} disabled={write !== null} onClick={() => setDialog("connect")}>
              <PlugZap aria-hidden className="size-4" /> {ladder.setUp && kind !== "shared_only" ? "Reconnect…" : `Connect ${agent.name}…`}
            </Button>
            {ladder.setUp ? (
              <>
                <Button
                  disabled={verify.isPending || write !== null}
                  onClick={() => verify.mutate(undefined, { onSuccess: (found) => setCheck({ of: connectionKey(s), found }) })}
                >
                  {verify.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
                  {verify.isPending ? "Checking…" : "Check connection"}
                </Button>
                <Button variant="ghost" className="text-danger hover:text-danger" disabled={write !== null} onClick={() => setDialog("disconnect")}>
                  Disconnect…
                </Button>
              </>
            ) : null}
            <span className="ml-auto flex items-center gap-1 text-meta text-faint">
              {stale ? null : `Read ${readAt}`}
              <Button size="sm" variant="ghost" aria-label={`Refresh ${agent.name}`} disabled={refreshing} onClick={refresh}>
                <RefreshCw aria-hidden className={cn("size-3.5", refreshing && "animate-spin")} /> Refresh
              </Button>
            </span>
          </div>

          {checked ? (
            <ul aria-label={`${agent.name} connection check`} className="mt-4 space-y-2 rounded-control bg-canvas px-3.5 py-3 text-meta">
              {checkParts(checked, s).map((p) => (
                <li key={p.label} className="flex items-start gap-2">
                  <CheckGlyph check={p.check} className="size-4 translate-y-px" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-semibold">{`${p.label}: `}</span>
                    <span className="text-muted">{p.message}</span>
                    <span className="sr-only">{` (${PART_WORDS[p.check]})`}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {verify.isError ? (
            <p role="alert" className="mt-3 text-meta text-danger">
              Couldn't run the check: the Buddy service didn't answer.
            </p>
          ) : null}
        </>
      )}

      <ConnectDialog
        projectId={projectId}
        agent={agent}
        status={s}
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        onChanged={() => setCheck(null)}
        reconcile={reconcile}
        mode={dialog ?? "connect"}
        initialScope={s ? startScope(s, dialog ?? "connect") : "project"}
      />
    </section>
  );
}

/**
 * The scope to preselect: "this project" (the recommendation), unless Buddy is only set up for all projects, or it
 * is those hooks a reconnect has to put right.
 */
function startScope(s: IntegrationStatus, mode: "connect" | "disconnect") {
  const broken = (x: string) => x === "partial" || x === "outdated";
  if (mode === "connect" && broken(s.hooks.user.state) && !broken(s.hooks.project.state)) return "user" as const;
  const inUser = s.hooks.user.state !== "missing" || s.mcp.scope === "user";
  const inProject = s.hooks.project.state !== "missing" || s.mcp.scope === "project";
  return inUser && !inProject ? ("user" as const) : ("project" as const);
}

function RungRow({ rung, last, note, children }: { rung: Rung; last: boolean; note?: string | undefined; children?: ReactNode }) {
  const loud = rung.check === "attention" || rung.check === "lost" || rung.check === "unknown";
  return (
    <li aria-label={`${rung.title}: ${CHECK_WORDS[rung.check]}`} className="relative flex gap-3 pb-4 last:pb-0">
      {last ? null : <span aria-hidden className="absolute bottom-0.5 left-[8.5px] top-[22px] w-px bg-line-strong" />}
      <CheckGlyph check={rung.check} className="mt-px" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 className="text-ui font-semibold">{rung.title}</h3>
          {children}
        </div>
        <p className={cn("mt-0.5 max-w-[72ch] text-ui [overflow-wrap:anywhere]", loud ? "text-fg" : "text-muted")}>{rung.text}</p>
        {rung.file && rung.check !== "not_needed" ? <p className="mt-0.5 break-all font-mono text-micro text-faint">{rung.file}</p> : null}
        {rung.next ? <p className="mt-1 max-w-[72ch] text-meta font-medium text-signal">{rung.next}</p> : null}
        {note ? <p className="mt-1 max-w-[72ch] text-meta text-muted">{note}</p> : null}
      </div>
    </li>
  );
}
