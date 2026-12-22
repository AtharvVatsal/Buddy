import { LoadingNote } from "@/components/ui/loading-note";
import { Skeleton } from "@/components/ui/skeleton";
import { SaveError, Section, SwitchRow } from "./parts";
import { useSettings, useUpdateSettings } from "./queries";

/** What Buddy tells agents on its own. */
export function Agents() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const s = settings.data;
  return (
    <Section id="agents-heading" title="Agents" project={null} intro="What Buddy tells Claude Code and Codex on its own, without the agent having to ask.">
      {settings.isError && !s ? (
        <SaveError className="text-ui">Couldn't load the agent settings.</SaveError>
      ) : !s ? (
        <div className="space-y-2">
          <LoadingNote>Loading agent settings…</LoadingNote>
          <Skeleton aria-label="Loading agent settings" className="h-16 w-full" />
        </div>
      ) : (
        <SwitchRow
          id="briefing"
          title="Brief agents when a session starts"
          help={
            s.agents.sessionBriefing
              ? "Connected agents get the project's description, how it's built, and your reviewed restrictions and pinned notes before your first message. See it on the Overview page under “What agents see at start”."
              : "Off: agents start sessions with nothing from Buddy, and get project notes only if they ask for them."
          }
          on={s.agents.sessionBriefing}
          disabled={update.isPending}
          onChange={(on) => update.mutate({ agents: { sessionBriefing: on } })}
          error={update.error}
        />
      )}
    </Section>
  );
}

/** How the file list and the reading of the code are kept up to date. */
export function Indexing() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const s = settings.data;
  return (
    <Section id="indexing-heading" title="Indexing" project={null} intro="How Buddy keeps its list of files and its reading of the code up to date.">
      {settings.isError && !s ? (
        <SaveError className="text-ui">Couldn't load the indexing settings.</SaveError>
      ) : !s ? (
        <div className="space-y-2">
          <LoadingNote>Loading indexing settings…</LoadingNote>
          <Skeleton aria-label="Loading indexing settings" className="h-16 w-full" />
        </div>
      ) : (
        <SwitchRow
          id="reindex"
          title="Re-index when files change"
          help={
            s.indexing.autoReindex
              ? "Buddy watches each project's folder and, a moment after files stop changing, re-reads the ones that changed, then the code analysis. The Changes page and agents' code tools stay current without pressing Re-index."
              : "Off: the index changes only when you press Re-index, so the Changes page and agents' code tools can fall behind your edits."
          }
          on={s.indexing.autoReindex}
          disabled={update.isPending}
          onChange={(on) => update.mutate({ indexing: { autoReindex: on } })}
          error={update.error}
        />
      )}
    </Section>
  );
}
