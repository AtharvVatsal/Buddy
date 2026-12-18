import { DatabaseBackup, Loader2, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { RETENTION_CHOICES, type StorageSummary } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle } from "@/components/ui/toggle";
import { AiReasoningSettings, ProjectHistorySettings } from "@/features/history/HistorySettings";
import { useCreateBackup, useDeleteAllSessions, useSettings, useStorage, useUpdateSettings } from "@/features/settings/queries";
import { useCurrentProject, useHealth } from "@/features/projects/queries";
import { cn } from "@/lib/cn";
import { formatBytes, formatNumber, plural, timeAgo } from "@/lib/format";
import { PageHeader } from "@/layout/PageHeader";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-b border-line py-3 text-ui last:border-b-0">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right">{children}</dd>
    </div>
  );
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="What Buddy records, what it tells agents, what it keeps, and how to copy it." className="max-w-[1100px]" />
      <div className="grid max-w-[1100px] items-start gap-8 px-4 pb-16 pt-1 sm:px-6 lg:px-10 xl:grid-cols-[11rem_minmax(0,1fr)]">
        <SectionIndex />
        <div className="min-w-0 max-w-3xl space-y-5">
          <Privacy />
          <Agents />
          <AiReasoningSettings />
          <ProjectHistorySettings />
          <Indexing />
          <Storage />
          <Service />
        </div>
      </div>
    </>
  );
}

/** The sections in page order, by their headings' ids. */
const SECTIONS = [
  ["privacy-heading", "Privacy"],
  ["agents-heading", "Agents"],
  ["ai-heading", "AI reasoning"],
  ["project-history-heading", "Project history"],
  ["indexing-heading", "Indexing"],
  ["storage-heading", "Storage and backups"],
  ["service-heading", "Local service"],
] as const;

