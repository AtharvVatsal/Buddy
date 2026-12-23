import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ConnectResult, IntegrationScope, IntegrationStatus, PlanStep } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { useCurrentProject } from "@/features/projects/queries";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { outcomeUnknown } from "@/lib/outcome";
import type { AgentUi } from "./agents";
import { CheckGlyph } from "./CheckGlyph";
import { connectEffects, disconnectEffects, type Effect } from "./effects";
import { climb, leftToDo, sentence, type Left } from "./ladder";
import { useAgentConnect, useAgentDisconnect, useAgentPreview, type useReconcile } from "./queries";

interface Props {
  projectId: string;
  agent: AgentUi;
  /** The status last read: it names the files a disconnect changes. */
  status: IntegrationStatus | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The connection was written to, or may have been. */
  onChanged?: () => void;
  /** Finds out what a write did when its answer was lost. Until then nothing here can write again. */
  reconcile: ReturnType<typeof useReconcile>;
  /** Which action the dialog performs. */
  mode: "connect" | "disconnect";
  /** The scope to preselect (e.g. where Buddy is currently installed when disconnecting). */
  initialScope?: IntegrationScope;
}

export function ConnectDialog({ projectId, agent, status, open, onOpenChange, onChanged, reconcile, mode, initialScope = "project" }: Props) {
  const title = mode === "connect" ? `Connect ${agent.name}` : `Disconnect ${agent.name}`;
  // Closing wouldn't stop a write that has begun; it would only hide what came of it.
  const [phase, setPhase] = useState<Phase>("choosing");
  const [attempt, setAttempt] = useState(0);
  const promise = mode === "connect" ? "Nothing is changed until you confirm." : "Buddy removes only what it added. Everything else in your settings stays as it is.";
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && phase === "writing") return;
        if (!o) setPhase("choosing");
        onOpenChange(o);
      }}
    >
      <DialogContent wide busy={phase === "writing"} title={title} description={phase === "done" || phase === "lost" ? undefined : promise}>
        {open ? (
          <Body
            key={`${mode}-${attempt}`}
            {...{ projectId, agent, status, mode, initialScope, reconcile, onChanged }}
            onPhase={setPhase}
            onAgain={() => {
              setPhase("choosing");
              setAttempt((n) => n + 1); // starts over, with a new preview
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** `writing` can't be interrupted; `done` has a result to show; `lost` never got one. */
type Phase = "choosing" | "writing" | "done" | "lost";

interface BodyProps {
  projectId: string;
  agent: AgentUi;
  status: IntegrationStatus | undefined;
  mode: "connect" | "disconnect";
  initialScope: IntegrationScope;
  reconcile: ReturnType<typeof useReconcile>;
  onPhase: (phase: Phase) => void;
  onAgain: () => void;
  onChanged: (() => void) | undefined;
}

function Body({ projectId, agent, status, mode, initialScope, reconcile, onPhase, onAgain, onChanged }: BodyProps) {
  const [scope, setScope] = useState<IntegrationScope>(initialScope);
  const { projects } = useCurrentProject();
  const changesId = useId();
  const connect = useAgentConnect(projectId, agent.agent);
  const disconnect = useAgentDisconnect(projectId, agent.agent);
  const action = mode === "connect" ? connect : disconnect;
  const preview = useAgentPreview(projectId, agent.agent, scope, mode === "connect" && !action.data);

  const go = () => {
    onPhase("writing");
    action.mutate(scope, {
      onSettled: (result, err) => {
        onPhase(result ? "done" : err && outcomeUnknown(err) ? "lost" : "choosing");
        onChanged?.();
      },
    });
  };

  if (action.data) return <Result result={action.data} mode={mode} scope={scope} agent={agent} />;
  if (action.error && outcomeUnknown(action.error)) return <Lost {...{ agent, mode, scope, reconcile, onAgain }} />;

  const previewError = preview.error ? (preview.error instanceof ApiClientError ? preview.error.message : "Couldn't prepare the preview.") : null;
  const actionError = action.error ? `${action.error.message} Nothing was changed.` : null;
  const project = projects.find((p) => p.id === projectId);
  const effects = !project ? null : mode === "disconnect" ? (status ? disconnectEffects(status, scope, agent, project) : null) : preview.data && !previewError ? connectEffects(preview.data, agent, project) : null;
  // no write before the page can say which files it touches
  const canGo = !action.isPending && effects !== null;

  return (
    <div className="space-y-5">
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-meta font-medium">Where should this apply?</legend>
        {agent.scopes.map((s) => (
          <label key={s.id} className={cn("flex cursor-pointer gap-3 rounded-control border px-3.5 py-3 transition-colors", scope === s.id ? "border-accent bg-accent-soft" : "border-line-strong hover:border-faint")}>
            <input type="radio" name="scope" value={s.id} checked={scope === s.id} disabled={action.isPending} onChange={() => setScope(s.id)} className="mt-1 self-start accent-[var(--color-accent)]" />
            <span>
              <span className="block text-ui font-medium">{s.title}</span>
              {/* said of connecting; what a disconnect does is said below */}
              {mode === "connect" ? <span className="mt-0.5 block text-meta leading-relaxed text-muted">{s.text}</span> : null}
            </span>
          </label>
        ))}
      </fieldset>

      {effects ? <Changes id={changesId} title={mode === "connect" ? "What connecting changes" : "What disconnecting changes"} effects={effects} /> : null}

      {mode === "connect" ? (
        preview.isPending ? (
          <p aria-busy="true" className="flex items-center gap-2 text-ui text-muted">
            <Loader2 className="size-4 animate-spin" /> Checking what would change…
          </p>
        ) : previewError ? (
          <p role="alert" className="rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-meta text-danger [overflow-wrap:anywhere]">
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
                  <li key={w} className="flex gap-2 rounded-control border border-signal/30 bg-signal-soft px-3 py-2 text-meta text-signal">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{w}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {preview.data.afterwards.length > 0 ? (
              <div className="rounded-control border border-signal/40 bg-signal-soft px-3 py-2 text-meta">
                <p className="font-medium">After connecting, you still need to:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {preview.data.afterwards.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {preview.data.willBackUp.length > 0 ? (
              <div className="text-meta text-muted">
                <p>Buddy copies these files to its own backup folder first:</p>
                <ul className="mt-1 space-y-0.5">
                  {preview.data.willBackUp.map((f) => (
                    <li key={f} className="break-all font-mono text-micro text-faint">
                      {f}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null
      ) : (
        <p className="text-ui text-muted">Notes, memories and recorded sessions in Buddy are kept.</p>
      )}

      <div className="sticky -bottom-[22px] -mx-6 -mb-[22px] flex flex-wrap items-center justify-end gap-2 border-t border-line bg-panel px-6 py-4">
        {actionError ? (
          <p role="alert" className="mb-1 max-h-40 w-full overflow-y-auto rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-meta text-danger [overflow-wrap:anywhere]">
            {actionError}
          </p>
        ) : null}
        {action.isPending ? (
          <span role="status" className="mr-auto text-meta text-muted">
            Changing files. This can take a few seconds.
          </span>
        ) : null}
        <DialogClose asChild>
          <Button variant="ghost" disabled={action.isPending}>
            Cancel
          </Button>
        </DialogClose>
        <Button variant={mode === "connect" ? "primary" : "danger"} disabled={!canGo} aria-describedby={effects ? changesId : undefined} onClick={go}>
          {action.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
          {mode === "connect" ? (action.isPending ? "Connecting…" : `Connect ${agent.name}`) : action.isPending ? "Disconnecting…" : "Disconnect"}
        </Button>
      </div>
    </div>
  );
}

/** Where the change is made, the repository first, with each file named in full view: this is what gets confirmed. */
function Changes({ id, title, effects }: { id: string; title: string; effects: Effect[] }) {
  return (
    <section aria-labelledby={`${id}-title`} className="overflow-hidden rounded-control border border-line-strong">
      <h3 id={`${id}-title`} className="px-4 pt-3 text-section font-bold">
        {title}
      </h3>
      <div id={id} className="mt-1">
        {effects.map((e) => (
          <div key={`${e.where}${e.file ?? ""}${e.text}`} role={e.wide ? "note" : undefined} className={cn("border-t px-4 py-3 text-ui leading-relaxed first:border-t-0", e.wide ? "border-signal/30 bg-signal-soft" : "border-line")}>
            <p className={cn("flex items-center gap-1.5 font-semibold", e.wide && "text-signal")}>
              {e.wide ? <AlertTriangle aria-hidden className="size-3.5 shrink-0" /> : null}
              {e.where}
            </p>
            {e.file ? <p className="mt-1 font-mono text-ui font-medium text-fg [overflow-wrap:anywhere]">{e.file}</p> : null}
            <p className="mt-1 text-fg/85">{e.text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function StepView({ step }: { step: PlanStep }) {
  return (
    <section aria-label={step.title} className={cn("rounded-control border px-4 py-3", step.available ? "border-line-strong" : "border-line opacity-70")}>
      <h3 className="text-ui font-medium">{step.title}</h3>
      <p className="mt-0.5 text-meta leading-relaxed text-muted [overflow-wrap:anywhere]">{step.detail}</p>
      {step.file ? <p className="mt-1.5 break-all font-mono text-micro text-faint">{step.file}</p> : null}
      {step.changes.length > 0 ? (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-meta text-fg/90 [overflow-wrap:anywhere]">
          {step.changes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      ) : null}
      {step.after ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-meta text-fg underline decoration-line-strong hover:decoration-fg">Show exactly what will be written</summary>
          {/* long lines wrap, so nothing is out of sight sideways; what is below can be reached by touch, wheel or keys */}
          <pre
            tabIndex={0}
            role="region"
            aria-label={`What will be written: ${step.title}`}
            className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-control bg-canvas p-3 font-mono text-micro leading-relaxed text-muted [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {step.after}
          </pre>
        </details>
      ) : null}
    </section>
  );
}

/** What came of it, judged from the status read afterwards rather than from the action having run. */
function outcome(result: ConnectResult, mode: "connect" | "disconnect", scope: IntegrationScope, agent: AgentUi) {
  const l = climb(result.status, agent, result.verification);
  const kind = l.headline.kind;
  const todo = leftToDo(result.status, agent, mode, scope, result.verification);
  if (mode === "connect") {
    if (result.ok && (kind === "connected" || kind === "working")) return { good: true, text: `${agent.name} is connected.`, todo };
    return { good: false, text: `${result.ok ? "The changes were made." : "That didn't all work."} ${sentence(l)}`, todo };
  }
  if (!result.ok) return { good: false, text: `That didn't all work. ${sentence(l)}`, todo };
  if (kind === "shared_only") return { good: true, text: `${agent.name} is disconnected from this project.`, todo };
  if (!l.setUp) return { good: true, text: `${agent.name} is disconnected.`, todo };
  const userWide = result.status.hooks.user.state !== "missing";
  return { good: false, text: userWide ? `Removed for this project. ${agent.name} is still set up for all your projects.` : `The changes were made. ${sentence(l)}`, todo };
}

function Result({ result, mode, scope, agent }: { result: ConnectResult; mode: "connect" | "disconnect"; scope: IntegrationScope; agent: AgentUi }) {
  const { good, text, todo } = outcome(result, mode, scope, agent);
  // an error the steps or checks above already spell out isn't told again beside what to do about it
  const told = [...result.steps, result.verification?.hooks, result.verification?.mcp].map((m) => m?.message ?? "").join("\n");
  const heading = useRef<HTMLParagraphElement>(null);
  // the button that had focus is gone: move to the outcome, which also reads it out
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="space-y-4">
      <div className={cn("flex items-start gap-2 text-section font-semibold", good ? "text-ok" : "text-signal")}>
        <CheckGlyph check={good ? "ok" : "attention"} className="mt-0.5" />
        <p ref={heading} tabIndex={-1} className="rounded-[4px]">
          {text}
        </p>
      </div>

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

      <LeftToDo items={todo} told={told} />

      {result.afterwards.length > 0 ? (
        <div className="rounded-control border border-signal/40 bg-signal-soft px-3 py-2 text-meta">
          <p className="font-medium">One more thing:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {result.afterwards.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.backups.length > 0 ? (
        <div className="text-meta text-muted">
          <p>Copies of the files Buddy changed are in its backup folder:</p>
          <ul className="mt-1 space-y-0.5">
            {result.backups.map((b) => (
              <li key={b} className="break-all font-mono text-micro text-faint">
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
    <li className="flex items-start gap-2 text-meta">
      <Icon className={cn("mt-0.5 size-4 shrink-0", ok ? "text-ok" : "text-danger")} aria-label={ok ? "Succeeded" : "Failed"} />
      <span className={cn("min-w-0 [overflow-wrap:anywhere]", ok ? "text-fg/90" : "text-danger")}>
        {label ? <span className="font-medium">{label}: </span> : null}
        {text}
      </span>
    </li>
  );
}

/** What is left, one line per check. `told`: what is already spelled out above, so it isn't said twice. */
function LeftToDo({ items, told = "" }: { items: Left[]; told?: string }) {
  if (items.length === 0) return null;
  return (
    <div className="text-meta">
      <p className="font-semibold">What is left to do:</p>
      <ul aria-label="What is left to do" className="mt-1 space-y-1">
        {items.map((r) => (
          <li key={r.id} className="flex items-start gap-2">
            <CheckGlyph check={r.check} className="mt-px size-4" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="font-medium">{`${r.title}: `}</span>
              <span className="text-muted">{told.includes(r.text.replace(/\.$/, "")) ? r.next : `${r.text} ${r.next ?? ""}`}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface LostProps {
  agent: AgentUi;
  mode: "connect" | "disconnect";
  scope: IntegrationScope;
  reconcile: ReturnType<typeof useReconcile>;
  onAgain: () => void;
}

/**
 * After a write whose answer never came. It may have changed something, so there is nothing to press but Close until
 * Buddy has read each check again; then it says what is there and what is left, and only then offers another go.
 */
function Lost({ agent, mode, scope, reconcile, onAgain }: LostProps) {
  const known = reconcile.data;
  const l = known ? climb(known.status, agent, known.verification) : null;
  const left = known ? leftToDo(known.status, agent, mode, scope, known.verification) : [];
  const finished = !!known && left.length === 0;
  const heading = useRef<HTMLParagraphElement>(null);
  const stage = known ? "known" : reconcile.isError ? "silent" : "reading";
  // each stage replaces the button that had focus: move to what it says, which also reads it out
  useEffect(() => heading.current?.focus(), [stage]);
  return (
    <div className="space-y-4">
      <div className={cn("flex items-start gap-2 text-section font-semibold", finished ? "text-ok" : "text-signal")}>
        <CheckGlyph check={finished ? "ok" : known ? "attention" : "unknown"} className="mt-0.5" />
        <p ref={heading} tabIndex={-1} className="rounded-[4px]">
          {l ? sentence(l) : "Buddy's answer didn't arrive."}
        </p>
      </div>
      {stage === "reading" ? (
        <>
          <p className="text-ui text-muted">It may have made some of the changes. Nothing more can be changed for {agent.name} until Buddy has read each check again.</p>
          <p role="status" className="flex items-center gap-2 text-ui text-muted">
            <Loader2 aria-hidden className="size-4 animate-spin" /> Reading each check, once any change still running has finished…
          </p>
        </>
      ) : stage === "silent" ? (
        <p className="text-ui text-muted">Buddy still isn't answering, so what the change did isn't known. Nothing more can be changed for {agent.name} until it is.</p>
      ) : (
        <>
          <p className="text-ui text-muted">
            This is what Buddy found afterwards; the answer that would have listed each step was lost. Buddy copies a file to its backup folder before it changes it.
          </p>
          <LeftToDo items={left} />
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <DialogClose asChild>
          <Button variant={finished ? "primary" : "ghost"}>{finished ? "Done" : "Close"}</Button>
        </DialogClose>
        {stage === "silent" ? (
          <Button variant="primary" onClick={() => reconcile.mutate()}>
            Read the checks again
          </Button>
        ) : stage === "known" && !finished ? (
          <Button variant="primary" onClick={onAgain}>
            Try again
          </Button>
        ) : null}
      </div>
    </div>
  );
}
