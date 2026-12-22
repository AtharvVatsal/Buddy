import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { RETENTION_CHOICES } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { SaveError, Scope, SettingRow } from "./parts";
import { settingsKeys, useUpdateSettings } from "./queries";
import { isShorter, keepText } from "./retention";

/**
 * How long sessions are kept. Saving a period deletes what is older, at once and in every project, so choosing one
 * only marks it: nothing is sent until Save, and a period that keeps less than the saved one asks first.
 */
export function Retention({ saved }: { saved: number | null }) {
  const qc = useQueryClient();
  const update = useUpdateSettings();
  const [draft, setDraft] = useState<number | null>(saved);
  const [asking, setAsking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** A change whose answer never came, while what is saved can't be read either: nothing else may be changed. */
  const [lost, setLost] = useState<{ period: number | null; shorter: boolean } | null>(null);
  const select = useRef<HTMLSelectElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  const changed = draft !== saved;

  // The saved period changed underneath (here or in another window): show that one.
  useEffect(() => setDraft(saved), [saved]);

  // The button that was pressed is disabled while it works, which drops focus: put it on the safe choice.
  useEffect(() => {
    if (!busy && (problem || lost)) safe.current?.focus();
  }, [busy, problem, lost]);

  // Read just before saving: what this page shows may be older than what is saved, and that decides what gets deleted.
  const readSaved = async () => (await qc.fetchQuery({ queryKey: settingsKeys.settings, queryFn: api.settings, staleTime: 0, retry: false })).privacy.sessionRetentionDays;

  const close = () => {
    setAsking(null);
    setProblem(null);
    setDraft(saved);
    // the button that opened the question is gone with the change it was for
    setTimeout(() => select.current?.focus(), 0);
  };

  const finish = (shorter: boolean) => {
    setDone(shorter ? "Saved. Older sessions were deleted." : "Saved.");
    setAsking(null);
    setTimeout(() => select.current?.focus(), 0);
  };

  /** After an answer that never came: what is saved says whether the change was made. */
  const findOut = async (period: number | null, shorter: boolean) => {
    try {
      const now = await readSaved();
      setLost(null);
      if (now === period) return finish(shorter);
      setProblem(`That didn't save. Sessions are still kept ${now === null ? "until you delete them" : `for ${keepText(now)}`}.`);
    } catch {
      setLost({ period, shorter });
    }
  };

  const working = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    await work();
    setBusy(false);
  };

  const apply = async (next: number | null, shorter: boolean) => {
    try {
      await update.mutateAsync({ privacy: { sessionRetentionDays: next } });
    } catch {
      return findOut(next, shorter);
    }
    finish(shorter);
  };

  const readAgain = () => lost && void working(() => findOut(lost.period, lost.shorter));

  const save = () =>
    void working(async () => {
      let now: number | null;
      try {
        now = await readSaved();
      } catch {
        setProblem("Couldn't read the saved period, so nothing was changed.");
        return;
      }
      if (isShorter(draft, now)) setAsking(draft);
      else if (draft !== now) await apply(draft, false);
    });

  const unknown = lost ? `Buddy didn't answer, so it isn't known whether sessions are now kept ${lost.period === null ? "until you delete them" : `for ${keepText(lost.period)}`}${lost.shorter ? ", or whether older ones were deleted" : ""}.` : null;
  const choices = [...new Set([...RETENTION_CHOICES, ...(saved === null ? [] : [saved])])].sort((a, b) => a - b);
  return (
    <SettingRow
      title={<label htmlFor="retention">Keep recorded sessions for</label>}
      scope={<Scope />}
      help="Sessions with no activity for longer are deleted, with the record of what agents were given, when you save a period and every few hours after. Notes and the code index are not affected."
      control={
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <select
            ref={select}
            id="retention"
            value={draft ?? ""}
            disabled={busy || lost !== null}
            onChange={(e) => {
              setDraft(e.target.value === "" ? null : Number(e.target.value));
              setDone(null);
              setProblem(null);
            }}
            className="h-9 rounded-control border border-edge bg-canvas px-2 text-ui disabled:opacity-50 focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
          >
            <option value="">{keepText(null)}</option>
            {choices.map((d) => (
              <option key={d} value={d}>
                {keepText(d)}
              </option>
            ))}
          </select>
          {changed && !lost ? (
            <Button variant="primary" disabled={busy} onClick={save}>
              {busy && asking === null ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
              {isShorter(draft, saved) ? "Save…" : "Save"}
            </Button>
          ) : null}
        </div>
      }
    >
      <div aria-live="polite" className="text-meta">
        {changed && asking === null && !lost ? <p className="mt-2 text-signal">{`Not saved yet: sessions are kept ${saved === null ? "until you delete them" : `for ${keepText(saved)}`}.`}</p> : null}
        {done && !changed ? <p className="mt-2 text-ok">{done}</p> : null}
      </div>
      {problem && asking === null ? <SaveError className="mt-2">{problem}</SaveError> : null}
      {unknown && asking === null ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <SaveError>{unknown}</SaveError>
          <Button ref={safe} size="sm" disabled={busy} onClick={readAgain}>
            {busy ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : null}
            Read the setting again
          </Button>
        </div>
      ) : null}

      <Dialog open={asking !== null} onOpenChange={(o) => !o && !busy && close()}>
        {unknown ? (
          // whether anything was deleted isn't known, so there is no promise to keep and nothing more to delete yet
          <DialogContent busy={busy} title="Buddy didn't answer" description={unknown}>
            <div className="space-y-5">
              <p className="text-ui leading-relaxed text-muted">How long sessions are kept can't be changed again until Buddy has said what is saved.</p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" disabled={busy} onClick={close}>
                  Close
                </Button>
                <Button ref={safe} variant="primary" disabled={busy} onClick={readAgain}>
                  {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
                  Read the setting again
                </Button>
              </div>
            </div>
          </DialogContent>
        ) : (
          <DialogContent
            busy={busy}
            title={asking === null ? "Keep recorded sessions" : `Keep recorded sessions for only ${keepText(asking)}?`}
            description={asking === null ? undefined : `This permanently deletes every session in every project whose last activity is more than ${keepText(asking)} ago, with its timeline and the record of what agents were given. It happens now, and again every few hours. It can't be undone.`}
          >
            <div className="space-y-5">
              <p className="text-ui leading-relaxed text-muted">Buddy can't show how many sessions that is. To keep a copy, cancel and make a backup first, under Storage and backups.</p>
              {problem ? <SaveError>{problem}</SaveError> : null}
              {/* the safe choice comes first, so it is where focus lands */}
              <div className="flex flex-wrap justify-end gap-2">
                <Button ref={safe} disabled={busy} onClick={close}>
                  Keep the current setting
                </Button>
                <Button variant="danger" disabled={busy} onClick={() => asking !== null && void working(() => apply(asking, true))}>
                  {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
                  Delete older sessions
                </Button>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </SettingRow>
  );
}
