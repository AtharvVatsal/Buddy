import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { useUi } from "@/store/ui";
import { AddProjectForm, ADDING_ONLY_READS } from "./AddProjectForm";

export function AddProjectDialog() {
  const open = useUi((s) => s.addProjectOpen);
  const setOpen = useUi((s) => s.setAddProjectOpen);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent title="Add a project" description={`Paste the full path of a local repository. ${ADDING_ONLY_READS}`}>
        {/* Re-mounted per open so the form and any error start fresh. */}
        {open ? (
          <AddProjectForm autoFocus onDone={() => setOpen(false)}>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
          </AddProjectForm>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
