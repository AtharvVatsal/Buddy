import { History, Loader2, MessageSquarePlus, ServerCrash, Sparkles, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { IntelligenceState, MilestoneCandidate } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { State } from "@/components/ui/state";
import { InsightView } from "@/features/history/InsightView";
import {
  useAsk,
  useCollectHistory,
  useConversation,
  useConversations,
  useDeleteConversation,
  useExplainProject,
  useHistoryState,
  useMilestones,
  useModelSettings,
  useProjectSummary,
  useUpdateHistory,
} from "@/features/history/queries";
import { useCurrentProject, useProjectGit } from "@/features/projects/queries";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatNumber, plural, timeAgo } from "@/lib/format";
import { PageHeader } from "@/layout/PageHeader";

const errorText = (err: unknown, fallback: string) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : fallback);
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function HistoryPage() {
  const { project } = useCurrentProject();
  if (!project) return null;
  return <Content key={project.id} projectId={project.id} />;
}

function Content({ projectId }: { projectId: string }) {
  const state = useHistoryState(projectId);
  const s = state.data;
  return (
    <>
      <PageHeader title="History" description="How this project came to be, from its Git history, and what a model you choose can explain from it." />
      <div className="max-w-5xl px-6 py-8 lg:px-10">
        {state.isError ? (
          <State
            tone="danger"
            icon={ServerCrash}
            title="Couldn't load the project's history"
            action={
              <Button size="sm" onClick={() => void state.refetch()}>
                Try again
              </Button>
            }
          >
            The Buddy service didn't answer.
          </State>
        ) : !s ? (
          <div aria-busy="true" aria-label="Loading the history" className="space-y-4">
            <Skeleton className="h-5 w-96" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : !s.enabled ? (
          <NotCollected projectId={projectId} />
        ) : !s.collection.coverage ? (
          <Collecting projectId={projectId} s={s} />
        ) : (
          <Collected projectId={projectId} s={s} />
        )}
      </div>
    </>
  );
}

function NotCollected({ projectId }: { projectId: string }) {
  const update = useUpdateHistory(projectId);
  return (
    <State
      icon={History}
      title="Buddy hasn't read this project's history yet"
      action={
        <div className="space-y-2">
          <Button variant="primary" size="sm" disabled={update.isPending} onClick={() => update.mutate({ enabled: true })}>
            {update.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Collect the history
          </Button>
          {update.isError ? (
            <p role="alert" className="text-[13px] text-danger">
              {errorText(update.error, "That didn't start. Try again.")}
            </p>
          ) : null}
        </div>
      }
    >
      Buddy reads the commits, branches, tags and docs from Git without changing anything, and keeps what it learns on this computer. New commits are read as branches move. Nothing is sent to any model unless you switch AI reasoning on.
    </State>
  );
}

function Collecting({ projectId, s }: { projectId: string; s: IntelligenceState }) {
  const collect = useCollectHistory(projectId);
  const run = s.collection.lastRun;
  if (s.collectionPaused)
    return (
      <State icon={History} title="Collection is paused">
        Resume it in Settings, under Project history.
      </State>
    );
  if (run?.status === "failed" || run?.status === "interrupted")
    return (
      <State
        tone="danger"
        icon={ServerCrash}
        title="Reading the history didn't finish"
        action={
          <Button size="sm" disabled={collect.isPending} onClick={() => collect.mutate()}>
            Try again
          </Button>
        }
      >
        {run.error ?? "It was interrupted before it finished."}
      </State>
    );
  return (
    <State icon={History} title="Reading the Git history…">
      {run ? `${formatNumber(run.commitsAdded)} commits so far. ` : ""}This runs in the background; the rest of Buddy works as usual.
    </State>
  );
}

function Collected({ projectId, s }: { projectId: string; s: IntelligenceState }) {
  const c = s.collection.coverage!;
  const milestones = useMilestones(projectId, c.asOf);
  const list = milestones.data ?? [];
  return (
    <div className="space-y-12">
      <div>
        <p className="text-sm">
          {`${plural(c.commits, "commit")} · ${plural(c.branches + c.remoteBranches, "branch", "branches")} · ${plural(c.people, "contributor")} · ${plural(c.milestones, "milestone candidate")}`}
          <span className="text-faint">{` · collected ${timeAgo(c.asOf)}`}</span>
          {s.collection.lastRun?.status === "running" ? <span className="ml-2 text-[13px] text-muted">reading new commits…</span> : null}
        </p>
        {c.shallow ? <p className="mt-1.5 text-[13px] text-warn">This is a shallow clone: older history isn't on this computer, so the story starts where the clone does.</p> : null}
        {s.collection.limits.length > 0 ? (
          <details className="mt-1.5 text-[13px] text-muted">
            <summary className="cursor-pointer hover:text-fg">{`What this history can't show (${s.collection.limits.length})`}</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {s.collection.limits.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      <Explanation projectId={projectId} milestones={list} />
      <Developed milestones={milestones} />
      <Now projectId={projectId} />
      <Questions projectId={projectId} milestones={list} />
    </div>
  );
}

function Explanation({ projectId, milestones }: { projectId: string; milestones: MilestoneCandidate[] }) {
  const model = useModelSettings();
  const summary = useProjectSummary(projectId);
  const explain = useExplainProject(projectId);
  const on = model.data?.enabled ?? false;
  const current = summary.data?.summary ?? null;
  return (
    <section aria-labelledby="explanation-heading">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="explanation-heading" className="text-[15px] font-semibold tracking-tight">
          What this project is
        </h2>
        {current && on ? (
          <Button size="sm" disabled={explain.isPending} onClick={() => explain.mutate()}>
            {explain.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            Explain again
          </Button>
        ) : null}
      </div>
      <div className="mt-3 space-y-3">
        {!on && !current ? (
          <p className="text-sm text-muted">
            A model can explain the project from the evidence on this page.{" "}
            <Link to="/settings" className="text-accent-strong underline underline-offset-2">
              Switch on AI reasoning in Settings
            </Link>
          </p>
        ) : null}
        {summary.isError ? (
          <p role="alert" className="text-sm text-danger">
            Couldn't load the explanation.
          </p>
        ) : null}
        {on && !current && !explain.isPending && summary.data ? (
          <Button variant="primary" size="sm" onClick={() => explain.mutate()}>
            <Sparkles className="size-3.5" /> Explain this project
          </Button>
        ) : null}
        {explain.isPending ? (
          <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
            <Loader2 className="size-3.5 animate-spin" /> The model is reading the evidence. On a local model this can take a minute or two.
          </p>
        ) : null}
        {explain.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-[13px] text-danger">
            <span>{errorText(explain.error, "The explanation couldn't be made.")}</span>
            <Button size="sm" onClick={() => explain.mutate()}>
              Try again
            </Button>
          </div>
        ) : null}
        {current ? <InsightView projectId={projectId} insight={current} milestones={milestones} /> : null}
      </div>
    </section>
  );
}

function Developed({ milestones }: { milestones: ReturnType<typeof useMilestones> }) {
  const list = milestones.data;
  return (
    <section aria-labelledby="developed-heading">
      <h2 id="developed-heading" className="text-[15px] font-semibold tracking-tight">
        How it developed
      </h2>
      <p className="mt-1 text-[13px] text-muted">Stretches of the main branch, cut by rules at tags, version changes and long pauses. Candidates, not confirmed milestones.</p>
      {milestones.isError ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          Couldn't load the milestones.
        </p>
      ) : !list ? (
        <Skeleton aria-label="Loading milestones" className="mt-3 h-24 w-full" />
      ) : list.length === 0 ? (
        <p className="mt-3 text-sm text-muted">No milestone candidates: there is no main branch with history to cut.</p>
      ) : (
        <ol className="mt-3 divide-y divide-line/60">
          {list.map((m) => (
            <li key={m.id} className="py-3">
              <p className="text-sm">
                <span className="font-medium">{`#${m.index}`}</span>
                <span className="text-muted">{` · ${day(m.startedAt)} – ${m.ongoing ? "now" : day(m.endedAt)} · ${plural(m.commits, "commit")}`}</span>
                {m.ongoing ? <span className="ml-2 text-[12px] text-teal">ongoing</span> : null}
              </p>
              {m.ends.length > 0 ? <p className="mt-0.5 text-[12px] text-faint">{`Ends at: ${m.ends.map(endText).join(", ")}`}</p> : null}
              <p className="mt-1 text-[13px] text-muted">
                <span>{m.from.subject}</span>
                {m.to.sha !== m.from.sha ? (
                  <>
                    <span className="text-faint"> … </span>
                    <span>{m.to.subject}</span>
                  </>
                ) : null}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function endText(e: MilestoneCandidate["ends"][number]): string {
  switch (e.kind) {
    case "tag":
      return `tag ${e.name}`;
    case "version":
    case "changelog":
      return `version ${e.version} in ${e.path}`;
    case "pause":
      return `a pause of ${e.days} days`;
  }
}

function Now({ projectId }: { projectId: string }) {
  const git = useProjectGit(projectId);
  const g = git.data;
  const changes = g?.state === "ok" ? g.changes.staged + g.changes.unstaged + g.changes.untracked + g.changes.conflicted : 0;
  return (
    <section aria-labelledby="now-heading">
      <h2 id="now-heading" className="text-[15px] font-semibold tracking-tight">
        Where it stands
      </h2>
      {git.isError ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          Couldn't read the working tree.
        </p>
      ) : !g ? (
        <Skeleton aria-label="Loading where it stands" className="mt-3 h-10 w-full" />
      ) : g.state !== "ok" ? (
        <p className="mt-3 text-sm text-muted">Git can't describe the working tree right now.</p>
      ) : (
        <div className="mt-3 text-sm">
          <p>
            {`${g.detached ? "Detached" : `On ${g.branch}`} · ${changes === 0 ? "no uncommitted changes" : plural(changes, "uncommitted change")}`}
            {changes > 0 ? (
              <>
                {" · "}
                <Link to="/changes" className="text-accent-strong underline underline-offset-2">
                  what they could affect
                </Link>
              </>
            ) : null}
          </p>
          {g.recentCommits[0] ? <p className="mt-1 text-[13px] text-muted">{`Latest commit: ${g.recentCommits[0].subject} (${timeAgo(g.recentCommits[0].date)})`}</p> : null}
        </div>
      )}
    </section>
  );
}

function Questions({ projectId, milestones }: { projectId: string; milestones: MilestoneCandidate[] }) {
  const model = useModelSettings();
  const conversations = useConversations(projectId);
  const [selected, setSelected] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const ask = useAsk(projectId);
  const on = model.data?.enabled ?? false;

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
    <section aria-labelledby="questions-heading">
      <h2 id="questions-heading" className="text-[15px] font-semibold tracking-tight">
        Questions
      </h2>
      <div className="mt-3 grid gap-6 md:grid-cols-[14rem_1fr]">
        <div className="space-y-1">
          <Button
            size="sm"
            variant="ghost"
            className="w-full justify-start"
            onClick={() => {
              setSelected(null);
              ask.reset();
            }}
          >
            <MessageSquarePlus className="size-3.5" /> New conversation
          </Button>
          {conversations.isError ? (
            <p role="alert" className="px-3 text-[13px] text-danger">
              Couldn't load the conversations.
            </p>
          ) : (
            (conversations.data ?? []).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setSelected(c.id);
                  ask.reset();
                }}
                className={cn("block w-full rounded-control px-3 py-1.5 text-left text-[13px] transition-colors hover:bg-raised", selected === c.id ? "bg-raised text-fg" : "text-muted")}
              >
                <span className="block truncate">{c.title}</span>
                <span className="block text-[11px] text-faint">{`${plural(c.turns, "question")} · ${timeAgo(c.updatedAt)}`}</span>
              </button>
            ))
          )}
        </div>

        <div className="min-w-0 space-y-6">
          {selected ? <Thread projectId={projectId} conversationId={selected} milestones={milestones} onDeleted={() => setSelected(null)} /> : <p className="text-sm text-muted">Ask what the history can tell: why something was built the way it was, when it changed, who worked on it.</p>}
          {ask.isPending ? (
            <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
              <Loader2 className="size-3.5 animate-spin" /> The model is reading the evidence. On a local model this can take a minute or two.
            </p>
          ) : null}
          {ask.isError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-[13px] text-danger">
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
              disabled={!on}
              maxLength={2000}
              placeholder={selected ? "Ask a follow-up…" : "Why did we choose…?"}
              className="h-20 w-full rounded-control border border-line-strong bg-raised px-3 py-2 text-sm placeholder:text-faint focus:border-accent focus:outline-none disabled:opacity-60"
            />
            <div className="flex items-center gap-3">
              <Button type="submit" variant="primary" size="sm" disabled={!on || ask.isPending || question.trim() === ""}>
                Ask
              </Button>
              {!on ? (
                <span className="text-[13px] text-muted">
                  <Link to="/settings" className="text-accent-strong underline underline-offset-2">
                    Switch on AI reasoning
                  </Link>{" "}
                  to ask.
                </span>
              ) : null}
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}

function Thread({ projectId, conversationId, milestones, onDeleted }: { projectId: string; conversationId: string; milestones: MilestoneCandidate[]; onDeleted: () => void }) {
  const q = useConversation(projectId, conversationId);
  const remove = useDeleteConversation(projectId);
  const [confirm, setConfirm] = useState(false);
  const c = q.data;
  if (q.isError)
    return (
      <p role="alert" className="text-sm text-danger">
        Couldn't load this conversation.
      </p>
    );
  if (!c) return <Skeleton aria-label="Loading the conversation" className="h-32 w-full" />;
  return (
    <div className="space-y-6">
      {c.turns.map((t) => (
        <div key={t.id} className="space-y-3">
          <p className="rounded-panel bg-raised px-4 py-2.5 text-sm">{t.question}</p>
          {t.answer ? <InsightView projectId={projectId} insight={t.answer} milestones={milestones} /> : <p className="text-[13px] text-muted">This answer was removed.</p>}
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
              <p role="alert" className="text-[13px] text-danger">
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
