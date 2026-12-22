import { Loader2, Sparkles, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { MilestoneCandidate } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { InsightView } from "./InsightView";
import { useAsk, useConversation, useConversations, useDeleteConversation, useExplainProject, useModelSettings, useProjectSummary } from "./queries";

export type ModelTab = "explanation" | "questions";

const errorText = (err: unknown, fallback: string) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : fallback);
const WORKING = "The model is reading the evidence. On a local model this can take a minute or two.";

interface Shared {
  projectId: string;
  /** Commits in the collected history. */
  commits: number;
  milestones: MilestoneCandidate[];
  selectedMilestone: string | null;
  onMilestone: (id: string) => void;
}

/**
 * What a model says about the history: set apart from the record, because it is a model's reading of it. Both tabs
 * stay mounted so a question being typed or asked survives a look at the explanation.
 */
export function ModelPanel({ tab, onTab, ...shared }: Shared & { tab: ModelTab; onTab: (t: ModelTab) => void }) {
  const conversations = useConversations(shared.projectId);
  const count = conversations.data?.length ?? 0;
  const tabs: { id: ModelTab; label: string }[] = [
    { id: "explanation", label: "Explanation" },
    { id: "questions", label: count > 0 ? `Questions (${count})` : "Questions" },
  ];
  return (
    <section aria-labelledby="model-heading" className="overflow-hidden rounded-r-panel border-l-2 border-interp bg-surface">
      <header className="border-b border-interp/20 bg-interp-soft px-5 pb-0 pt-4">
        <h2 id="model-heading" className="flex items-center gap-2 text-section font-semibold">
          <Sparkles aria-hidden className="size-4 text-interp" />
          What a model says
        </h2>
        <p className="mt-1 text-micro leading-relaxed text-muted">
          A model's reading of the evidence Buddy sent it. Buddy checks each claim against what it cites; a citation shows where to look, it doesn't prove the claim.
        </p>
        <div role="tablist" aria-label="What a model says" className="mt-3 flex gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`model-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`model-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => onTab(t.id)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                const next = tab === "explanation" ? "questions" : "explanation";
                onTab(next);
                document.getElementById(`model-tab-${next}`)?.focus();
              }}
              className={cn("-mb-px border-b-2 px-3 py-2 text-meta transition-colors duration-[120ms]", tab === t.id ? "border-interp font-semibold text-fg" : "border-transparent text-muted hover:text-fg")}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>
      <div id="model-panel-explanation" role="tabpanel" aria-labelledby="model-tab-explanation" hidden={tab !== "explanation"} className="p-5">
        <Explanation {...shared} />
      </div>
      <div id="model-panel-questions" role="tabpanel" aria-labelledby="model-tab-questions" hidden={tab !== "questions"} className="p-5">
        <Questions {...shared} />
      </div>
    </section>
  );
}

function Explanation(shared: Shared) {
  const { projectId, commits } = shared;
  const model = useModelSettings();
  const summary = useProjectSummary(projectId);
  const explain = useExplainProject(projectId);
  const on = model.data?.enabled ?? false;
  const current = summary.data?.summary ?? null;
  return (
    <div className="space-y-4">
      {current && on ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-micro text-faint">What this project is, from its history.</p>
          <Button size="sm" disabled={explain.isPending} onClick={() => explain.mutate()}>
            {explain.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            Explain again
          </Button>
        </div>
      ) : null}
      {!on && !current ? (
        <p className="text-ui text-muted">
          A model can explain what this project is and how it got here, from the evidence on this page. Nothing is sent to any model until you switch it on.{" "}
          <Link to="/settings#ai-heading" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg underline-offset-2">
            Switch on AI reasoning in Settings
          </Link>
        </p>
      ) : null}
      {summary.isError ? (
        <p role="alert" className="text-ui text-danger">
          Couldn't load the explanation.
        </p>
      ) : null}
      {on && !current && commits === 0 ? <p className="text-ui text-muted">There's no history to explain yet: the repository has no commits.</p> : null}
      {on && !current && commits > 0 && !explain.isPending && summary.data ? (
        <div className="space-y-3">
          <p className="text-ui text-muted">Have the model explain what this project is, citing the commits, docs and milestone candidates it draws on.</p>
          <div className="space-y-0.5 text-micro text-muted">
            {model.data ? <p className="[overflow-wrap:anywhere]">{`Made by ${model.data.model} at ${model.data.endpoint}.`}</p> : null}
            <p>{`The history has ${plural(commits, "commit")}. The model reads what Buddy picks from it, as the project's data controls allow, and its explanation can't go further than that.`}</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => explain.mutate()}>
            <Sparkles className="size-3.5" /> Explain this project
          </Button>
        </div>
      ) : null}
      {explain.isPending ? (
        <p role="status" className="flex items-center gap-2 text-meta text-muted">
          <Loader2 className="size-3.5 animate-spin" /> {WORKING}
        </p>
      ) : null}
      {explain.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-meta text-danger">
          <span>{errorText(explain.error, "The explanation couldn't be made.")}</span>
          <Button size="sm" onClick={() => explain.mutate()}>
            Try again
          </Button>
        </div>
      ) : null}
      {current ? <InsightView projectId={projectId} insight={current} milestones={shared.milestones} selectedMilestone={shared.selectedMilestone} onMilestone={shared.onMilestone} /> : null}
    </div>
  );
}

