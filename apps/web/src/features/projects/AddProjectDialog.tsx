import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { ApiClientError } from "@/lib/api";
import { useUi } from "@/store/ui";
import { useCreateProject } from "./queries";

const FIELD =
  "h-9 w-full rounded-control border border-line-strong bg-canvas px-3 text-sm text-fg placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

const IS_WINDOWS = navigator.userAgent.includes("Windows");
const EXAMPLE_PATH = IS_WINDOWS ? "D:\\Projects\\my-application" : "/home/you/projects/my-application";

export function AddProjectDialog() {
  const open = useUi((s) => s.addProjectOpen);
  const setOpen = useUi((s) => s.setAddProjectOpen);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        title="Add a project"
        description="Paste the full path of a local repository. Buddy only reads it; nothing is written inside your project."
      >
        {/* Re-mounted per open so the form and any error start fresh. */}
        {open ? <AddProjectForm onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AddProjectForm({ onDone }: { onDone: () => void }) {
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const create = useCreateProject();

  const error = create.error
    ? create.error instanceof ApiClientError
      ? create.error.message
      : "Couldn't add the project."
    : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!path.trim() || create.isPending) return;
    create.mutate({ path, ...(name.trim() ? { name } : {}) }, { onSuccess: onDone });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="project-path" className="text-[13px] font-medium">
          Project folder
        </label>
        <input
          id="project-path"
          autoFocus
          spellCheck={false}
          autoComplete="off"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder={EXAMPLE_PATH}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "project-error" : undefined}
          className={`${FIELD} font-mono text-[13px]`}
        />
        {IS_WINDOWS ? (
          <p className="text-xs text-faint">Tip: in File Explorer, hold Shift, right-click the folder and choose “Copy as path”.</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="project-name" className="text-[13px] font-medium">
          Display name <span className="font-normal text-faint">(optional)</span>
        </label>
        <input
          id="project-name"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          placeholder="Defaults to the folder name"
          className={FIELD}
        />
      </div>

      {error ? (
        <p id="project-error" role="alert" className="rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2 pt-1">
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={!path.trim() || create.isPending}>
          {create.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
          {create.isPending ? "Adding…" : "Add project"}
        </Button>
      </div>
    </form>
  );
}
