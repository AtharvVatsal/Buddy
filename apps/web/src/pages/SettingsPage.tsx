import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useHealth } from "@/features/projects/queries";
import { PageHeader } from "@/layout/PageHeader";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-b border-line py-3 text-sm last:border-b-0">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right">{children}</dd>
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
  const { data, isPending, isError } = useHealth();

  return (
    <>
      <PageHeader title="Settings" description="Preferences and diagnostics for this computer." />
      <div className="max-w-xl px-6 py-8 lg:px-10">
        <h2 className="text-[15px] font-semibold tracking-tight">Local service</h2>
        <p className="mt-1 text-sm text-muted">Buddy runs only on this computer and answers only to apps running here.</p>
        <dl className="mt-4">
          {isPending ? (
            <Skeleton className="h-28 w-full" />
          ) : isError ? (
            <p role="alert" className="text-sm text-danger">
              The service isn't answering. Start it with <code className="font-mono">pnpm dev</code>.
            </p>
          ) : (
            <>
              <Row label="Status">
                <span className="text-teal">Running</span>
              </Row>
              <Row label="Version">
                <span className="font-mono text-[13px]">{data.version}</span>
              </Row>
              <Row label="Database">{data.database === "ok" ? <span className="text-teal">Working</span> : <span className="text-danger">Not responding</span>}</Row>
              <Row label="Running for">{formatUptime(data.uptimeSeconds)}</Row>
            </>
          )}
        </dl>
        <p className="mt-8 text-sm text-faint">Theme, privacy, storage and backup settings will appear here as those features arrive.</p>
      </div>
    </>
  );
}