function Questions(shared: Shared) {
  const { projectId } = shared;
  const model = useModelSettings();
  const conversations = useConversations(projectId);
  const [selected, setSelected] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const ask = useAsk(projectId);
  const on = model.data?.enabled ?? false;
  const list = conversations.data ?? [];
  const current = list.find((c) => c.id === selected);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const q = question.trim();
    if (!q) return;
    ask.mutate(
      { question: q, conversationId: selected },
      {
        onSuccess: (r) => {
          setSelected(r.conversationId);
          setQuestion("");
        },
      },
    );
  };

  return (
    <div className="space-y-5">
      {conversations.isError ? (
        <p role="alert" className="text-meta text-danger">
          Couldn't load the conversations.
        </p>
      ) : list.length > 0 || selected ? (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="conversation-pick" className="text-micro text-muted">
            Conversation
          </label>
          <select
            id="conversation-pick"
            value={selected ?? ""}
            onChange={(e) => {
              setSelected(e.target.value || null);
              ask.reset();
            }}
            className="min-w-0 flex-1 truncate rounded-control border border-edge bg-canvas px-2 py-1 text-meta focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
          >
            <option value="">New conversation</option>
            {list.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          {current ? <span className="text-micro text-faint">{`${plural(current.turns, "question")}, ${timeAgo(current.updatedAt)}`}</span> : null}
        </div>
      ) : null}

      {selected ? (
        <Thread {...shared} conversationId={selected} onDeleted={() => setSelected(null)} />
      ) : (
        <p className="text-ui text-muted">Ask what the history can tell: why something was built the way it was, when it changed, who worked on it.</p>
      )}
      {ask.isPending ? (
        <p role="status" className="flex items-center gap-2 text-meta text-muted">
          <Loader2 className="size-3.5 animate-spin" /> {WORKING}
        </p>
      ) : null}
      {ask.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-meta text-danger">
          <span>{errorText(ask.error, "The question couldn't be answered.")}</span>
          <Button size="sm" onClick={() => submit()}>
            Try again
          </Button>
        </div>
      ) : null}
      <form onSubmit={submit} className="space-y-2">
        <label htmlFor="ask-box" className="sr-only">
          Ask about this project
        </label>
        <textarea
          id="ask-box"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
          }}
          disabled={!on}
          maxLength={2000}
          placeholder={selected ? "Ask a follow-up…" : "Why did we choose…?"}
          className="h-20 w-full rounded-control border border-edge bg-canvas px-3 py-2 text-ui placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 disabled:opacity-60"
        />
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" size="sm" disabled={!on || ask.isPending || question.trim() === ""}>
            Ask
          </Button>
          {!on ? (
            <span className="text-meta text-muted">
              <Link to="/settings#ai-heading" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg underline-offset-2">
                Switch on AI reasoning
              </Link>{" "}
              to ask.
            </span>
          ) : (
            <span className="text-micro text-faint">Ctrl+Enter to ask</span>
          )}
        </div>
      </form>
    </div>
  );
}

function Thread({ conversationId, onDeleted, ...shared }: Shared & { conversationId: string; onDeleted: () => void }) {
  const { projectId } = shared;
  const q = useConversation(projectId, conversationId);
  const remove = useDeleteConversation(projectId);
  const [confirm, setConfirm] = useState(false);
  const c = q.data;
  if (q.isError)
    return (
      <p role="alert" className="text-ui text-danger">
        Couldn't load this conversation.
      </p>
    );
  if (!c)
    return (
      <div className="space-y-2">
        <LoadingNote>Loading the conversation…</LoadingNote>
        <Skeleton aria-label="Loading the conversation" className="h-32 w-full" />
      </div>
    );
  return (
    <div className="space-y-6">
      {c.turns.map((t) => (
        <div key={t.id} className="space-y-3">
          <p className="rounded-panel bg-raised px-3 py-2 text-ui">{t.question}</p>
          {t.answer ? (
            <InsightView projectId={projectId} insight={t.answer} milestones={shared.milestones} selectedMilestone={shared.selectedMilestone} onMilestone={shared.onMilestone} />
          ) : (
            <p className="text-meta text-muted">This answer was removed.</p>
          )}
        </div>
      ))}
      <div className="flex justify-end">
        <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={() => setConfirm(true)}>
          <Trash2 className="size-3.5" /> Delete this conversation…
        </Button>
      </div>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title="Delete this conversation?" description="Its questions and answers are removed. The project's history and its explanation are not affected.">
          <div className="space-y-4">
            {remove.isError ? (
              <p role="alert" className="text-meta text-danger">
                Couldn't delete it. Try again.
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost">Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(conversationId, {
                    onSuccess: () => {
                      setConfirm(false);
                      onDeleted();
                    },
                  })
                }
              >
                Delete conversation
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
