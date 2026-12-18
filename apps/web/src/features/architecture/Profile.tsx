import { Link } from "react-router-dom";
import type { ComponentProfile } from "@buddy/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { CategoryBadge } from "@/features/memory/CategoryBadge";
import { ApiClientError } from "@/lib/api";
import { formatNumber, plural, timeAgo } from "@/lib/format";
import { useComponentProfile } from "./queries";

interface Props {
  projectId: string;
  /** The component's path in the project: a file or a folder. */
  path: string;
  label: string;
  /** The component's one-line description, and whether the model wrote it (or Buddy, from the code). */
  description: string | null;
  byModel: boolean;
  onOpenFile: (path: string) => void;
}

const errorText = (err: unknown) => (err instanceof ApiClientError && err.code !== "network" && err.code !== "bad_response" ? err.message : "The Buddy service didn't answer. Try again.");
const more = (n: number) => (n > 0 ? <li className="text-faint">and {n} more</li> : null);

function Section({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="font-semibold text-fg">{title}</h4>
      <div className="mt-1">{children}</div>
    </section>
  );
}

/**
 * What Buddy knows about one component, beside the diagram: the description labelled with who wrote it, then facts
 * computed from the index, History and the developer's notes. Inferred facts say so.
 */
export function Profile({ projectId, path, label, description, byModel, onOpenFile }: Props) {
  const q = useComponentProfile(projectId, path);
  const file = (p: string) => (
    <button type="button" onClick={() => onOpenFile(p)} className="text-left font-mono text-[12px] text-fg underline decoration-faint hover:decoration-fg underline-offset-2 [overflow-wrap:anywhere]">
      {p}
    </button>
  );

  return (
    <section aria-label={`About ${label}`} className="space-y-4">
      {description ? (
        <Section title={byModel ? "In the model's words" : "From the code"}>
          <p className="text-fg/90">{description}</p>
        </Section>
      ) : null}
      {q.isPending ? (
        <div aria-busy="true" aria-label={`Loading what Buddy knows about ${label}`} className="space-y-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-4 w-48" />
        </div>
      ) : q.isError ? (
        <p role="alert" className="text-danger">
          {errorText(q.error)}
        </p>
      ) : (
        <Facts p={q.data} file={file} />
      )}
    </section>
  );
}

function Facts({ p, file }: { p: ComponentProfile; file: (path: string) => React.ReactNode }) {
  const size = [plural(p.codeFiles, "code file"), `${formatNumber(p.lines)} ${p.lines === 1 ? "line" : "lines"}`, ...(p.languages.length > 0 ? [p.languages.join(", ")] : [])].join(", ");
  const exportsText =
    p.more.exports > 0
      ? `${p.exports.join(", ")} and ${p.more.exports} more`
      : p.exports.length <= 1
        ? (p.exports[0] ?? "")
        : `${p.exports.slice(0, -1).join(", ")} and ${p.exports.at(-1)}`;
  const testsText =
    p.tests.inside === 0 && p.tests.linked === 0
      ? "No test files inside it or named after its files."
      : `${plural(p.tests.inside, "test file")} inside it${p.tests.linked > 0 ? `; ${p.tests.linked} elsewhere named after its files (inferred)` : ""}`;

  return (
    <>
      <Section title="Size">
        <p className="text-muted">{size}</p>
      </Section>

      {p.keyFiles.length > 0 ? (
        <Section title="Key files">
          <ul aria-label="Key files" className="space-y-1.5">
            {p.keyFiles.map((k) => (
              <li key={k.path}>
                {file(k.path)}
                <p className="text-[12px] text-faint">{k.importedBy === 0 ? "not imported from outside it" : `imported by ${plural(k.importedBy, "file")} outside it`}</p>
              </li>
            ))}
            {more(p.more.keyFiles)}
          </ul>
        </Section>
      ) : null}

      {p.entryPoints.length > 0 ? (
        <Section
          title={
            <>
              Likely entry points <span className="text-[12px] font-normal text-faint">inferred from imports</span>
            </>
          }
        >
          <ul aria-label="Likely entry points" className="space-y-1.5">
            {p.entryPoints.map((e) => (
              <li key={e.path}>
                {file(e.path)}
                <p className="text-[12px] text-faint">{e.reason}</p>
              </li>
            ))}
            {more(p.more.entryPoints)}
          </ul>
        </Section>
      ) : null}

      {p.exports.length > 0 ? (
        <Section title="Exports">
          <p className="font-mono text-[12px] text-muted">{exportsText}</p>
        </Section>
      ) : null}

      {p.packages.length > 0 ? (
        <Section title="Packages">
          <ul aria-label="Packages" className="space-y-0.5">
            {p.packages.map((x) => (
              <li key={x.name} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-[12px] text-fg">{x.name}</span>
                <span className="text-[12px] text-faint">{plural(x.files, "file")}</span>
              </li>
            ))}
            {more(p.more.packages)}
          </ul>
        </Section>
      ) : null}

      <Section title="Tests">
        <p className="text-muted">{testsText}</p>
        {p.tests.paths.length > 0 ? (
          <ul aria-label="Test files" className="mt-1.5 space-y-1">
            {p.tests.paths.map((t) => (
              <li key={t}>{file(t)}</li>
            ))}
            {more(p.more.tests)}
          </ul>
        ) : null}
      </Section>

      <Section title="Recent changes">
        {!p.recent.collected ? (
          <p className="text-muted">
            History hasn't been collected for this project.{" "}
            <Link to="/history" className="text-fg underline decoration-faint hover:decoration-fg underline-offset-2">
              Open History
            </Link>
          </p>
        ) : p.recent.lastAt === null ? (
          <p className="text-muted">No commits touch it yet.</p>
        ) : (
          <p className="text-muted">
            {plural(p.recent.commits30d, "commit")} in the last 30 days; the last {timeAgo(p.recent.lastAt)}
          </p>
        )}
      </Section>

      <Section title="Notes and decisions">
        {p.notes.length === 0 ? (
          <p className="text-faint">No notes or decisions mention its files.</p>
        ) : (
          <ul aria-label="Notes and decisions" className="space-y-2">
            {p.notes.map((n) => (
              <li key={n.id}>
                <p className="text-fg">{n.title}</p>
                <p className="flex flex-wrap items-center gap-x-2.5 text-[12px] text-faint">
                  <CategoryBadge category={n.category} />
                  {n.status === "outdated" ? <span className="text-signal">Marked out of date</span> : null}
                  <span>{n.reviewed ? "Reviewed" : "Not reviewed yet"}</span>
                </p>
              </li>
            ))}
            {more(p.more.notes)}
          </ul>
        )}
      </Section>
    </>
  );
}
