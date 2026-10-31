import { Loader2, PlugZap, ServerCrash } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { ClaudeStatus, HooksState, Verification } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { ConnectDialog } from "@/features/integrations/ConnectDialog";
import { useClaudeStatus, useClaudeVerify } from "@/features/integrations/queries";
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

const TONE = { good: "text-teal", warn: "text-warn", bad: "text-danger", muted: "text-muted" } as const;

/** The three states from the spec: installed, connected, and actually working right now. */
function headline(s: ClaudeStatus): { text: string; tone: keyof typeof TONE } {
  if (s.overall === "connected" && s.lastSession?.state === "active") return { text: "Working now", tone: "good" };
  if (s.overall === "connected") return { text: "Connected", tone: "good" };
  if (s.overall === "partial") return { text: "Partly connected", tone: "warn" };
  return { text: s.installed ? "Not connected" : "Claude Code not found", tone: "muted" };
}

export function IntegrationsPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Content key={project.id} projectId={project.id} projectName={project.name} />;
}

function Content({ projectId, projectName }: { projectId: string; projectName: string }) {
  const status = useClaudeStatus(projectId);
  const verify = useClaudeVerify(projectId);
  const [dialog, setDialog] = useState<"connect" | "disconnect" | null>(null);

  const s = status.data;
  const head = s ? headline(s) : null;
  // Preselect "this project" (the recommendation) unless Buddy is set up for all projects and not for this one.
  const inUser = !!s && (s.hooks.user.state !== "missing" || s.mcp.scope === "user");
  const inProject = !!s && (s.hooks.project.state !== "missing" || s.mcp.scope === "project");
  const installedScope = inUser && !inProject ? "user" : "project";

  return (
    <>
      <PageHeader title="Integrations" description={`Connect Buddy to your coding agents for ${projectName}.`} />
      <div className="max-w-3xl space-y-10 px-6 py-8 lg:px-10">
        <section aria-labelledby="claude-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div className="flex items-baseline gap-3">
              <h2 id="claude-heading" className="text-[17px] font-semibold tracking-tight">
                Claude Code
              </h2>
              {head ? <span className={cn("text-sm font-medium", TONE[head.tone])}>{head.text}</span> : null}
            </div>
            {s?.version ? <span className="font-mono text-xs text-faint">{s.version}</span> : null}
          </div>
          <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted">
            Lets Claude read this project's memory before it works, suggest notes to save, and lets Buddy show what it did.
          </p>

          {status.isPending ? (
            <div aria-busy="true" aria-label="Checking Claude Code" className="mt-5 space-y-3">
              <Skeleton className="h-5 w-72" />
              <Skeleton className="h-5 w-96 max-w-full" />
              <Skeleton className="h-5 w-64" />
            </div>
          ) : status.isError ? (
            <div className="mt-5">
              <State
                tone="danger"
                icon={ServerCrash}
                title="Couldn't check Claude Code"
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
              <dl className="mt-5 divide-y divide-line/70 border-y border-line/70 text-sm">
                <Row label="Claude Code command">{s.installed ? <span>Found</span> : <span className="text-warn">Not found on this computer's PATH. Hooks can still be set up; the MCP server needs it.</span>}</Row>
                <Row label="Activity hooks">
                  <HooksLine label="This project" state={s.hooks.project.state} />
                  <HooksLine label="All projects" state={s.hooks.user.state} />
                </Row>
                <Row label="MCP server">
                  {s.mcp.state === "connected" ? <span className="text-teal">Connected{s.mcp.scope ? ` (${s.mcp.scope === "project" ? "this project" : s.mcp.scope === "user" ? "all projects" : "set up elsewhere"})` : ""}</span> : null}
                  {s.mcp.state === "failed" ? <span className="text-danger">Registered, but Claude Code couldn't start it{s.mcp.detail ? `: ${s.mcp.detail}` : ""}</span> : null}
                  {s.mcp.state === "missing" ? <span className="text-muted">Not registered</span> : null}
                  {s.mcp.state === "unknown" ? <span className="text-muted">{s.mcp.detail ?? "Couldn't check"}</span> : null}
                </Row>
                <Row label="Latest session">
                  {s.lastSession ? (
                    <span>
                      {s.lastSession.state === "active" ? <span className="font-medium text-teal">Working now</span> : <>Last active {timeAgo(s.lastSession.lastEventAt)}</>}{" "}
                      <Link to="/sessions" className="text-accent-strong underline-offset-2 hover:underline">
                        View sessions
                      </Link>
                    </span>
                  ) : (
                    <span className="text-muted">None recorded yet</span>
                  )}
                </Row>
              </dl>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Button variant="primary" onClick={() => setDialog("connect")}>
                  <PlugZap className="size-4" /> {s.overall === "not_connected" ? "Connect Claude Code" : "Reconnect"}…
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
              {verify.data ? <VerifyResult v={verify.data} /> : null}
              {verify.isError ? (
                <p role="alert" className="mt-3 text-[13px] text-danger">
                  Couldn't run the check.
                </p>
              ) : null}
            </>
          ) : null}
        </section>

        <section aria-labelledby="codex-heading" className="border-t border-line pt-8">
          <div className="flex items-baseline gap-3">
            <h2 id="codex-heading" className="text-[17px] font-semibold tracking-tight">
              Codex
            </h2>
            <span className="text-sm text-muted">Not available yet</span>
          </div>
          <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted">Buddy will support Codex once its hooks and MCP setup have been tested against a real install. Claude Code comes first.</p>
        </section>
      </div>

      <ConnectDialog projectId={projectId} open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)} mode={dialog ?? "connect"} initialScope={installedScope} />
    </>
  );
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

function VerifyResult({ v }: { v: Verification }) {
  return (
    <ul aria-label="Connection check" className="mt-4 space-y-1.5 text-[13px]">
      {[
        ["Hooks", v.hooks],
        ["MCP server", v.mcp],
      ].map(([label, r]) => (
        <li key={label as string} className={(r as Verification["hooks"]).ok ? "text-teal" : "text-danger"}>
          <span className="font-medium">{label as string}: </span>
          {(r as Verification["hooks"]).message}
        </li>
      ))}
    </ul>
  );
}