/** Links to each section, beside them on wide screens. Moves focus with the scroll, so the keyboard lands there too. */
function SectionIndex() {
  return (
    <nav aria-label="Settings sections" className="sticky top-6 hidden xl:block">
      <p className="px-2.5 text-micro font-semibold text-faint">On this page</p>
      <ul className="mt-2 space-y-0.5">
        {SECTIONS.map(([id, label]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              onClick={(ev) => {
                const target = document.getElementById(id);
                if (!target) return;
                ev.preventDefault();
                target.closest("section")?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
                target.setAttribute("tabindex", "-1");
                target.focus({ preventScroll: true });
              }}
              className="block rounded-control px-2.5 py-1.5 text-meta text-muted transition-colors duration-[120ms] hover:bg-raised hover:text-fg"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Privacy() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const { project } = useCurrentProject();
  const s = settings.data;

  return (
    <section aria-labelledby="privacy-heading" className="scroll-mt-6 rounded-panel border border-line bg-surface p-5 shadow-panel [overflow-wrap:anywhere] sm:p-6">
      <h2 id="privacy-heading" className="text-section font-semibold">
        Privacy
      </h2>
      <p className="mt-1 text-ui leading-relaxed text-muted">
        Buddy stores which tools an agent used, the project files it touched and the category of each command — never prompts, command text, output or file contents. These settings control how much of that is kept.
      </p>

      {settings.isError ? (
        <p role="alert" className="mt-4 text-ui text-danger">
          Couldn't load the settings.
        </p>
      ) : !s ? (
        <div className="mt-4 space-y-2">
          <LoadingNote>Loading settings…</LoadingNote>
          <Skeleton aria-label="Loading settings" className="h-24 w-full" />
        </div>
      ) : (
        <div className="mt-4 divide-y divide-line border-y border-line">
          <div className="flex items-start justify-between gap-6 py-4">
            <div>
              <p id="record-label" className="text-ui font-medium">
                Record agent activity
              </p>
              <p id="record-help" className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">
                {s.privacy.recordSessions ? "Sessions from connected agents appear on the Sessions page." : "Paused: activity from agents is ignored and nothing new is stored. What was recorded before stays until you delete it."}
              </p>
            </div>
            <Toggle on={s.privacy.recordSessions} labelledBy="record-label" describedBy="record-help" disabled={update.isPending} onChange={(on) => update.mutate({ privacy: { recordSessions: on } })} />
          </div>

          <div className="flex items-start justify-between gap-6 py-4">
            <div>
              <label htmlFor="retention" className="text-ui font-medium">
                Keep recorded sessions for
              </label>
              <p className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">Older sessions are deleted automatically, now and every few hours. Notes and the code index are not affected.</p>
            </div>
            <select
              id="retention"
              value={s.privacy.sessionRetentionDays ?? ""}
              disabled={update.isPending}
              onChange={(e) => update.mutate({ privacy: { sessionRetentionDays: e.target.value === "" ? null : Number(e.target.value) } })}
              className="h-9 shrink-0 rounded-control border border-edge bg-canvas px-2 text-ui focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"
            >
              <option value="">Until I delete them</option>
              {RETENTION_CHOICES.map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-start justify-between gap-6 py-4">
            <div>
              <p className="text-ui font-medium">Delete recorded sessions</p>
              <p className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">{project ? `Removes every recorded session for ${project.name}. This can't be undone.` : "Add a project first."}</p>
            </div>
            {project ? <DeleteAll projectId={project.id} projectName={project.name} /> : null}
          </div>
        </div>
      )}
      {update.isError ? (
        <p role="alert" className="mt-3 text-meta text-danger">
          That didn't save. Try again.
        </p>
      ) : null}
    </section>
  );
}

function Agents() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const s = settings.data;

  return (
    <section aria-labelledby="agents-heading" className="scroll-mt-6 rounded-panel border border-line bg-surface p-5 shadow-panel [overflow-wrap:anywhere] sm:p-6">
      <h2 id="agents-heading" className="text-section font-semibold">
        Agents
      </h2>
      <p className="mt-1 text-ui leading-relaxed text-muted">What Buddy tells Claude Code and Codex on its own, without the agent having to ask.</p>

      {settings.isError ? (
        <p role="alert" className="mt-4 text-ui text-danger">
          Couldn't load the settings.
        </p>
      ) : !s ? (
        <div className="mt-4 space-y-2">
          <LoadingNote>Loading agent settings…</LoadingNote>
          <Skeleton aria-label="Loading agent settings" className="h-16 w-full" />
        </div>
      ) : (
        <div className="mt-4 border-y border-line">
          <div className="flex items-start justify-between gap-6 py-4">
            <div>
              <p id="briefing-label" className="text-ui font-medium">
                Brief agents when a session starts
              </p>
              <p id="briefing-help" className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">
                {s.agents.sessionBriefing
                  ? "Connected agents get the project's description, how it's built, and your reviewed restrictions and pinned notes before your first message. See it on the Overview page under “What agents see at start”."
                  : "Off: agents start sessions with nothing from Buddy, and get project notes only if they ask for them."}
              </p>
            </div>
            <Toggle on={s.agents.sessionBriefing} labelledBy="briefing-label" describedBy="briefing-help" disabled={update.isPending} onChange={(on) => update.mutate({ agents: { sessionBriefing: on } })} />
          </div>
        </div>
      )}
    </section>
  );
}

function Indexing() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const s = settings.data;

  return (
    <section aria-labelledby="indexing-heading" className="scroll-mt-6 rounded-panel border border-line bg-surface p-5 shadow-panel [overflow-wrap:anywhere] sm:p-6">
      <h2 id="indexing-heading" className="text-section font-semibold">
        Indexing
      </h2>
      <p className="mt-1 text-ui leading-relaxed text-muted">How Buddy keeps its list of files and its reading of the code up to date.</p>

      {settings.isError ? (
        <p role="alert" className="mt-4 text-ui text-danger">
          Couldn't load the settings.
        </p>
      ) : !s ? (
        <div className="mt-4 space-y-2">
          <LoadingNote>Loading indexing settings…</LoadingNote>
          <Skeleton aria-label="Loading indexing settings" className="h-16 w-full" />
        </div>
      ) : (
        <div className="mt-4 border-y border-line">
          <div className="flex items-start justify-between gap-6 py-4">
            <div>
              <p id="reindex-label" className="text-ui font-medium">
                Re-index when files change
              </p>
              <p id="reindex-help" className="mt-0.5 max-w-md text-meta leading-relaxed text-muted">
                {s.indexing.autoReindex
                  ? "Buddy watches each project's folder and, a moment after files stop changing, re-reads the ones that changed, then the code analysis. The Changes page and agents' code tools stay current without pressing Re-index."
                  : "Off: the index changes only when you press Re-index, so the Changes page and agents' code tools can fall behind your edits."}
              </p>
            </div>
            <Toggle on={s.indexing.autoReindex} labelledBy="reindex-label" describedBy="reindex-help" disabled={update.isPending} onChange={(on) => update.mutate({ indexing: { autoReindex: on } })} />
          </div>
        </div>
      )}
    </section>
  );
}

function DeleteAll({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [open, setOpen] = useState(false);
  const purge = useDeleteAllSessions(projectId);
  return (
    <>
      <Button size="sm" className="shrink-0 text-danger hover:text-danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-3.5" /> Delete all…
      </Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) purge.reset(); }}>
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
              {purge.isError ? (
                <p role="alert" className="text-meta text-danger">
                  Couldn't delete them. Try again.
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <DialogClose asChild>
                  <Button variant="ghost">Cancel</Button>
                </DialogClose>
                <Button variant="danger" disabled={purge.isPending} onClick={() => purge.mutate()}>
                  {purge.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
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

function Storage() {
  const storage = useStorage();
  const backup = useCreateBackup();
  const s = storage.data;

  return (
    <section aria-labelledby="storage-heading" className="scroll-mt-6 rounded-panel border border-line bg-surface p-5 shadow-panel [overflow-wrap:anywhere] sm:p-6">
      <h2 id="storage-heading" className="text-section font-semibold">
        Storage and backups
      </h2>
      <p className="mt-1 text-ui leading-relaxed text-muted">Everything Buddy knows lives in one database file on this computer. A backup is a complete, checked copy of it.</p>

      {storage.isError ? (
        <p role="alert" className="mt-4 text-ui text-danger">
          Couldn't read the storage details.
        </p>
      ) : !s ? (
        <div className="mt-4 space-y-2">
          <LoadingNote>Loading storage…</LoadingNote>
          <Skeleton aria-label="Loading storage" className="h-40 w-full" />
        </div>
      ) : (
        <>
          <dl className="mt-4">
            <Row label="Data folder">
              <span className="font-mono text-micro">{s.dataDir}</span>
            </Row>
            <Row label="Database size">{formatBytes(s.databaseBytes)}</Row>
            <Row label="Holds">{summaryText(s)}</Row>
          </dl>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={() => backup.mutate()} disabled={backup.isPending}>
              {backup.isPending ? <Loader2 className="size-4 animate-spin" /> : <DatabaseBackup className="size-4" />}
              Back up now
            </Button>
            {backup.isError ? (
              <span role="alert" className="text-meta text-danger">
                The backup failed. Check that the disk has space.
              </span>
            ) : backup.data ? (
              <span role="status" className="text-meta text-ok">
                Saved {backup.data.name} ({formatBytes(backup.data.sizeBytes)}).
              </span>
            ) : null}
          </div>

          <h3 className="mt-6 text-meta font-medium">Backups ({s.backups.length})</h3>
          {s.backups.length === 0 ? (
            <p className="mt-1.5 text-meta text-muted">No backups yet. The newest ten are kept in {s.backupsDir}.</p>
          ) : (
            <ul className="mt-1.5 divide-y divide-line/60 text-ui">
              {s.backups.map((b) => (
                <li key={b.name} className="flex items-baseline justify-between gap-4 py-2">
                  <span className="min-w-0 truncate font-mono text-micro" title={b.path}>
                    {b.name}
                  </span>
                  <span className="shrink-0 text-micro text-muted">
                    {formatBytes(b.sizeBytes)} · {timeAgo(b.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 max-w-xl text-meta leading-relaxed text-muted">
            To restore one, quit Buddy and run <code className="font-mono text-micro">buddy restore &lt;file&gt;</code> from a terminal. Buddy keeps the database it replaces, so a restore can be undone. The newest ten backups are kept.
          </p>
        </>
      )}
    </section>
  );
}

function summaryText(s: StorageSummary): string {
  const c = s.counts;
  return `${plural(c.projects, "project")}, ${plural(c.memories, "note")}, ${plural(c.sessions, "session")} (${formatNumber(c.sessionEvents)} events), ${formatNumber(c.indexedFiles)} indexed files, ${formatNumber(c.symbols)} definitions`;
}

function Service() {
  const { data, isPending, isError } = useHealth();
  return (
    <section aria-labelledby="service-heading" className="scroll-mt-6 rounded-panel border border-line bg-surface p-5 shadow-panel [overflow-wrap:anywhere] sm:p-6">
      <h2 id="service-heading" className="text-section font-semibold">
        Local service
      </h2>
      <p className="mt-1 text-ui text-muted">Buddy runs only on this computer and answers only to apps running here.</p>
      <dl className="mt-4">
        {isPending ? (
          <Skeleton className="h-28 w-full" />
        ) : isError ? (
          <p role="alert" className="text-ui text-danger">
            The service isn't answering. Start it with <code className="font-mono">buddy start</code>.
          </p>
        ) : (
          <>
            <Row label="Status">
              <span className="text-ok">Running</span>
            </Row>
            <Row label="Version">
              <span className="font-mono text-meta">{data.version}</span>
            </Row>
            <Row label="Database">{data.database === "ok" ? <span className="text-ok">Working</span> : <span className="text-danger">Not responding</span>}</Row>
            <Row label="Running for">{formatUptime(data.uptimeSeconds)}</Row>
          </>
        )}
      </dl>
    </section>
  );
}
