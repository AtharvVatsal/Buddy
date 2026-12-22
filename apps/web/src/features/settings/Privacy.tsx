import { Loader2, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { useDataControls, useHistoryState, useModelSettings } from "@/features/history/queries";
import { plural } from "@/lib/format";
import { dataRows, type Read } from "./dataFlow";
import { DataTable } from "./DataTable";
import { SaveError, Scope, Section, SettingRow, SwitchRow } from "./parts";
import { useDeleteAllSessions, useSettings, useUpdateSettings } from "./queries";
import { Retention } from "./RetentionSetting";

const read = <T extends object>(q: { data: T | undefined; isError: boolean }): Read<T> => q.data ?? (q.isError ? "error" : "loading");

export function Privacy({ projectId, projectName }: { projectId: string; projectName: string }) {
  const settings = useSettings();
  const recording = useUpdateSettings();
  const history = useHistoryState(projectId);
  const controls = useDataControls(projectId);
  const model = useModelSettings();
  const s = settings.data;

  return (
    <Section id="privacy-heading" title="Privacy" intro="Buddy keeps what it knows in one database on this computer. It stores what agents did, never prompts, command text, output or file contents.">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-section font-semibold">Where your data goes</h3>
        <Scope project={projectName} />
      </div>
      <p className="mb-4 mt-1 max-w-[72ch] text-meta leading-relaxed text-muted">
        With the settings on this page as they are now. Claude Code and Codex send what Buddy gives them to their own services. A request for AI reasoning also carries counts, dates, branch and tag names.
      </p>
      <DataTable rows={dataRows({ settings: read(settings), history: read(history), controls: read(controls), model: read(model) })} />

      <h3 className="mb-4 mt-9 text-section font-semibold">What is recorded about agents</h3>
      {settings.isError && !s ? (
        <SaveError className="mb-4 text-ui">Couldn't load the recording settings.</SaveError>
      ) : !s ? (
        <div className="mb-4 space-y-2">
          <LoadingNote>Loading settings…</LoadingNote>
          <Skeleton aria-label="Loading settings" className="h-24 w-full" />
        </div>
      ) : (
        <>
          <SwitchRow
            id="record"
            title="Record agent activity"
            scope={<Scope />}
            help={s.privacy.recordSessions ? "Sessions from connected agents appear on the Sessions page." : "Paused: activity from agents is ignored and nothing new is stored. What was recorded before stays until you delete it."}
            on={s.privacy.recordSessions}
            disabled={recording.isPending}
            onChange={(on) => recording.mutate({ privacy: { recordSessions: on } })}
            error={recording.error}
          />
          <Retention saved={s.privacy.sessionRetentionDays} />
        </>
      )}
      <SettingRow
        title="Delete recorded sessions"
        scope={<Scope project={projectName} />}
        help={`Removes every recorded session for ${projectName}. This can't be undone.`}
        control={<DeleteAll projectId={projectId} projectName={projectName} />}
      />
    </Section>
  );
}

function DeleteAll({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [open, setOpen] = useState(false);
  const purge = useDeleteAllSessions(projectId);
  return (
    <>
      <Button size="sm" className="shrink-0 text-danger hover:text-danger" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden className="size-3.5" /> Delete all…
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) purge.reset();
        }}
      >
        <DialogContent title="Delete all recorded sessions?" description={`Every session Buddy recorded for ${projectName} will be removed, with its timeline. Notes, the code index and your agent connections are not affected.`}>
          {purge.data ? (
            <div className="space-y-4" aria-live="polite">
              <p className="text-ui text-ok">{purge.data.deletedSessions === 0 ? "There were no sessions to delete." : `Deleted ${plural(purge.data.deletedSessions, "session")}.`}</p>
              <div className="flex justify-end">
                <DialogClose asChild>
                  <Button variant="primary">Done</Button>
                </DialogClose>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {purge.isError ? <SaveError>Couldn't delete them. Try again.</SaveError> : null}
              <div className="flex justify-end gap-2">
                <DialogClose asChild>
                  <Button variant="ghost">Cancel</Button>
                </DialogClose>
                <Button variant="danger" disabled={purge.isPending} onClick={() => purge.mutate()}>
                  {purge.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
                  Delete all sessions
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
