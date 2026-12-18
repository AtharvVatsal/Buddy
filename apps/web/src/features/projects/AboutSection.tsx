import { Eye, FileText, Loader2, Pencil } from "lucide-react";
import { useState } from "react";
import { PROJECT_DESCRIPTION_MAX, type Project } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { useBriefingPreview, useReadmeDraft, useUpdateProject } from "./queries";

const FIELD =
  "w-full rounded-control border border-edge bg-canvas px-3 text-ui text-fg placeholder:text-faint transition-colors hover:border-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35";

/**
 * What the project is, in the developer's words. It opens the briefing Buddy hands an agent when a session starts,
 * so the agent doesn't begin every session knowing nothing.
 */
export function AboutSection({ project }: { project: Project }) {
  const [editing, setEditing] = useState(false);

  return (
    <section aria-labelledby="about-heading" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="about-heading" className="whitespace-nowrap text-meta font-semibold text-muted">
          About this project
        </h2>
        <BriefingPreviewButton projectId={project.id} />
      </div>

      <div className="mt-2">
        {editing ? (
          <DescriptionEditor project={project} onDone={() => setEditing(false)} />
        ) : project.description ? (
          <div className="max-w-[75ch]">
            <p className="whitespace-pre-line text-body leading-relaxed text-fg/90">{project.description}</p>
            <Button size="sm" variant="ghost" className="-ml-3 mt-1.5" onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" /> Edit description
            </Button>
          </div>
        ) : (
          <div className="max-w-[64ch]">
            <p className="text-ui leading-relaxed text-muted">
              Agents start each session knowing nothing about this project. Describe what it is and who it's for in a few sentences, and Buddy will tell Claude Code and Codex when a session starts.
            </p>
            <Button size="sm" className="mt-3" onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" /> Write a description
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function DescriptionEditor({ project, onDone }: { project: Project; onDone: () => void }) {
  const [text, setText] = useState(project.description ?? "");
  const [filledFrom, setFilledFrom] = useState<string | null>(null);
  const save = useUpdateProject(project.id);
  const draft = useReadmeDraft(project.id);
  const noDraft = draft.isSuccess && draft.data.text === null;

  const fillFromReadme = () =>
    draft.mutate(undefined, {
      onSuccess: (d) => {
        if (d.text === null) return;
        setText(d.text.slice(0, PROJECT_DESCRIPTION_MAX));
        setFilledFrom(d.source);
      },
    });

  return (
    <form
      className="max-w-2xl space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ description: text }, { onSuccess: onDone });
      }}
    >
      <label htmlFor="project-description" className="sr-only">
        Project description
      </label>
      <textarea
        id="project-description"
        autoFocus
        rows={4}
        value={text}
        maxLength={PROJECT_DESCRIPTION_MAX}
        onChange={(e) => setText(e.target.value)}
        placeholder="An online shop for handmade furniture. Customers browse, order and pay; staff manage stock and shipping."
        className={cn(FIELD, "resize-y py-2 leading-relaxed")}
      />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-meta text-faint" aria-live="polite">
          {filledFrom ? `Filled in from ${filledFrom}. Edit it before saving. ` : noDraft ? "No README with an introduction was found. " : ""}
          {formatNumber(text.length)} / {formatNumber(PROJECT_DESCRIPTION_MAX)}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={fillFromReadme} disabled={draft.isPending}>
            {draft.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <FileText className="size-3.5" />}
            Start from README
          </Button>
          <Button size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" type="submit" disabled={save.isPending}>
            {save.isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Save description
          </Button>
        </div>
      </div>
      {save.isError ? (
        <p role="alert" className="text-meta text-danger">
          {save.error instanceof ApiClientError && save.error.code !== "network" ? save.error.message : "That didn't save. Check that Buddy is running and try again."}
        </p>
      ) : null}
      {draft.isError ? (
        <p role="alert" className="text-meta text-danger">
          Couldn't read the README.
        </p>
      ) : null}
    </form>
  );
}

function BriefingPreviewButton({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Eye className="size-3.5" /> What agents see at start
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent wide title="What agents see when a session starts" description="Buddy's hook hands this to the agent before your first message, and again after the agent compacts its conversation. Only notes you have reviewed are included.">
          {open ? <BriefingPreview projectId={projectId} /> : null}
          <div className="mt-5 flex justify-end">
            <DialogClose asChild>
              <Button variant="primary">Close</Button>
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function BriefingPreview({ projectId }: { projectId: string }) {
  const { data, isPending, isError } = useBriefingPreview(projectId, true);
  if (isPending)
    return (
      <div className="space-y-2">
        <LoadingNote>Loading the briefing…</LoadingNote>
        <Skeleton aria-label="Loading the briefing" className="h-40 w-full" />
      </div>
    );
  if (isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        Couldn't load the briefing. Check that Buddy is running.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {!data.enabled ? (
        <p role="status" className="rounded-control border border-signal/30 bg-signal-soft px-3 py-2 text-meta text-signal">
          Briefings are switched off in Settings, so agents get nothing at session start. This is what they would get.
        </p>
      ) : null}
      {data.text === null ? (
        <p className="text-sm leading-relaxed text-muted">Nothing to send yet. Write a description, or add restrictions or pinned notes on the Memory page.</p>
      ) : (
        <>
          <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-control border border-line bg-canvas p-3.5 font-mono text-[12.5px] leading-relaxed text-fg">{data.text}</pre>
          <p className="text-meta leading-relaxed text-faint">
            {formatNumber(data.text.length)} characters. Checked with Claude Code; Codex documents the same mechanism but Buddy hasn't yet seen it work there.
          </p>
        </>
      )}
    </div>
  );
}
