import { FileCode2, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { CONTEXT_TASK_MAX, type ContextPack } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { ApiClientError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatNumber, plural } from "@/lib/format";
import { CategoryBadge } from "./CategoryBadge";
import { parseRelatedFiles } from "./meta";
import { usePreviewContext } from "./queries";

const FIELD =
  "w-full rounded-control border border-line-strong bg-canvas px-3 text-sm text-fg placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

interface Props {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Shows what Buddy would hand a coding agent for a task, with the reason each note was chosen. */
export function ContextPreviewDialog({ projectId, open, onOpenChange }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        wide
        title="Preview context"
        description="This is what an agent such as Claude Code receives from Buddy for a task. Only reviewed notes are used, and archived ones never are."
      >
        {open ? <Preview projectId={projectId} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Preview({ projectId }: { projectId: string }) {
  const [task, setTask] = useState("");
  const [files, setFiles] = useState("");
  const preview = usePreviewContext(projectId);

  const fileList = parseRelatedFiles(files);
  const canRun = (task.trim() !== "" || fileList.length > 0) && !preview.isPending;
  const error = preview.error ? (preview.error instanceof ApiClientError ? preview.error.message : "Couldn't build the preview.") : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (canRun) preview.mutate({ task, ...(fileList.length ? { files: fileList } : {}) });
  }

  return (
    <div className="space-y-5">
      <form onSubmit={submit} className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="ctx-task" className="text-[13px] font-medium">
            Task
          </label>
          <textarea
            id="ctx-task"
            autoFocus
            rows={2}
            value={task}
            maxLength={CONTEXT_TASK_MAX}
            onChange={(e) => setTask(e.target.value)}
            placeholder="Refactor the user authentication system"
            className={cn(FIELD, "resize-y py-2 leading-relaxed")}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="ctx-files" className="text-[13px] font-medium">
            Files being edited <span className="font-normal text-faint">(optional)</span>
          </label>
          <textarea
            id="ctx-files"
            rows={2}
            spellCheck={false}
            value={files}
            onChange={(e) => setFiles(e.target.value)}
            placeholder={"src/auth/jwt.ts"}
            className={cn(FIELD, "resize-y py-2 font-mono text-[13px] leading-relaxed")}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-faint">Nothing is recorded when you preview.</p>
          <div className="flex gap-2">
            <DialogClose asChild>
              <Button variant="ghost">Close</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={!canRun}>
              {preview.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
              Show context
            </Button>
          </div>
        </div>
      </form>

      {error ? (
        <p role="alert" className="rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {error}
        </p>
      ) : null}

      {preview.data ? <PackView pack={preview.data} /> : null}
    </div>
  );
}

function PackView({ pack }: { pack: ContextPack }) {
  return (
    <section aria-label="Context an agent would receive" className="space-y-4 border-t border-line pt-4">
      <p className="text-[13px] text-muted">
        {pack.items.length === 0 ? (
          "No notes are relevant to this task."
        ) : (
          <>
            <span className="font-medium text-fg">{plural(pack.items.length, "note")}</span> selected, about {formatNumber(pack.approxChars)} characters.
          </>
        )}
      </p>

      {pack.items.length > 0 ? (
        <ol aria-label="Selected notes" className="divide-y divide-line/70 border-y border-line/70">
          {pack.items.map((item) => (
            <li key={item.memoryId} className="space-y-1.5 py-3">
              <div className="flex flex-wrap items-center gap-x-3">
                <CategoryBadge category={item.category} />
                {item.status === "outdated" ? <span className="text-[12px] font-medium text-warn">Outdated</span> : null}
                {item.recordedBy ? <span className="text-[12px] text-faint">recorded by {item.recordedBy}</span> : null}
              </div>
              <p className="break-words text-sm font-medium">{item.title}</p>
              <p className="line-clamp-3 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-muted">{item.content}</p>
              <ul aria-label={`Why “${item.title}” was selected`} className="flex flex-wrap gap-x-4 gap-y-0.5 text-[12px] text-accent-strong">
                {item.why.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      ) : null}

      {pack.relatedFiles.length > 0 ? (
        <div>
          <h3 className="text-[13px] font-medium text-muted">Files that look related</h3>
          <ul className="mt-1.5 space-y-1">
            {pack.relatedFiles.map((f) => (
              <li key={f.path} className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                <FileCode2 aria-hidden className="size-3.5 translate-y-0.5 text-faint" />
                <span className="font-mono">{f.path}</span>
                <span className="text-xs text-faint">{f.why}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <ul className="space-y-1 text-[13px] text-muted">
        {pack.otherRestrictions > 0 ? <li>{plural(pack.otherRestrictions, "other restriction")} exist{pack.otherRestrictions === 1 ? "s" : ""} but didn't look relevant to this task.</li> : null}
        {pack.omitted > 0 ? <li>{plural(pack.omitted, "more relevant note")} left out to keep the context short.</li> : null}
        {pack.unreviewedHidden > 0 ? (
          <li className="text-warn">
            {plural(pack.unreviewedHidden, "agent suggestion")} {pack.unreviewedHidden === 1 ? "is" : "are"} waiting for your review and {pack.unreviewedHidden === 1 ? "is" : "are"} not included.
          </li>
        ) : null}
        {!pack.indexed ? <li>This project hasn't been indexed, so related files and stale-note checks are unavailable.</li> : null}
      </ul>
    </section>
  );
}
