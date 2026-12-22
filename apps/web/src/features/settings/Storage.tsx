import { DatabaseBackup, Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import type { StorageSummary } from "@buddy/shared";
import { Button } from "@/components/ui/button";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { useHealth } from "@/features/projects/queries";
import { formatBytes, formatNumber, plural, timeAgo } from "@/lib/format";
import { SaveError, Section, SettingRow } from "./parts";
import { useCreateBackup, useStorage } from "./queries";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-0.5 border-t border-line py-3 text-ui first:border-t-0 first:pt-0 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function holds({ counts: c }: StorageSummary): string {
  return `${plural(c.projects, "project")}, ${plural(c.memories, "note")}, ${plural(c.sessions, "session")} (${formatNumber(c.sessionEvents)} events), ${formatNumber(c.indexedFiles)} indexed files, ${formatNumber(c.symbols)} definitions`;
}

/** The database, what it holds, and copies of it. */
export function Storage() {
  const storage = useStorage();
  const backup = useCreateBackup();
  const s = storage.data;
  return (
    <Section id="storage-heading" title="Storage and backups" project={null} intro="Everything Buddy knows lives in one database file on this computer. A backup is a complete, checked copy of it.">
      {storage.isError && !s ? (
        <SaveError className="mb-4 text-ui">Couldn't read the storage details.</SaveError>
      ) : !s ? (
        <div className="mb-5 space-y-2">
          <LoadingNote>Loading storage…</LoadingNote>
          <Skeleton aria-label="Loading storage" className="h-40 w-full" />
        </div>
      ) : (
        <dl>
          <Fact label="Data folder">
            <span className="font-mono text-meta">{s.dataDir}</span>
          </Fact>
          <Fact label="Database size">{formatBytes(s.databaseBytes)}</Fact>
          <Fact label="Holds">{holds(s)}</Fact>
        </dl>
      )}
      <div className="border-t border-line pt-4">
        <SettingRow
          title="Back up"
          help={
            <>
              To restore one, quit Buddy and run <code className="font-mono text-micro text-fg">buddy restore &lt;file&gt;</code> from a terminal. Buddy keeps the database it replaces, so a restore can be undone. The newest ten backups are kept.
            </>
          }
          control={
            <Button className="shrink-0" onClick={() => backup.mutate()} disabled={backup.isPending}>
              {backup.isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <DatabaseBackup aria-hidden className="size-4" />}
              Back up now
            </Button>
          }
        >
          {backup.isError ? (
            <SaveError className="mt-2">The backup failed. Check that the disk has space.</SaveError>
          ) : backup.data ? (
            <p role="status" className="mt-2 text-meta text-ok">
              {`Saved ${backup.data.name} (${formatBytes(backup.data.sizeBytes)}).`}
            </p>
          ) : null}
        </SettingRow>
        {s ? (
          <>
            <h3 className="mt-5 text-ui font-semibold">Backups ({s.backups.length})</h3>
            {s.backups.length === 0 ? (
              <p className="mt-1 text-meta text-muted">No backups yet. The newest ten are kept in {s.backupsDir}.</p>
            ) : (
              <ul className="mt-1.5 divide-y divide-line">
                {s.backups.map((b) => (
                  <li key={b.name} title={b.path} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-meta">
                    <span className="min-w-0 font-mono">{b.name}</span>
                    <span className="text-muted">{`${formatBytes(b.sizeBytes)}, ${timeAgo(b.createdAt)}`}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}
      </div>
    </Section>
  );
}

function uptime(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const m = Math.floor(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Buddy's own process. */
export function Service() {
  const { data, isPending, isError } = useHealth();
  return (
    <Section id="service-heading" title="Local service" project={null} intro="Buddy runs only on this computer and answers only to apps running here.">
      {isPending ? (
        <Skeleton aria-label="Loading the service's state" className="h-28 w-full" />
      ) : isError ? (
        <SaveError className="text-ui">
          The service isn't answering. Start it with <code className="font-mono">buddy start</code>.
        </SaveError>
      ) : (
        <dl>
          <Fact label="Status">
            <span className="font-medium text-ok">Running</span>
          </Fact>
          <Fact label="Version">
            <span className="font-mono text-meta">{data.version}</span>
          </Fact>
          <Fact label="Database">{data.database === "ok" ? <span className="text-ok">Working</span> : <span className="text-danger">Not responding</span>}</Fact>
          <Fact label="Running for">{uptime(data.uptimeSeconds)}</Fact>
        </dl>
      )}
    </Section>
  );
}
