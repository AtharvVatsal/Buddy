import { Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { DATA_CATEGORIES, type DataCategory, type DataControls, type ModelCheck, type ModelSettings } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { looksRemote, reasoningStatus } from "@/features/settings/aiStatus";
import { SaveError, Section, SettingRow, shownText, SwitchRow } from "@/features/settings/parts";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { saveErrorText } from "@/lib/outcome";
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

/** The model AI reasoning uses: app-wide, off until switched on. */
export function AiReasoningSettings() {
  const settings = useModelSettings();
  const s = settings.data;
  return (
    <Section
      id="ai-heading"
      title="AI reasoning"
      project={null}
      intro="Lets a model you choose explain a project from what Buddy collected: explanations and questions on the History page, and the architecture views on Codebase. Nothing is sent until you switch it on and ask, and only what each project allows."
    >
      {settings.isError && !s ? (
        <SaveError className="text-ui">Couldn't load the model settings.</SaveError>
      ) : !s ? (
        <div className="space-y-2">
          <LoadingNote>Loading model settings…</LoadingNote>
          <Skeleton aria-label="Loading model settings" className="h-40 w-full" />
        </div>
      ) : (
        <ModelForm key={`${s.endpoint}|${s.model}|${s.timeoutSeconds}|${s.contextTokens}`} s={s} />
      )}
    </Section>
  );
}

function ModelForm({ s }: { s: ModelSettings }) {
  const update = useUpdateModelSettings();
  const enable = useUpdateModelSettings();
  const check = useCheckModel();
  const [endpoint, setEndpoint] = useState(s.endpoint ?? "");
  const [model, setModel] = useState(s.model ?? "");
  const [apiKey, setApiKey] = useState("");
  const [timeout, setTimeout] = useState(String(s.timeoutSeconds));
  const [context, setContext] = useState(String(s.contextTokens));
  const ready = !!s.endpoint && !!s.model;
  const status = reasoningStatus(s, check.data ?? null);
  const edited = endpoint.trim() !== (s.endpoint ?? "") || model.trim() !== (s.model ?? "") || timeout !== String(s.timeoutSeconds) || context !== String(s.contextTokens) || apiKey !== "";
  const discard = () => {
    setEndpoint(s.endpoint ?? "");
    setModel(s.model ?? "");
    setTimeout(String(s.timeoutSeconds));
    setContext(String(s.contextTokens));
    setApiKey("");
    update.reset();
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(
      { endpoint: endpoint.trim() || null, model: model.trim() || null, timeoutSeconds: Number(timeout), contextTokens: Number(context), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) },
      { onSuccess: () => setApiKey("") },
    );
  };

  return (
    <div className="space-y-6">
      <div className={cn("rounded-panel bg-panel px-4 py-4 shadow-panel sm:px-5", s.enabled && "border-l-2 border-interp")}>
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className={cn("text-section font-bold", s.enabled ? "text-interp" : "text-muted")}>{status.state}</span>
          <span className="min-w-0 flex-1 basis-60 text-ui leading-relaxed">{status.text}</span>
        </p>
        {s.model && looksRemote(s.model) ? (
          <p role="note" className="mt-2 text-meta leading-relaxed text-signal">
            {`${s.model} looks like a model that runs on Ollama's servers, even when the endpoint is on this computer: what is sent would leave it.`}
          </p>
        ) : null}
        {s.endpoint ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button size="sm" onClick={() => check.mutate()} disabled={check.isPending}>
              {check.isPending ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <ShieldCheck aria-hidden className="size-3.5" />}
              Check the endpoint
            </Button>
            <span className="text-meta text-muted">Finds out where it is and sends it a tiny test request, with nothing about your projects.</span>
          </div>
        ) : null}
        {check.isError ? <SaveError className="mt-2">{errorText(check.error, "The check couldn't run.")}</SaveError> : null}
        {check.data ? <CheckResult c={check.data} model={s.model} /> : null}
      </div>

      <SwitchRow
        id="ai"
        title="Use AI reasoning"
        help={
          s.enabled
            ? "What you ask for on History and Codebase goes to the saved model below."
            : ready
              ? "While it is off, nothing about your projects goes to any model. Earlier answers stay readable."
              : "Save an endpoint and a model first."
        }
        on={s.enabled}
        disabled={enable.isPending || (!ready && !s.enabled)}
        onChange={(on) => enable.mutate({ enabled: on })}
        error={enable.error}
      />

      <form onSubmit={save} aria-label="The model to use" className="max-w-[40rem] space-y-3 border-t border-line pt-5">
        <label className="block text-meta font-medium">
          Endpoint
          <input className={cn(input, "mt-1 font-mono text-meta")} value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="http://127.0.0.1:11434/v1" spellCheck={false} />
        </label>
        <p className="text-meta leading-relaxed text-muted">An address that speaks the OpenAI-compatible chat API: a local server such as Ollama or LM Studio, or a cloud service.</p>
        <label className="block text-meta font-medium">
          Model
          <input className={cn(input, "mt-1 font-mono text-meta")} list="model-choices" value={model} onChange={(e) => setModel(e.target.value)} placeholder="mistral:latest" spellCheck={false} />
          <datalist id="model-choices">{check.data?.models?.map((m) => <option key={m} value={m} />)}</datalist>
        </label>
        <p className="text-meta leading-relaxed text-muted">Use a model of about 7B parameters or more. On a computer without a graphics card, each answer then takes a minute or two.</p>
        <SmallModelNote model={model.trim()} />
        <div>
          <label className="block text-meta font-medium" htmlFor="api-key">
            API key
          </label>
          <input id="api-key" type="password" autoComplete="off" className={cn(input, "mt-1")} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={s.keySet ? "A key is set; type a new one to replace it" : "Only if the endpoint needs one"} />
          <p className="mt-1.5 text-meta leading-relaxed text-muted">Kept in a file in Buddy's data folder, sent only to the endpoint, and never shown again.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-meta font-medium">
            Timeout (seconds)
            <input type="number" min={5} max={600} className={cn(input, "mt-1")} value={timeout} onChange={(e) => setTimeout(e.target.value)} />
          </label>
          <label className="block text-meta font-medium">
            Context window (tokens)
            <input type="number" min={2048} className={cn(input, "mt-1")} value={context} onChange={(e) => setContext(e.target.value)} />
          </label>
        </div>
        <p className="text-meta leading-relaxed text-muted">The context window is how much the model reads at once, as the endpoint runs it. Buddy can't detect it; a larger one fits more evidence.</p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" variant="primary" size="sm" disabled={update.isPending}>
            {update.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Save
          </Button>
          {edited ? (
            <>
              <span className="text-meta text-signal">Not saved yet.</span>
              <Button size="sm" variant="ghost" onClick={discard}>
                Discard
              </Button>
            </>
          ) : null}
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
            {saveErrorText(update.error)}
          </p>
        ) : null}
      </form>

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
    <p role="note" className="text-meta leading-relaxed text-signal">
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
export function ProjectHistorySettings({ projectId, projectName }: { projectId: string; projectName: string }) {
  return (
    <Section
      id="project-history-heading"
      title="Project history"
      project={projectName}
      intro={`What Buddy collects from ${projectName}'s Git history, and what of the project may be sent for AI reasoning. Collecting reads Git without changing anything, and stays on this computer.`}
    >
      <div className="space-y-6">
        <Collection projectId={projectId} />
        <DataControlsForm projectId={projectId} />
        <DeleteConversations projectId={projectId} projectName={projectName} />
      </div>
    </Section>
  );
}

