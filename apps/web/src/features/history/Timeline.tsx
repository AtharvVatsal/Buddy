import { GitBranch, Tag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { BranchLine, EvidenceRef, MilestoneCandidate } from "@buddy/shared";
import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { useProjectGit } from "@/features/projects/queries";
import { cn } from "@/lib/cn";
import { formatNumber, plural, timeAgo } from "@/lib/format";
import { daysBetween, span } from "./dates";
import { EvidenceDialog } from "./Evidence";

/** A long history shows its latest stretches and offers the rest. */
const LONG = 10;
const SHOWN_WHEN_LONG = 8;
/** A gap between stretches this long is drawn as quiet time, when no pause rule already says so. */
const QUIET_DAYS = 14;
const OPEN_BRANCHES_SHOWN = 5;

/** What ended a stretch, grouped: "Tag v1.2", "Version 0.1.0 in CHANGELOG.md and package.json". Pauses show as gaps. */
function endsText(m: MilestoneCandidate): string[] {
  const out: string[] = [];
  const versions = new Map<string, string[]>();
  for (const e of m.ends) {
    if (e.kind === "tag") out.push(`Tag ${e.name}`);
    else if (e.kind === "version" || e.kind === "changelog") versions.set(e.version, [...(versions.get(e.version) ?? []), e.path]);
  }
  for (const [v, paths] of versions) out.push(`Version ${v} in ${[...new Set(paths)].join(" and ")}`);
  return out;
}

function quietAfter(m: MilestoneCandidate, next: MilestoneCandidate | undefined): number | null {
  const pause = m.ends.find((e) => e.kind === "pause");
  if (pause?.kind === "pause") return pause.days;
  if (!next) return null;
  const gap = daysBetween(m.endedAt, next.startedAt);
  return gap >= QUIET_DAYS ? gap : null;
}

/** The milestone candidates on a rail, oldest first, ending where the project stands now. */
export function Timeline({
  projectId,
  milestones,
  branches,
  mainBranch,
  selected,
  onSelect,
  citedBy,
}: {
  projectId: string;
  milestones: MilestoneCandidate[];
  branches: BranchLine[] | undefined;
  /** The default branch's short name, if Git says which it is. */
  mainBranch: string | null;
  selected: string | null;
  onSelect: (id: string) => void;
  /** How many claims of the explanation cite each milestone candidate. */
  citedBy: Map<string, number>;
}) {
  const [earlier, setEarlier] = useState(false);
  const [opened, setOpened] = useState<EvidenceRef | null>(null);
  const long = milestones.length > LONG;
  const hiddenCount = long && !earlier ? milestones.length - SHOWN_WHEN_LONG : 0;
  const selectedIsHidden = hiddenCount > 0 && milestones.findIndex((m) => m.id === selected) < hiddenCount && milestones.some((m) => m.id === selected);
  const shown = selectedIsHidden ? milestones : milestones.slice(hiddenCount);

  return (
    <div>
      {hiddenCount > 0 && !selectedIsHidden ? (
        <button type="button" onClick={() => setEarlier(true)} className="mb-3 ml-7 text-meta text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">
          {`Show ${hiddenCount} earlier milestone candidates`}
        </button>
      ) : null}
      <ol className="relative">
        {shown.map((m) => {
          const all = milestones.indexOf(m);
          return (
            <Stretch
              key={m.id}
              m={m}
              quiet={quietAfter(m, milestones[all + 1])}
              selected={selected === m.id}
              cited={citedBy.get(m.id) ?? 0}
              onSelect={() => onSelect(m.id)}
              onOpen={setOpened}
            />
          );
        })}
        <Now projectId={projectId} branches={branches} mainBranch={mainBranch} />
      </ol>
      <EvidenceDialog projectId={projectId} evidence={opened} milestones={milestones} onClose={() => setOpened(null)} />
    </div>
  );
}

function Stretch({
  m,
  quiet,
  selected,
  cited,
  onSelect,
  onOpen,
}: {
  m: MilestoneCandidate;
  quiet: number | null;
  selected: boolean;
  cited: number;
  onSelect: () => void;
  onOpen: (e: EvidenceRef) => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // jsdom has no scrollIntoView
    if (selected) ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [selected]);
  const when = span(m.startedAt, m.ongoing ? null : m.endedAt);
  const ends = endsText(m);
  const people = m.people.slice(0, 3).map((p) => `${p.name} ${p.commits}`);
  const merges = [...new Set(m.events.merges.flatMap((x) => (x.branch ? [x.branch] : [])))].slice(0, 3);
  const single = m.from.sha === m.to.sha;

  return (
    <>
      <li ref={ref} className="relative pb-5 pl-7">
        <span aria-hidden className="absolute bottom-0 left-[7px] top-2 w-px bg-line-strong" />
        <span aria-hidden className={cn("absolute left-[2px] top-[6px] size-[11px] rounded-full border-2", selected ? "border-accent bg-accent" : m.ongoing ? "border-ok bg-surface" : "border-dashed border-edge bg-surface")} />
        <div className={cn("-ml-2 rounded-panel px-2 py-1.5 transition-colors", selected && "bg-accent-soft ring-1 ring-accent/40")}>
          <button
            type="button"
            aria-pressed={selected}
            aria-label={`#${m.index}, ${when}, ${plural(m.commits, "commit")}${m.ongoing ? ", ongoing" : ""}`}
            onClick={onSelect}
            className="flex w-full flex-wrap items-baseline gap-x-2 text-left text-ui hover:text-fg"
          >
            <span className="font-mono text-micro text-faint">{`#${m.index}`}</span>
            <span className="font-medium">{when}</span>
            <span className="text-muted">{plural(m.commits, "commit")}</span>
            {m.ongoing ? <span className="rounded-full border border-ok/40 px-1.5 text-micro leading-4 text-ok">ongoing</span> : null}
          </button>

          {m.modules.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {m.modules.slice(0, 3).map((x) => (
                <li key={x.module} className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-2 text-micro">
                  <span className="truncate font-mono text-[11px] text-muted">{x.module}</span>
                  <span role="img" aria-label={`${x.module}: ${formatNumber(x.commits)} of ${plural(m.commits, "commit")}`} className="h-1.5 rounded-full bg-line">
                    <span className="block h-full rounded-full bg-series/70" style={{ width: `${Math.min(100, (x.commits / Math.max(m.commits, 1)) * 100)}%` }} />
                  </span>
                  <span className="font-mono text-[11px] text-faint">{formatNumber(x.commits)}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-2 space-y-0.5 text-micro text-muted">
            {m.people.length > 1 ? <p>{`${people.join(", ")}${m.people.length > 3 ? ` and ${m.people.length - 3} more` : ""}`}</p> : null}
            {m.events.mergeCount > 0 ? <p>{`${plural(m.events.mergeCount, "merge")}${merges.length > 0 ? ` brought in ${merges.join(", ")}${m.events.mergeCount > merges.length ? " and others" : ""}` : ""}`}</p> : null}
            {m.events.newModuleCount > 0 ? (
              <p>{`New: ${m.events.newModules
                .slice(0, 4)
                .map((x) => x.module)
                .join(", ")}${m.events.newModuleCount > 4 ? ` and ${m.events.newModuleCount - 4} more` : ""}`}</p>
            ) : null}
          </div>

          <div className="mt-2 space-y-0.5">
            <CommitLink label={single ? "Only commit" : "First commit"} subject={m.from.subject} onClick={() => onOpen({ type: "commit", sha: m.from.sha })} />
            {single ? null : <CommitLink label="Last commit" subject={m.to.subject} onClick={() => onOpen({ type: "commit", sha: m.to.sha })} />}
          </div>

          {cited > 0 ? (
            <p className="mt-2 inline-flex items-center gap-1.5 text-micro text-muted">
              <span aria-hidden className="size-1.5 rounded-full bg-muted" />
              {`Cited by ${plural(cited, "claim")}`}
            </p>
          ) : null}
        </div>
      </li>

      {ends.length > 0 ? (
        <li className="relative pb-5 pl-7">
          <span aria-hidden className="absolute bottom-0 left-[7px] top-0 w-px bg-line-strong" />
          <Tag aria-hidden className="absolute left-0 top-0.5 size-[15px] rounded bg-surface p-0.5 text-signal" />
          {ends.map((e) => (
            <p key={e} className="text-micro text-fg/90">
              {e}
            </p>
          ))}
        </li>
      ) : null}
      {quiet !== null ? (
        <li className="relative pb-5 pl-7">
          <span aria-hidden className="absolute bottom-0 left-[7px] top-0 w-px border-l border-dashed border-line-strong bg-transparent" />
          <p className="py-2 text-micro italic text-faint">{plural(quiet, "quiet day")}</p>
        </li>
      ) : null}
    </>
  );
}

function CommitLink({ label, subject, onClick }: { label: string; subject: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={`${label}: ${subject}`} onClick={onClick} className="flex w-full min-w-0 items-baseline gap-2 text-left text-micro hover:text-fg">
      <span className="shrink-0 text-faint">{label}</span>
      <span className="truncate text-muted hover:text-fg">{subject}</span>
    </button>
  );
}

function Now({ projectId, branches, mainBranch }: { projectId: string; branches: BranchLine[] | undefined; mainBranch: string | null }) {
  const git = useProjectGit(projectId);
  const g = git.data;
  const changes = g?.state === "ok" ? g.changes.staged + g.changes.unstaged + g.changes.untracked + g.changes.conflicted : 0;
  const open = (branches ?? []).filter((b) => b.state === "open");
  return (
    <li className="relative pl-7">
      <span aria-hidden className="absolute left-[2px] top-[5px] size-[11px] rounded-full border-2 border-fg bg-surface" />
      <section aria-labelledby="now-heading">
        <h3 id="now-heading" className="text-ui font-semibold">
          Where it stands
        </h3>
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
          <div className="mt-1 text-ui">
            <p>
              {`${g.detached ? "Detached" : `On ${g.branch}`}, ${changes === 0 ? "no uncommitted changes" : plural(changes, "uncommitted change")}`}
              {changes > 0 ? (
                <>
                  {" · "}
                  <Link to="/changes" className="text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg underline-offset-2">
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
            <h4 className="text-micro font-medium text-muted">{`Not merged into ${mainBranch ?? "the main branch"}`}</h4>
            <ul className="mt-1 space-y-0.5 text-micro">
              {open.slice(0, OPEN_BRANCHES_SHOWN).map((b) => (
                <li key={b.id} className="flex min-w-0 items-baseline gap-2">
                  <GitBranch aria-hidden className="size-3 shrink-0 translate-y-0.5 text-faint" />
                  <span className="truncate font-mono text-[11px]">{b.branch ?? b.ref ?? b.tip.sha.slice(0, 7)}</span>
                  <span className="shrink-0 text-faint">{`${plural(b.commits, "commit")}${b.partial ? " or more" : ""}, last ${timeAgo(b.tip.authoredAt)}`}</span>
                </li>
              ))}
            </ul>
            {open.length > OPEN_BRANCHES_SHOWN ? <p className="mt-0.5 text-micro text-faint">{`and ${open.length - OPEN_BRANCHES_SHOWN} more`}</p> : null}
          </div>
        ) : null}
      </section>
    </li>
  );
}
