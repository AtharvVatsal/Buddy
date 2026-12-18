import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";
import type { ConnectResult, IntegrationScope, PlanStep } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { AgentUi } from "./agents";
import { useAgentConnect, useAgentDisconnect, useAgentPreview } from "./queries";

interface Props {
  projectId: string;
  agent: AgentUi;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Which action the dialog performs. */
  mode: "connect" | "disconnect";
  /** The scope to preselect (e.g. where Buddy is currently installed when disconnecting). */
  initialScope?: IntegrationScope;
}

export function ConnectDialog({ projectId, agent, open, onOpenChange, mode, initialScope = "project" }: Props) {
  const title = mode === "connect" ? `Connect ${agent.name}` : `Disconnect ${agent.name}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide title={title} description={mode === "connect" ? "Buddy will show exactly what it is going to change before it changes anything." : "Buddy removes only what it added. Everything else in your settings stays as it is."}>
        {open ? <Body key={mode} {...{ projectId, agent, mode, initialScope }} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ projectId, agent, mode, initialScope }: { projectId: string; agent: AgentUi; mode: "connect" | "disconnect"; initialScope: IntegrationScope }) {
  const [scope, setScope] = useState<IntegrationScope>(initialScope);
  const connect = useAgentConnect(projectId, agent.agent);
  const disconnect = useAgentDisconnect(projectId, agent.agent);
  const action = mode === "connect" ? connect : disconnect;
  const preview = useAgentPreview(projectId, agent.agent, scope, mode === "connect" && !action.data);

  if (action.data) return <Result result={action.data} mode={mode} name={agent.name} />;

  const previewError = preview.error ? (preview.error instanceof ApiClientError ? preview.error.message : "Couldn't prepare the preview.") : null;
  const actionError = action.error ? (action.error instanceof ApiClientError ? action.error.message : "That didn't work.") : null;
  const canGo = !action.isPending && (mode === "disconnect" || (preview.isSuccess && !previewError));

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-[13px] font-medium">Where should this apply?</legend>
        {agent.scopes.map((s) => (
          <label key={s.id} className={cn("flex cursor-pointer gap-3 rounded-control border px-3.5 py-3 transition-colors", scope === s.id ? "border-accent bg-accent-soft" : "border-line-strong hover:border-faint")}>
            <input type="radio" name="scope" value={s.id} checked={scope === s.id} onChange={() => setScope(s.id)} className="mt-1 accent-[var(--color-accent)]" />
            <span>
              <span className="block text-sm font-medium">{s.title}</span>
              <span className="mt-0.5 block text-[13px] leading-relaxed text-muted">{s.text}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {mode === "connect" ? (
        preview.isPending ? (
          <p aria-busy="true" className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" /> Checking what would change…
          </p>
        ) : previewError ? (
          <p role="alert" className="rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {previewError}
          </p>
        ) : preview.data ? (
          <div className="space-y-4">
            {preview.data.steps.map((step) => (
              <StepView key={step.id} step={step} />
            ))}
            {preview.data.warnings.length > 0 ? (
              <ul className="space-y-1.5">
                {preview.data.warnings.map((w) => (
                  <li key={w} className="flex gap-2 rounded-control border border-signal/30 bg-signal-soft px-3 py-2 text-[13px] text-signal">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {preview.data.afterwards.length > 0 ? (
              <div className="rounded-control border border-signal/40 bg-signal-soft px-3 py-2 text-[13px]">
                <p className="font-medium">After connecting, you still need to:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {preview.data.afterwards.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {preview.data.willBackUp.length > 0 ? (
              <div className="text-[13px] text-muted">
                <p>Buddy copies these files to its own backup folder first:</p>
                <ul className="mt-1 space-y-0.5">
                  {preview.data.willBackUp.map((f) => (
                    <li key={f} className="break-all font-mono text-[12px] text-faint">
                      {f}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null
      ) : (
        <p className="text-sm text-muted">{agent.removes(scope)}</p>
      )}

      {actionError ? (
        <p role="alert" className="rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {actionError}
        </p>
      ) : null}

      <div className="sticky -bottom-6 -mx-6 -mb-6 flex justify-end gap-2 border-t border-line bg-surface px-6 py-4">
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button variant={mode === "connect" ? "primary" : "danger"} disabled={!canGo} onClick={() => action.mutate(scope)}>
          {action.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
          {mode === "connect" ? (action.isPending ? "Connecting…" : `Connect ${agent.name}`) : action.isPending ? "Disconnecting…" : "Disconnect"}
        </Button>
      </div>
    </div>
  );
}

function StepView({ step }: { step: PlanStep }) {
  return (
    <section aria-label={step.title} className={cn("rounded-control border px-4 py-3", step.available ? "border-line-strong" : "border-line opacity-70")}>
      <h3 className="text-sm font-medium">{step.title}</h3>
      <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{step.detail}</p>
      {step.file ? <p className="mt-1.5 break-all font-mono text-[12px] text-faint">{step.file}</p> : null}
      {step.changes.length > 0 ? (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13px] text-fg/90">
          {step.changes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      ) : null}
      {step.after ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-[13px] text-fg underline decoration-faint hover:decoration-fg">Show exactly what will be written</summary>
          <pre className="mt-2 max-h-56 overflow-auto rounded-control bg-canvas p-3 font-mono text-[12px] leading-relaxed text-muted">{step.after}</pre>
        </details>
      ) : null}
    </section>
  );
}

function Result({ result, mode, name }: { result: ConnectResult; mode: "connect" | "disconnect"; name: string }) {
  return (
    <div className="space-y-4" aria-live="polite">
      <p className={cn("text-sm font-medium", result.ok ? "text-ok" : "text-signal")}>
        {result.ok ? (mode === "connect" ? `${name} is connected.` : `${name} is disconnected.`) : mode === "connect" ? "Connected, with problems." : "Disconnected, with problems."}
      </p>

      <ul className="space-y-2">
        {result.steps.map((s) => (
          <Line key={s.id} ok={s.ok} text={s.message} />
        ))}
        {result.verification ? (
          <>
            <Line ok={result.verification.hooks.ok} text={result.verification.hooks.message} label="Hooks check" />
            <Line ok={result.verification.mcp.ok} text={result.verification.mcp.message} label="MCP server check" />
          </>
        ) : null}
      </ul>

      {result.afterwards.length > 0 ? (
        <div className="rounded-control border border-signal/40 bg-signal-soft px-3 py-2 text-[13px]">
          <p className="font-medium">One more thing:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {result.afterwards.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.backups.length > 0 ? (
        <div className="text-[13px] text-muted">
          <p>Copies of the files Buddy changed are in its backup folder:</p>
          <ul className="mt-1 space-y-0.5">
            {result.backups.map((b) => (
              <li key={b} className="break-all font-mono text-[12px] text-faint">
                {b}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex justify-end">
        <DialogClose asChild>
          <Button variant="primary">Done</Button>
        </DialogClose>
      </div>
    </div>
  );
}

function Line({ ok, text, label }: { ok: boolean; text: string; label?: string }) {
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <li className="flex items-start gap-2 text-[13px]">
      <Icon className={cn("mt-0.5 size-4 shrink-0", ok ? "text-ok" : "text-danger")} aria-label={ok ? "Succeeded" : "Failed"} />
      <span className={ok ? "text-fg/90" : "text-danger"}>
        {label ? <span className="font-medium">{label}: </span> : null}
        {text}
      </span>
    </li>
  );
}
