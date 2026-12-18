import { Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { DATA_CATEGORIES, type DataCategory, type DataControls, type ModelCheck, type ModelSettings } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle } from "@/components/ui/toggle";
import { useCurrentProject } from "@/features/projects/queries";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  useCheckModel,
  useConversations,
  useDataControls,
  useDeleteAllConversations,
  useHistoryState,
  useModelSettings,
  useUpdateDataControls,
  useUpdateHistory,
  useUpdateModelSettings,
} from "./queries";

export const CATEGORY_LABELS: Record<DataCategory, string> = {
  commitMessages: "Commit messages",
  filePaths: "File paths",
  docText: "Doc text",
  noteText: "Note text",
  codeExcerpts: "Code excerpts",
};

const errorText = (err: unknown, fallback: string) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : fallback);
const input = "h-9 w-full rounded-control border border-edge bg-canvas px-2.5 text-ui placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35";

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

/** The model AI reasoning uses: app-wide, off until switched on. */
export function AiReasoningSettings() {
  const settings = useModelSettings();
  const s = settings.data;
  return (
    <section aria-labelledby="ai-heading" className="scroll-mt-6 rounded-panel border border-line bg-surface p-5 shadow-panel [overflow-wrap:anywhere] sm:p-6">
      <h2 id="ai-heading" className="text-section font-semibold">
        AI reasoning
      </h2>
      <p className="mt-1 text-ui leading-relaxed text-muted">
        Lets a model you choose explain a project's history from what Buddy collected, on the History page. Nothing is sent until you switch it on and ask, and only what each project allows.
      </p>
      {settings.isError ? (
        <p role="alert" className="mt-4 text-ui text-danger">
          Couldn't load the model settings.
        </p>
      ) : !s ? (
        <div className="mt-4 space-y-2">
          <LoadingNote>Loading model settings…</LoadingNote>
          <Skeleton aria-label="Loading model settings" className="h-40 w-full" />
        </div>
      ) : (
        <ModelForm key={`${s.endpoint}|${s.model}|${s.timeoutSeconds}|${s.contextTokens}`} s={s} />
      )}
    </section>
  );
}

