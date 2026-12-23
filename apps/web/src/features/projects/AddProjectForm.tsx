import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCreateProject } from "./queries";

const FIELD =
  "h-9 w-full rounded-control border border-edge bg-canvas px-3 text-ui text-fg placeholder:text-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";

const IS_WINDOWS = navigator.userAgent.includes("Windows");
const EXAMPLE_PATH = IS_WINDOWS ? "D:\\Projects\\my-application" : "/home/you/projects/my-application";

/** True of adding, and only of adding: connecting an agent is a separate step that can write a file there. */
export const ADDING_ONLY_READS = "Adding a project only reads it: nothing is written inside its repository.";

interface Props {
  onDone?: () => void;
  /** Focus the folder field at once: right in a dialog, not on a page that starts with something to read. */
  autoFocus?: boolean;
  /** Beside the submit button, e.g. Cancel. */
  children?: ReactNode;
}

export function AddProjectForm({ onDone, autoFocus = false, children }: Props) {
  const id = useId();
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const create = useCreateProject();
  const error = create.error?.message ?? null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!path.trim() || create.isPending) return;
    create.mutate({ path, ...(name.trim() ? { name } : {}) }, { onSuccess: () => onDone?.() });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor={`${id}-path`} className="text-meta font-medium">
          Project folder
        </label>
        <input
          id={`${id}-path`}
          autoFocus={autoFocus}
          spellCheck={false}
          autoComplete="off"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder={EXAMPLE_PATH}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          className={`${FIELD} font-mono text-meta`}
        />
        {IS_WINDOWS ? <p className="text-micro text-faint">Tip: in File Explorer, hold Shift, right-click the folder and choose “Copy as path”.</p> : null}
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`${id}-name`} className="text-meta font-medium">
          Display name <span className="font-normal text-faint">(optional)</span>
        </label>
        <input id={`${id}-name`} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Defaults to the folder name" className={FIELD} />
      </div>

      {error ? (
        <p id={`${id}-error`} role="alert" className="rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-meta text-danger [overflow-wrap:anywhere]">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2 pt-1">
        {children}
        <Button type="submit" variant="primary" disabled={!path.trim() || create.isPending}>
          {create.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
          {create.isPending ? "Adding…" : "Add project"}
        </Button>
      </div>
    </form>
  );
}
