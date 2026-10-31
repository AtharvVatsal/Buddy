import { Activity } from "lucide-react";
import { Link } from "react-router-dom";
import type { Project } from "@buddy/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { plural, timeAgo } from "@/lib/format";
import { useSessions } from "./queries";
import { agentName, formatDuration, StateDot, testOutcome } from "./SessionViews";

/** Overview: is an agent working here, and what did the last one do? Reads recorded sessions only (cheap). */
export function AgentSection({ project }: { project: Project }) {
  const sessions = useSessions(project.id, 1);
  const latest = sessions.data?.sessions[0];
  const test = latest ? testOutcome(latest) : null;

  return (
    <aside aria-labelledby="agents-heading" className="xl:border-l xl:border-line xl:pl-10">
      <h2 id="agents-heading" className="text-[15px] font-semibold tracking-tight">
        Agents
      </h2>

      <div className="mt-4">
        {sessions.isPending ? (
          <Skeleton className="h-16 w-full max-w-xs" />
        ) : sessions.isError ? (
          <p className="text-sm text-muted">Couldn't load agent activity.</p>
        ) : latest ? (
          <div>
            <p className="flex items-center gap-2.5 text-sm font-medium">
              <StateDot state={latest.state} />
              {agentName(latest.agent)}
              <span className={cn("text-[13px] font-normal", latest.state === "active" ? "font-medium text-teal" : "text-muted")}>
                {latest.state === "active" ? "working now" : latest.state === "quiet" ? `quiet since ${timeAgo(latest.lastEventAt)}` : `finished ${timeAgo(latest.endedAt ?? latest.lastEventAt)}`}
              </span>
            </p>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              {plural(latest.counts.toolCalls, "tool call")}, {plural(latest.counts.filesChanged, "file")} changed, {formatDuration(latest.durationSeconds)}.
              {latest.counts.failures > 0 ? <span className="text-danger"> {plural(latest.counts.failures, "problem")}.</span> : null}
            </p>
            {test ? <p className={cn("mt-1 text-[13px]", test.tone === "good" ? "text-teal" : test.tone === "bad" ? "text-danger" : "text-muted")}>{test.text}.</p> : null}
            <Link to={`/sessions?s=${latest.id}`} className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-accent-strong underline-offset-2 hover:underline">
              <Activity className="size-3.5" aria-hidden /> Open the timeline
            </Link>
          </div>
        ) : (
          <div>
            <p className="text-sm leading-relaxed text-muted">No agent has worked in this project since Buddy started watching.</p>
            <Link to="/integrations" className="mt-3 inline-flex h-8 items-center rounded-control border border-line-strong bg-raised px-3 text-[13px] font-medium transition-colors hover:border-faint hover:bg-line">
              Connect Claude Code
            </Link>
          </div>
        )}
      </div>
    </aside>
  );
}
