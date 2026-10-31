import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { Project } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { useDeleteProject } from "./queries";

export function RemoveProjectButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteProject();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" />
        Remove
      </Button>
      <DialogContent
        title={`Remove ${project.name}?`}
        description="Buddy will forget this project. Your files and Git history are not touched."
      >
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Keep project</Button>
          </DialogClose>
          <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(project.id, { onSuccess: () => setOpen(false) })}>
            {remove.isPending ? "Removing…" : "Remove project"}
          </Button>
        </div>
        {remove.isError ? (
          <p role="alert" className="mt-3 text-[13px] text-danger">
            Couldn't remove the project. Try again.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
