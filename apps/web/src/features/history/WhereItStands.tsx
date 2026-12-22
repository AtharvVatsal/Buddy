import { GitBranch } from "lucide-react";
import { Link } from "react-router-dom";
import type { BranchLine } from "@buddy/shared";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { useProjectGit } from "@/features/projects/queries";
import { plural, timeAgo } from "@/lib/format";

const OPEN_BRANCHES_SHOWN = 5;

/** Where the history has got to: the checkout, its uncommitted changes and the work not merged yet. */
export function WhereItStands({ projectId, branches, mainBranch }: { projectId: string; branches: BranchLine[] | undefined; mainBranch: string | null }) {
  const git = useProjectGit(projectId);
  const g = git.data;
  const changes = g?.state === "ok" ? g.changes.staged + g.changes.unstaged + g.changes.untracked + g.changes.conflicted : 0;
  const open = (branches ?? []).filter((b) => b.state === "open");
  return (
    <section aria-label="Where it stands" className="min-w-0">
      <h2 className="text-meta font-semibold">
        Where it stands <span className="font-normal text-muted">· now</span>
      </h2>
      {git.isError ? (
        <p role="alert" className="mt-1 text-ui text-danger">
          Couldn't read the working tree.
        </p>
      ) : !g ? (
        <div className="mt-2 space-y-2">
          <LoadingNote>Loading where it stands…</LoadingNote>
          <Skeleton aria-label="Loading where it stands" className="h-10 w-full" />
        </div>
      ) : g.state !== "ok" ? (
        <p className="mt-1 text-ui text-muted">Git can't describe the working tree right now.</p>
      ) : (
        <div className="mt-2 text-ui">
          <p>
            {`${g.detached ? "Detached" : `On ${g.branch}`}, ${changes === 0 ? "no uncommitted changes" : plural(changes, "uncommitted change")}`}
            {changes > 0 ? (
              <>
                {" · "}
                <Link to="/changes" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">
                  what they could affect
                </Link>
              </>
            ) : null}
          </p>
          {g.recentCommits[0] ? <p className="mt-0.5 text-meta text-muted">{`Latest commit: ${g.recentCommits[0].subject} (${timeAgo(g.recentCommits[0].date)})`}</p> : null}
        </div>
      )}
      {open.length > 0 ? (
        <div className="mt-3">
          <h3 className="text-micro font-medium text-muted">{`Not merged into ${mainBranch ?? "the main branch"}`}</h3>
          <ul className="mt-1 space-y-0.5 text-micro">
            {open.slice(0, OPEN_BRANCHES_SHOWN).map((b) => (
              <li key={b.id} className="flex min-w-0 items-baseline gap-2">
                <GitBranch aria-hidden className="size-3 shrink-0 translate-y-0.5 text-faint" />
                <span className="truncate font-mono text-micro">{b.branch ?? b.ref ?? b.tip.sha.slice(0, 7)}</span>
                <span className="shrink-0 text-faint">{`${plural(b.commits, "commit")}${b.partial ? " or more" : ""}, last ${timeAgo(b.tip.authoredAt)}`}</span>
              </li>
            ))}
          </ul>
          {open.length > OPEN_BRANCHES_SHOWN ? <p className="mt-0.5 text-micro text-faint">{`and ${open.length - OPEN_BRANCHES_SHOWN} more`}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
