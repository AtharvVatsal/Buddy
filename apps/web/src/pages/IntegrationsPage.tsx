import { AlertTriangle, Loader2, PlugZap, ServerCrash } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { HooksState, IntegrationStatus, Verification } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LEAD_TITLE } from "@/components/ui/lead";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { AGENTS, type AgentUi } from "@/features/integrations/agents";
import { ConnectDialog } from "@/features/integrations/ConnectDialog";
import { useAgentStatus, useAgentVerify } from "@/features/integrations/queries";
import { useCurrentProject } from "@/features/projects/queries";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { PageHeader } from "@/layout/PageHeader";

const HOOK_TEXT: Record<HooksState, { text: string; tone: "good" | "warn" | "bad" | "muted" }> = {
  installed: { text: "Installed", tone: "good" },
  partial: { text: "Only partly installed", tone: "warn" },
  outdated: { text: "Installed, but pointing somewhere else (reconnect to fix)", tone: "warn" },
  missing: { text: "Not installed", tone: "muted" },
  unreadable: { text: "The settings file can't be read, so Buddy won't touch it", tone: "bad" },
};

const TONE = { good: "text-ok", warn: "text-signal", bad: "text-danger", muted: "text-muted" } as const;

/** The three states from the spec: installed, connected, and actually working right now. */
function headline(s: IntegrationStatus, agent: AgentUi): { text: string; tone: keyof typeof TONE } {
  if (s.overall === "connected" && s.lastSession?.state === "active") return { text: "Working now", tone: "good" };
  if (s.overall === "connected") return { text: "Connected", tone: "good" };
  if (s.overall === "partial") return { text: "Partly connected", tone: "warn" };
  return { text: s.installed ? "Not connected" : `${agent.name} not found`, tone: "muted" };
}

export function IntegrationsPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Content key={project.id} projectId={project.id} projectName={project.name} />;
}

/** Partly connected, or an MCP server the agent couldn't use: set up once, now needs repair. Not connected at all is a choice, not a fault. */
const needsRepair = (s: IntegrationStatus | undefined) => !!s && (s.overall === "partial" || s.mcp.state === "failed");

function Content({ projectId, projectName }: { projectId: string; projectName: string }) {
  // The same queries the cards read (shared cache), only to put one that needs repair first.
  const claude = useAgentStatus(projectId, "claude");
  const codex = useAgentStatus(projectId, "codex");
  const codexFirst = needsRepair(codex.data) && !needsRepair(claude.data);
  const order = codexFirst ? [AGENTS.codex, AGENTS.claude] : [AGENTS.claude, AGENTS.codex];
  return (
    <>
      <PageHeader title="Integrations" description={`Connect Buddy to your coding agents for ${projectName}.`} className="max-w-[1560px]" />
      <div className="grid max-w-[1560px] items-start gap-x-16 gap-y-12 px-4 pb-16 pt-1 sm:px-6 lg:px-10 xl:grid-cols-2 2xl:px-12">
        {order.map((agent) => (
          <AgentCard key={agent.agent} projectId={projectId} agent={agent} />
        ))}
      </div>
    </>
  );
}