function Collection({ projectId }: { projectId: string }) {
  const state = useHistoryState(projectId);
  const collect = useUpdateHistory(projectId);
  const pause = useUpdateHistory(projectId);
  const s = state.data;
  if (state.isError && !s) return <SaveError className="text-ui">Couldn't load this project's history settings.</SaveError>;
  if (!s)
    return (
      <div className="space-y-2">
        <LoadingNote>Loading history settings…</LoadingNote>
        <Skeleton aria-label="Loading history settings" className="h-16 w-full" />
      </div>
    );
  return (
    <div>
      <SwitchRow
        id="collect"
        title="Collect this project's history"
        help={s.enabled ? "Buddy reads new commits whenever a branch moves." : "Off: nothing is collected. What was collected before is kept."}
        on={s.enabled}
        disabled={collect.isPending}
        onChange={(on) => collect.mutate({ enabled: on })}
        error={collect.error}
      />
      {s.enabled ? (
        <SwitchRow
          id="pause"
          title="Pause collection"
          help={s.collectionPaused ? "Paused: new commits aren't read until you resume." : "Keeps what was collected and stops reading new commits for now."}
          on={s.collectionPaused}
          disabled={pause.isPending}
          onChange={(on) => pause.mutate({ collectionPaused: on })}
          error={pause.error}
        />
      ) : null}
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

const CATEGORY_NOTES: Partial<Record<DataCategory, string>> = {
  commitMessages: "With their authors' names",
  codeExcerpts: "For now, names of definitions and packages, not the code",
};

function DataControlsFields({ projectId, c }: { projectId: string; c: DataControls }) {
  const cloud = useUpdateDataControls(projectId);
  const switches = useUpdateDataControls(projectId);
  const exclusions = useUpdateDataControls(projectId);
  const saved = c.excludedPaths.join("\n");
  const [paths, setPaths] = useState(saved);
  const box = (cat: DataCategory, where: "local" | "cloud") => (
    <input
      type="checkbox"
      className="size-[18px] accent-[var(--color-accent)] disabled:opacity-50"
      aria-label={`${CATEGORY_LABELS[cat]}, to an endpoint on ${where === "local" ? "this computer" : "another machine"}`}
      checked={c[where][cat]}
      disabled={switches.isPending || (where === "cloud" && !c.cloudAllowed)}
      onChange={(e) => switches.mutate({ [where]: { [cat]: e.target.checked } })}
    />
  );
  return (
    <div className="border-t border-line pt-6">
      <h3 className="text-section font-semibold">What may be sent for AI reasoning</h3>
      <p className="mb-5 mt-1 max-w-[72ch] text-meta leading-relaxed text-muted">
        Secret-looking files such as .env are never sent. In everything else, keys and passwords that match known patterns are replaced before sending. That is a safety net, not a guarantee: a secret in a form Buddy doesn't know would go through.
      </p>
      <SwitchRow
        id="cloud"
        title="Allow sending to another machine"
        help={c.cloudAllowed ? "An endpoint that isn't on this computer, such as a cloud service, may receive the kinds ticked for it below." : "Off: nothing from this project goes to an endpoint on another machine, such as a cloud service."}
        on={c.cloudAllowed}
        disabled={cloud.isPending}
        onChange={(on) => cloud.mutate({ cloudAllowed: on })}
        error={cloud.error}
      />
      <table aria-label="Kinds of text that may be sent" className="mt-4 w-full border-t border-line text-ui">
        <thead>
          <tr className="text-left text-meta text-muted">
            <th scope="col" className="py-2 font-medium">
              Kind of text
            </th>
            <th scope="col" className="w-24 px-1 py-2 text-center font-medium sm:w-36">
              To this computer
            </th>
            <th scope="col" className="w-24 px-1 py-2 text-center font-medium sm:w-36">
              To another machine
            </th>
          </tr>
        </thead>
        <tbody>
          {DATA_CATEGORIES.map((cat) => (
            <tr key={cat} className="border-t border-line">
              <th scope="row" className="py-2.5 pr-3 text-left font-normal">
                {CATEGORY_LABELS[cat]}
                {CATEGORY_NOTES[cat] ? <span className="block text-meta text-muted">{CATEGORY_NOTES[cat]}</span> : null}
              </th>
              <td className="text-center">{box(cat, "local")}</td>
              <td className="text-center">{box(cat, "cloud")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {c.cloudAllowed ? null : <p className="border-t border-line pt-2 text-meta text-muted">The last column has no effect until sending to another machine is allowed.</p>}
      {switches.isError ? <SaveError className="mt-2">{shownText(switches.error)}</SaveError> : null}
      <label className="mt-6 block max-w-[40rem] text-ui font-semibold">
        Never send these paths
        <textarea className={cn(input, "mt-1.5 h-24 py-2 font-mono text-meta font-normal")} value={paths} onChange={(e) => setPaths(e.target.value)} placeholder={"secrets/\n*.pem"} spellCheck={false} />
      </label>
      <p className="mt-1 text-meta text-muted">One per line. A folder ends in /; names and globs (*, **) match anywhere.</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={exclusions.isPending} onClick={() => exclusions.mutate({ excludedPaths: paths.split("\n").map((p) => p.trim()).filter(Boolean) })}>
          Save paths
        </Button>
        {paths !== saved ? <span className="text-meta text-signal">Not saved yet.</span> : null}
        {exclusions.isError ? <SaveError>{saveErrorText(exclusions.error)}</SaveError> : null}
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
    <div className="border-t border-line pt-6">
      <SettingRow
        title="Delete conversations"
        help={conversations.isError ? "Couldn't read this project's conversations." : count === 0 ? "There are no conversations." : `Removes ${count === 1 ? "the conversation" : `all ${count} conversations`} about ${projectName}, with their answers. This can't be undone.`}
        control={
          <Button size="sm" className="shrink-0 text-danger hover:text-danger" disabled={count === 0} onClick={() => setOpen(true)}>
            <Trash2 aria-hidden className="size-3.5" /> Delete conversations…
          </Button>
        }
      />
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
