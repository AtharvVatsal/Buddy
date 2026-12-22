import type { DataCategory, DataControls, IntelligenceState, ModelSettings, Settings } from "@buddy/shared";

/** A setting that was read, is being read, or couldn't be. */
export type Read<T> = T | "loading" | "error";

export interface DataFacts {
  settings: Read<Settings>;
  history: Read<IntelligenceState>;
  controls: Read<DataControls>;
  model: Read<ModelSettings>;
}

export interface DataRow {
  id: "activity" | "prompts" | "notes" | "paths" | "names" | "commits" | "docs" | "questions" | "secrets";
  kind: string;
  what: string;
  collected: string;
  kept: string;
  /** Given to Claude Code or Codex, which send what they are given to their own services. */
  agents: string;
  /** Sent to the model AI reasoning uses. */
  model: string;
}

const UNREAD = { loading: "Reading…", error: "Couldn't read this setting" } as const;
const from = <T extends object>(read: Read<T>, say: (value: T) => string) => (typeof read === "string" ? UNREAD[read] : say(read));

/**
 * What happens to each kind of data, as the server does it with the settings as they are: what is stored, for how
 * long, what connected agents can get, and what a request for AI reasoning may carry. A setting that couldn't be read
 * is said to be unread, never assumed.
 */
export function dataRows({ settings, history, controls, model }: DataFacts): DataRow[] {
  const ifOn = (say: () => string) => from(model, (m) => (m.enabled ? say() : "No: AI reasoning is off"));
  const sent = (kind: DataCategory) =>
    ifOn(() =>
      from(controls, (c) => {
        const here = c.local[kind];
        const elsewhere = c.cloudAllowed && c.cloud[kind];
        if (here && elsewhere) return "At any endpoint you set";
        if (here) return "Only at an endpoint on this computer";
        return elsewhere ? "Only at an endpoint on another machine" : "No: switched off for this project";
      }),
    );
  const indexed = from(settings, (s) => (s.indexing.autoReindex ? "When files change" : "When you press Re-index"));
  const project = "Until you remove the project";

  return [
    {
      id: "activity",
      kind: "Agent activity",
      what: "Tools used, project files touched, the kind of each command, results and times",
      collected: from(settings, (s) => (s.privacy.recordSessions ? "While a connected agent works" : "Paused")),
      kept: from(settings, ({ privacy: { sessionRetentionDays: d } }) => (d === null ? "Until you delete it" : `${d} ${d === 1 ? "day" : "days"} after its last activity`)),
      agents: "No",
      model: "Never",
    },
    { id: "prompts", kind: "Your prompts, command text and output", what: "Also agents' replies, and what an agent asks Buddy for", collected: "Never", kept: "Nothing to keep", agents: "No", model: "Never" },
    {
      id: "notes",
      kind: "Notes",
      what: "What you write, and what an agent suggests",
      collected: "When you save one or an agent suggests one",
      kept: "Until you delete it",
      agents: from(settings, (s) => (s.agents.sessionBriefing ? "Reviewed ones, at session start and when an agent asks" : "Reviewed ones, when an agent asks")),
      model: sent("noteText"),
    },
    { id: "paths", kind: "File and folder paths", what: "With each file's size, language and which files import it", collected: indexed, kept: project, agents: "When an agent asks", model: sent("filePaths") },
    { id: "names", kind: "Names in your code", what: "Definitions and packages, not the code itself", collected: indexed, kept: project, agents: "When an agent asks", model: sent("codeExcerpts") },
    {
      id: "commits",
      kind: "Commit messages",
      what: "With their authors' names",
      collected: from(history, (h) => (!h.enabled ? "No: collection is off" : h.collectionPaused ? "Paused" : "From Git, as branches move")),
      kept: from(history, (h) => (h.collection.coverage ? (h.enabled ? project : "What was read, until you remove the project") : "Nothing kept yet")),
      agents: "No",
      model: sent("commitMessages"),
    },
    { id: "docs", kind: "The project's docs", what: "The README and other documentation", collected: "Read from the project when needed", kept: "Path and title only", agents: "No", model: sent("docText") },
    {
      id: "questions",
      kind: "Your questions, and what a model answers",
      what: "On History, and the architecture views on Codebase",
      collected: "When you ask",
      kept: "Answers and views until you delete them; explanations until you remove the project",
      agents: "Architecture views, when an agent asks",
      model: ifOn(() => "Each question, to the endpoint you set"),
    },
    { id: "secrets", kind: "Secret-looking files", what: "Such as .env and key files", collected: "Only that an agent touched one, never its name or contents", kept: "That fact, with the session", agents: "No", model: "Never" },
  ];
}