function AgentCard({ projectId, agent }: { projectId: string; agent: AgentUi }) {
  const status = useAgentStatus(projectId, agent.agent);
  const verify = useAgentVerify(projectId, agent.agent);
  const [dialog, setDialog] = useState<"connect" | "disconnect" | null>(null);
  const headingId = `${agent.agent}-heading`;

  const s = status.data;
  const head = s ? headline(s, agent) : null;
  // Preselect "this project" (the recommendation) unless Buddy is set up for all projects and not for this one.
  const inUser = !!s && (s.hooks.user.state !== "missing" || s.mcp.scope === "user");
  const inProject = !!s && (s.hooks.project.state !== "missing" || s.mcp.scope === "project");
  const installedScope = inUser && !inProject ? "user" : "project";

  const lead = needsRepair(s);

  return (
    <section
      aria-labelledby={headingId}
      className={cn("min-w-0", lead && "rounded-r-panel border-l-2 border-signal bg-signal-soft py-5 pl-5 pr-5 sm:pl-6")}
    >
      {lead ? (
        <p className="mb-2 flex items-center gap-2 text-meta font-semibold text-signal">
          <AlertTriangle aria-hidden className="size-4" strokeWidth={2} />
          Needs your attention
        </p>
      ) : null}
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className={cn("flex flex-wrap items-baseline gap-x-3 gap-y-1", lead && "flex-col items-start gap-2")}>
          <h2 id={headingId} className={lead ? LEAD_TITLE : "text-lead font-semibold"}>
            {agent.name}
          </h2>
          {head ? (
            <span data-headline className={cn("font-medium", lead ? "text-section" : "text-ui", TONE[head.tone])}>
              {head.text}
            </span>
          ) : null}
        </div>
        {s?.version ? <span className="font-mono text-micro text-faint">{s.version}</span> : null}
      </div>
      <p className="mt-1.5 max-w-[64ch] text-ui leading-relaxed text-muted">{agent.blurb}</p>

      {status.isPending ? (
        <div aria-busy="true" aria-label={`Checking ${agent.name}`} className="mt-5 space-y-3">
          <LoadingNote>Checking {agent.name}…</LoadingNote>
          <Skeleton className="h-5 w-72" />
          <Skeleton className="h-5 w-96 max-w-full" />
          <Skeleton className="h-5 w-64" />
        </div>
      ) : status.isError ? (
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
      ) : s ? (
        <>
          <dl className="mt-5 divide-y divide-line border-y border-line text-ui">
            <Row label={`${agent.name} command`}>
              {s.installed ? <span>Found</span> : <span className="text-signal">Not found on this computer. Hooks can still be set up; the MCP server needs it.</span>}
            </Row>
            <Row label="Activity hooks">
              <HooksLine label="This project" state={s.hooks.project.state} />
              <HooksLine label="All projects" state={s.hooks.user.state} />
              {agent.hooksNote && s.overall !== "not_connected" ? <p className="pt-1 text-meta text-muted">{agent.hooksNote}</p> : null}
            </Row>
            <Row label="MCP server">
              {s.mcp.state === "connected" ? <span className="text-ok">Connected{scopeText(s.mcp.scope)}</span> : null}
              {s.mcp.state === "registered" ? <span className="text-ok">Registered{scopeText(s.mcp.scope)}. {agent.name} starts it when a session begins.</span> : null}
              {s.mcp.state === "failed" ? <span className="text-danger">{[agent.mcpFailedPrefix, s.mcp.detail].filter(Boolean).join(": ") || `Registered, but ${agent.name} couldn't use it`}</span> : null}
              {s.mcp.state === "missing" ? <span className="text-muted">Not registered</span> : null}
              {s.mcp.state === "unknown" ? <span className="text-muted">{s.mcp.detail ?? "Couldn't check"}</span> : null}
            </Row>
            <Row label="Latest session">
              {s.lastSession ? (
                <span>
                  {s.lastSession.state === "active" ? <span className="font-medium text-ok">Working now</span> : <>Last active {timeAgo(s.lastSession.lastEventAt)}</>}{" "}
                  <Link to="/sessions" className="text-fg underline decoration-line-strong hover:decoration-fg underline-offset-2">
                    View sessions
                  </Link>
                </span>
              ) : (
                <span className="text-muted">None recorded yet</span>
              )}
            </Row>
            {s.droppedEvents ? (
              <Row label="Not recorded">
                <span className="text-signal">
                  {s.droppedEvents.count === 1 ? "1 event" : `${s.droppedEvents.count} events`} from {agent.name} {s.droppedEvents.count === 1 ? "wasn't" : "weren't"} recorded, the last {timeAgo(s.droppedEvents.lastAt)}: Buddy wasn't running and the backlog the hook keeps was full. Keep Buddy running while
                  you work so sessions are complete.
                </span>
              </Row>
            ) : null}
          </dl>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={() => setDialog("connect")}>
              <PlugZap className="size-4" /> {s.overall === "not_connected" ? `Connect ${agent.name}` : "Reconnect"}…
            </Button>
            {s.overall !== "not_connected" ? (
              <>
                <Button onClick={() => verify.mutate()} disabled={verify.isPending}>
                  {verify.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
                  Check connection
                </Button>
                <Button variant="ghost" className="text-danger hover:text-danger" onClick={() => setDialog("disconnect")}>
                  Disconnect…
                </Button>
              </>
            ) : null}
          </div>
          {verify.data ? <VerifyResult v={verify.data} name={agent.name} /> : null}
          {verify.isError ? (
            <p role="alert" className="mt-3 text-meta text-danger">
              Couldn't run the check.
            </p>
          ) : null}
        </>
      ) : null}

      <ConnectDialog projectId={projectId} agent={agent} open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)} mode={dialog ?? "connect"} initialScope={installedScope} />
    </section>
  );
}

function scopeText(scope: IntegrationStatus["mcp"]["scope"]): string {
  if (!scope) return "";
  return ` (${scope === "project" ? "this project" : scope === "user" ? "all projects" : "set up elsewhere"})`;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 space-y-0.5">{children}</dd>
    </div>
  );
}

function HooksLine({ label, state }: { label: string; state: HooksState }) {
  const h = HOOK_TEXT[state];
  return (
    <p>
      <span className="text-muted">{label}: </span>
      <span className={TONE[h.tone]}>{h.text}</span>
    </p>
  );
}

function VerifyResult({ v, name }: { v: Verification; name: string }) {
  return (
    <ul aria-label={`${name} connection check`} className="mt-4 space-y-1.5 text-meta">
      {[
        ["Hooks", v.hooks],
        ["MCP server", v.mcp],
      ].map(([label, r]) => (
        <li key={label as string} className={(r as Verification["hooks"]).ok ? "text-ok" : "text-danger"}>
          <span className="font-medium">{label as string}: </span>
          {(r as Verification["hooks"]).message}
        </li>
      ))}
    </ul>
  );
}