function ModelForm({ s }: { s: ModelSettings }) {
  const update = useUpdateModelSettings();
  const check = useCheckModel();
  const [endpoint, setEndpoint] = useState(s.endpoint ?? "");
  const [model, setModel] = useState(s.model ?? "");
  const [apiKey, setApiKey] = useState("");
  const [timeout, setTimeout] = useState(String(s.timeoutSeconds));
  const [context, setContext] = useState(String(s.contextTokens));
  const ready = !!s.endpoint && !!s.model;

  const save = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(
      { endpoint: endpoint.trim() || null, model: model.trim() || null, timeoutSeconds: Number(timeout), contextTokens: Number(context), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) },
      { onSuccess: () => setApiKey("") },
    );
  };

  return (
    <div className="mt-4 space-y-5">
      <div className="flex items-start justify-between gap-6 border-y border-line py-4">
        <div>
          <p id="ai-label" className="text-ui font-medium">
            Use AI reasoning
          </p>
          <p id="ai-help" className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">
            {s.enabled
              ? "On: explanations and questions on the History page go to the model below."
              : ready
                ? "Off: no request goes to any model. Earlier answers stay readable."
                : "Save an endpoint and a model first."}
          </p>
        </div>
        <Toggle on={s.enabled} labelledBy="ai-label" describedBy="ai-help" disabled={update.isPending || (!ready && !s.enabled)} onChange={(on) => update.mutate({ enabled: on })} />
      </div>

      <form onSubmit={save} className="space-y-3">
        <label className="block text-meta font-medium">
          Endpoint
          <input className={cn(input, "mt-1 font-mono text-meta")} value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="http://127.0.0.1:11434/v1" spellCheck={false} />
        </label>
        <p className="text-micro leading-relaxed text-faint">An address that speaks the OpenAI-compatible chat API: a local server such as Ollama or LM Studio, or a cloud service.</p>
        <label className="block text-meta font-medium">
          Model
          <input className={cn(input, "mt-1 font-mono text-meta")} list="model-choices" value={model} onChange={(e) => setModel(e.target.value)} placeholder="mistral:latest" spellCheck={false} />
          <datalist id="model-choices">{check.data?.models?.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        <p className="text-micro leading-relaxed text-faint">Use a model of about 7B parameters or more. On a computer without a graphics card, each answer then takes a minute or two.</p>
        <SmallModelNote model={model.trim()} />
        <label className="block text-meta font-medium" htmlFor="api-key">
          API key
        </label>
        <input id="api-key" type="password" autoComplete="off" className={input} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={s.keySet ? "A key is set; type a new one to replace it" : "Only if the endpoint needs one"} />
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-meta font-medium">
            Timeout (seconds)
            <input type="number" min={5} max={600} className={cn(input, "mt-1")} value={timeout} onChange={(e) => setTimeout(e.target.value)} />
          </label>
          <label className="block text-meta font-medium">
            Context window (tokens)
            <input type="number" min={2048} className={cn(input, "mt-1")} value={context} onChange={(e) => setContext(e.target.value)} />
          </label>
        </div>
        <p className="text-micro leading-relaxed text-faint">The context window is how much the model reads at once, as the endpoint runs it. Buddy can't detect it; a larger one fits more evidence.</p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" variant="primary" size="sm" disabled={update.isPending}>
            {update.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Save
          </Button>
          {s.keySet ? (
            <>
              <span className="text-meta text-muted">A key is set.</span>
              <Button size="sm" variant="ghost" onClick={() => update.mutate({ apiKey: null })} disabled={update.isPending}>
                Remove the key
              </Button>
            </>
          ) : null}
        </div>
        {update.isError ? (
          <p role="alert" className="text-meta text-danger">
            {errorText(update.error, "That didn't save. Try again.")}
          </p>
        ) : null}
      </form>

      {s.endpoint ? (
        <div className="rounded-panel border border-line bg-surface px-4 py-3">
          <p className="text-meta">
            {`Requests go to ${hostOf(s.endpoint)}${check.data ? (check.data.local ? ", which is on this computer." : ", which is another machine, so each project's cloud rules apply to it.") : ". Check the endpoint to confirm whether that is this computer."}`}
          </p>
          <div className="mt-3 flex items-center gap-3">
            <Button size="sm" onClick={() => check.mutate()} disabled={check.isPending}>
              {check.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <ShieldCheck className="size-3.5" />}
              Check the endpoint
            </Button>
            {check.isError ? (
              <span role="alert" className="text-meta text-danger">
                {errorText(check.error, "The check couldn't run.")}
              </span>
            ) : null}
          </div>
          {check.data ? <CheckResult c={check.data} model={s.model} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** The size a model's name gives, in billions of parameters ("qwen2.5:1.5b" → 1.5), or null when it doesn't say. */
export function modelSize(name: string): number | null {
  const m = /(?:^|[^0-9.])(\d+(?:\.\d+)?)b(?![a-z0-9])/i.exec(name);
  return m ? Number(m[1]) : null;
}

/** The answer-quality evaluation: below about 7B, models invented reasons and labelled guesses as documented. */
function SmallModelNote({ model }: { model: string }) {
  const size = modelSize(model);
  if (size === null || size >= 7) return null;
  return (
    <p role="note" className="text-micro leading-relaxed text-signal">
      {`${model} looks like a ${size}B model. In Buddy's tests, models that small made up reasons and labelled guesses as documented; a 7B model was right far more often.`}
    </p>
  );
}

function CheckResult({ c, model }: { c: ModelCheck; model: string | null }) {
  const lines: string[] = [];
  if (c.reachable) lines.push("The endpoint answered.");
  if (c.modelAvailable === true && model) lines.push(`${model} is available.`);
  if (c.outputMode === "json_schema") lines.push("It answers in strict JSON, which Buddy checks claim by claim.");
  if (c.outputMode === "json_object") lines.push("It answers in JSON mode, which Buddy checks claim by claim.");
  return (
    <ul className="mt-3 space-y-1 text-meta" aria-live="polite">
      {lines.map((l) => (
        <li key={l} className="text-ok">
          {l}
        </li>
      ))}
      {c.problems.map((p) => (
        <li key={p} className="text-signal">
          {p}
        </li>
      ))}
    </ul>
  );
}

/** For the open project: collecting its history, and what may be sent to a model. */
export function ProjectHistorySettings() {
  const { project } = useCurrentProject();
  return (
    <section aria-labelledby="project-history-heading" className="scroll-mt-6 rounded-panel border border-line bg-surface p-5 shadow-panel [overflow-wrap:anywhere] sm:p-6">
      <h2 id="project-history-heading" className="text-section font-semibold">
        Project history
      </h2>
      <p className="mt-1 text-ui leading-relaxed text-muted">
        {project ? `What Buddy collects from ${project.name}'s Git history, and what of it may be sent to a model.` : "Add a project first."} Collecting reads Git without changing anything, and stays on this computer.
      </p>
      {project ? <ProjectHistoryControls key={project.id} projectId={project.id} projectName={project.name} /> : null}
    </section>
  );
}

function ProjectHistoryControls({ projectId, projectName }: { projectId: string; projectName: string }) {
  const state = useHistoryState(projectId);
  const update = useUpdateHistory(projectId);
  const s = state.data;
  return (
    <div className="mt-4 space-y-6">
      {state.isError ? (
        <p role="alert" className="text-ui text-danger">
          Couldn't load this project's history settings.
        </p>
      ) : !s ? (
        <div className="space-y-2">
          <LoadingNote>Loading history settings…</LoadingNote>
          <Skeleton aria-label="Loading history settings" className="h-16 w-full" />
        </div>
      ) : (
        <div className="divide-y divide-line border-y border-line">
          <div className="flex items-start justify-between gap-6 py-4">
            <div>
              <p id="collect-label" className="text-ui font-medium">
                Collect this project's history
              </p>
              <p id="collect-help" className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">
                {s.enabled ? "Buddy reads new commits whenever a branch moves." : "Off: nothing is collected. What was collected before is kept."}
              </p>
            </div>
            <Toggle on={s.enabled} labelledBy="collect-label" describedBy="collect-help" disabled={update.isPending} onChange={(on) => update.mutate({ enabled: on })} />
          </div>
          {s.enabled ? (
            <div className="flex items-start justify-between gap-6 py-4">
              <div>
                <p id="pause-label" className="text-ui font-medium">
                  Pause collection
                </p>
                <p id="pause-help" className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">
                  {s.collectionPaused ? "Paused: new commits aren't read until you resume." : "Keeps what was collected and stops reading new commits for now."}
                </p>
              </div>
              <Toggle on={s.collectionPaused} labelledBy="pause-label" describedBy="pause-help" disabled={update.isPending} onChange={(on) => update.mutate({ collectionPaused: on })} />
            </div>
          ) : null}
        </div>
      )}
      <DataControlsForm projectId={projectId} />
      <DeleteConversations projectId={projectId} projectName={projectName} />
    </div>
  );
}

function DataControlsForm({ projectId }: { projectId: string }) {
  const controls = useDataControls(projectId);
  const c = controls.data;
  if (controls.isError)
    return (
      <p role="alert" className="text-ui text-danger">
        Couldn't load what may be sent.
      </p>
    );
  if (!c)
    return (
      <div className="space-y-2">
        <LoadingNote>Loading what may be sent…</LoadingNote>
        <Skeleton aria-label="Loading what may be sent" className="h-40 w-full" />
      </div>
    );
  return <DataControlsFields key={c.excludedPaths.join("\n")} projectId={projectId} c={c} />;
}

function DataControlsFields({ projectId, c }: { projectId: string; c: DataControls }) {
  const update = useUpdateDataControls(projectId);
  const [paths, setPaths] = useState(c.excludedPaths.join("\n"));
  return (
    <div>
      <h3 className="text-meta font-medium">What may be sent to a model</h3>
      <p className="mt-0.5 text-meta leading-relaxed text-muted">Secret-looking files such as .env are never sent, and keys and passwords found in text are blanked out first.</p>
      <div className="mt-3 flex items-start justify-between gap-6">
        <div>
          <p id="cloud-label" className="text-ui font-medium">
            Allow sending to cloud models
          </p>
          <p id="cloud-help" className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">
            {c.cloudAllowed ? "A model on another machine may receive the kinds switched on below." : "Off: nothing from this project goes to a model on another machine."}
          </p>
        </div>
        <Toggle on={c.cloudAllowed} labelledBy="cloud-label" describedBy="cloud-help" disabled={update.isPending} onChange={(on) => update.mutate({ cloudAllowed: on })} />
      </div>
      <table className="mt-3 w-full text-ui">
        <thead>
          <tr className="text-left text-micro text-muted">
            <th className="py-1.5 font-normal">Kind of text</th>
            <th className="w-36 py-1.5 text-center font-normal">This computer</th>
            <th className="w-36 py-1.5 text-center font-normal">Cloud</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {DATA_CATEGORIES.map((cat) => (
            <tr key={cat}>
              <td className="py-2">{CATEGORY_LABELS[cat]}</td>
              <td className="text-center">
                <input type="checkbox" className="size-4 accent-[var(--color-accent)]" aria-label={`${CATEGORY_LABELS[cat]}, to a model on this computer`} checked={c.local[cat]} disabled={update.isPending} onChange={(e) => update.mutate({ local: { [cat]: e.target.checked } })} />
              </td>
              <td className="text-center">
                <input type="checkbox" className="size-4 accent-[var(--color-accent)]" aria-label={`${CATEGORY_LABELS[cat]}, to a cloud model`} checked={c.cloud[cat]} disabled={update.isPending || !c.cloudAllowed} onChange={(e) => update.mutate({ cloud: { [cat]: e.target.checked } })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="mt-4 block text-meta font-medium">
        Never send these paths
        <textarea className={cn(input, "mt-1 h-24 py-2 font-mono text-micro")} value={paths} onChange={(e) => setPaths(e.target.value)} placeholder={"secrets/\n*.pem"} spellCheck={false} />
      </label>
      <p className="mt-1 text-micro text-faint">One per line. A folder ends in /; names and globs (*, **) match anywhere.</p>
      <div className="mt-2 flex items-center gap-3">
        <Button size="sm" disabled={update.isPending} onClick={() => update.mutate({ excludedPaths: paths.split("\n").map((p) => p.trim()).filter(Boolean) })}>
          Save paths
        </Button>
        {update.isError ? (
          <span role="alert" className="text-meta text-danger">
            {errorText(update.error, "That didn't save. Try again.")}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function DeleteConversations({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [open, setOpen] = useState(false);
  const conversations = useConversations(projectId);
  const purge = useDeleteAllConversations(projectId);
  const count = conversations.data?.length ?? 0;
  return (
    <div className="flex items-start justify-between gap-6 border-t border-line pt-4">
      <div>
        <p className="text-ui font-medium">Delete conversations</p>
        <p className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">{count === 0 ? "There are no conversations." : `Removes ${count === 1 ? "the conversation" : `all ${count} conversations`} about ${projectName}, with their answers.`}</p>
      </div>
      <Button size="sm" className="shrink-0 text-danger hover:text-danger" disabled={count === 0} onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" /> Delete conversations…
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) purge.reset();
        }}
      >
        <DialogContent title="Delete every conversation?" description={`Every question and answer about ${projectName} is removed. The project's history and its explanation are not affected.`}>
          <div className="space-y-4">
            {purge.isError ? (
              <p role="alert" className="text-meta text-danger">
                Couldn't delete them. Try again.
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost">Cancel</Button>
              </DialogClose>
              <Button variant="danger" disabled={purge.isPending} onClick={() => purge.mutate(undefined, { onSuccess: () => setOpen(false) })}>
                {purge.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
                Delete conversations
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
