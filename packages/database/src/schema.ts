import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Timestamps are integer epoch milliseconds (UTC). The API layer converts them
 * to ISO-8601 strings.
 */
export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** Canonical (realpath) absolute path of the repository root. */
    rootPath: text("root_path").notNull(),
    /** The developer's own description of the project; opens every session briefing. */
    description: text("description"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [uniqueIndex("projects_root_path_unique").on(t.rootPath)],
);

export type ProjectRow = typeof projects.$inferSelect;
export type NewProjectRow = typeof projects.$inferInsert;

export const FILE_KINDS = ["code", "markup", "data", "docs", "config", "binary", "other"] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/**
 * One row per indexed file: metadata only. File contents are never stored.
 * Secret-looking files are never inserted at all.
 */
export const files = sqliteTable(
  "files",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Path relative to the project root, always with forward slashes. */
    path: text("path").notNull(),
    size: integer("size").notNull(),
    /** Floor of the file's mtime in ms; with `size`, used to skip unchanged files. */
    mtimeMs: integer("mtime_ms").notNull(),
    language: text("language"),
    kind: text("kind", { enum: FILE_KINDS }).notNull(),
    /** Null for binary or very large files. */
    lines: integer("lines"),
    isTest: integer("is_test", { mode: "boolean" }).notNull().default(false),
    indexedAt: integer("indexed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.path] }), index("files_project_language_idx").on(t.projectId, t.language)],
);

export type FileRow = typeof files.$inferSelect;
export type NewFileRow = typeof files.$inferInsert;

export const indexRuns = sqliteTable(
  "index_runs",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["running", "completed", "failed"] }).notNull(),
    // no CHECK constraint in SQLite for this enum: adding a value needs no migration
    trigger: text("trigger", { enum: ["auto", "manual", "watch"] }).notNull(),
    phase: text("phase", { enum: ["listing", "scanning"] }),
    startedAt: integer("started_at").notNull(),
    finishedAt: integer("finished_at"),
    filesTotal: integer("files_total"),
    filesProcessed: integer("files_processed").notNull().default(0),
    filesAdded: integer("files_added").notNull().default(0),
    filesUpdated: integer("files_updated").notNull().default(0),
    filesRemoved: integer("files_removed").notNull().default(0),
    filesUnchanged: integer("files_unchanged").notNull().default(0),
    excludedSecrets: integer("excluded_secrets").notNull().default(0),
    excludedOther: integer("excluded_other").notNull().default(0),
    truncated: integer("truncated", { mode: "boolean" }).notNull().default(false),
    error: text("error"),
  },
  (t) => [index("index_runs_project_started_idx").on(t.projectId, t.startedAt)],
);

export type IndexRunRow = typeof indexRuns.$inferSelect;
export type NewIndexRunRow = typeof indexRuns.$inferInsert;

export const MEMORY_CATEGORY_VALUES = ["architecture", "decision", "convention", "debugging_lesson", "known_issue", "restriction"] as const;
export const MEMORY_STATUS_VALUES = ["active", "outdated", "archived"] as const;

/**
 * Project knowledge worth keeping (spec §4.2). Search runs through the `memories_fts` FTS5 table,
 * which is kept in sync by SQL triggers (see migration `*_memory_fts.sql`) — so inserts, edits,
 * deletes and project cascade-deletes all update the search index with no application code.
 * Never delete from `memories_fts` directly.
 */
export const memories = sqliteTable(
  "memories",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    category: text("category", { enum: MEMORY_CATEGORY_VALUES }).notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    reason: text("reason"),
    status: text("status", { enum: MEMORY_STATUS_VALUES }).notNull().default("active"),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    verified: integer("verified", { mode: "boolean" }).notNull().default(true),
    /** Null = entered by the user. Otherwise an agent id such as "claude-code". */
    sourceAgent: text("source_agent"),
    sourceSession: text("source_session"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("memories_project_status_idx").on(t.projectId, t.status), index("memories_project_updated_idx").on(t.projectId, t.updatedAt)],
);

export type MemoryRow = typeof memories.$inferSelect;
export type NewMemoryRow = typeof memories.$inferInsert;

/** Files a memory refers to (project-relative). Kept as rows, not JSON, so "memories about this file" is an index lookup. */
export const memoryFiles = sqliteTable(
  "memory_files",
  {
    memoryId: text("memory_id")
      .notNull()
      .references(() => memories.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
  },
  (t) => [primaryKey({ columns: [t.memoryId, t.path] }), index("memory_files_path_idx").on(t.path)],
);

export type MemoryFileRow = typeof memoryFiles.$inferSelect;

export const SESSION_EVENT_KINDS = ["session_start", "session_end", "turn_start", "turn_end", "tool"] as const;
export const TOOL_KIND_VALUES = ["read", "write", "edit", "search", "shell", "other"] as const;
export const COMMAND_CATEGORY_VALUES = ["test", "build", "git", "install", "lint", "run", "other"] as const;

/**
 * One working period of a coding agent in a project, reconstructed from hook events. Holds no prompt,
 * no assistant text and no command line: only what the event allowlist (`@buddy/shared` events.ts) permits.
 */
export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    agent: text("agent").notNull(),
    /** The agent's own session id. */
    externalId: text("external_id").notNull(),
    startedAt: integer("started_at").notNull(),
    endedAt: integer("ended_at"),
    lastEventAt: integer("last_event_at").notNull(),
    endReason: text("end_reason"),
  },
  (t) => [uniqueIndex("sessions_agent_external_unique").on(t.projectId, t.agent, t.externalId), index("sessions_project_started_idx").on(t.projectId, t.startedAt)],
);

export type SessionRow = typeof sessions.$inferSelect;

export const sessionEvents = sqliteTable(
  "session_events",
  {
    /** Local ordering and the cursor for "events since". */
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    /** The client's event id; unique, so a replayed event is ignored. */
    uid: text("uid").notNull(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    at: integer("at").notNull(),
    kind: text("kind", { enum: SESSION_EVENT_KINDS }).notNull(),
    source: text("source"),
    toolName: text("tool_name"),
    toolKind: text("tool_kind", { enum: TOOL_KIND_VALUES }),
    ok: integer("ok", { mode: "boolean" }),
    interrupted: integer("interrupted", { mode: "boolean" }).notNull().default(false),
    durationMs: integer("duration_ms"),
    /** Project-relative. Never set for secret-looking files; `sensitive` records that one was touched. */
    path: text("path"),
    sensitive: integer("sensitive", { mode: "boolean" }).notNull().default(false),
    commandCategory: text("command_category", { enum: COMMAND_CATEGORY_VALUES }),
    exitCode: integer("exit_code"),
  },
  (t) => [uniqueIndex("session_events_uid_unique").on(t.uid), index("session_events_session_at_idx").on(t.sessionId, t.at)],
);

export type SessionEventRow = typeof sessionEvents.$inferSelect;
export type NewSessionEventRow = typeof sessionEvents.$inferInsert;

export const ANALYSIS_STATUS_VALUES = ["running", "completed", "failed"] as const;
export const ANALYZED_STATE_VALUES = ["parsed", "syntax_errors", "too_large", "unreadable"] as const;
export const SYMBOL_KIND_VALUES = ["function", "class", "method", "interface", "type", "enum", "variable", "constant"] as const;
export const IMPORT_KIND_VALUES = ["import", "reexport", "require", "dynamic"] as const;

/**
 * Code analysis of one project (symbols and imports, read with tree-sitter). One row per project, overwritten by
 * each run. Like the file index it keeps derived facts only: no source text, comments or string literals other
 * than the import specifiers themselves.
 */
export const analysisRuns = sqliteTable("analysis_runs", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  status: text("status", { enum: ANALYSIS_STATUS_VALUES }).notNull(),
  phase: text("phase", { enum: ["parsing", "linking"] }),
  startedAt: integer("started_at").notNull(),
  finishedAt: integer("finished_at"),
  /** Supported source files considered. */
  filesTotal: integer("files_total").notNull().default(0),
  filesParsed: integer("files_parsed").notNull().default(0),
  filesUnchanged: integer("files_unchanged").notNull().default(0),
  filesFailed: integer("files_failed").notNull().default(0),
  error: text("error"),
});

export type AnalysisRunRow = typeof analysisRuns.$inferSelect;

/** What was last done with a file, keyed to the version (size + mtime) that was read, so unchanged files are skipped. */
export const fileAnalysis = sqliteTable(
  "file_analysis",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    size: integer("size").notNull(),
    mtimeMs: integer("mtime_ms").notNull(),
    state: text("state", { enum: ANALYZED_STATE_VALUES }).notNull(),
    analyzedAt: integer("analyzed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.path] })],
);

export const fileSymbols = sqliteTable(
  "file_symbols",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    name: text("name").notNull(),
    kind: text("kind", { enum: SYMBOL_KIND_VALUES }).notNull(),
    line: integer("line").notNull(),
    endLine: integer("end_line").notNull(),
    exported: integer("exported", { mode: "boolean" }).notNull().default(false),
    /** The class a method belongs to. */
    container: text("container"),
  },
  (t) => [index("file_symbols_path_idx").on(t.projectId, t.path), index("file_symbols_name_idx").on(t.projectId, t.name)],
);

export type FileSymbolRow = typeof fileSymbols.$inferSelect;

/** A *detected* dependency: an import statement found in the source, resolved to a project file when possible. */
export const fileImports = sqliteTable(
  "file_imports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fromPath: text("from_path").notNull(),
    specifier: text("specifier").notNull(),
    kind: text("kind", { enum: IMPORT_KIND_VALUES }).notNull(),
    line: integer("line").notNull(),
    /** The project file the specifier resolves to; null for packages and for anything that could not be resolved. */
    toPath: text("to_path"),
    /** The external package (e.g. "react", "@scope/pkg"), when the specifier names one. */
    packageName: text("package_name"),
    /** A guess that only counts if it resolves (Python's `from pkg import name` may name a submodule). Never shown as unresolved. */
    optional: integer("optional", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [index("file_imports_from_idx").on(t.projectId, t.fromPath), index("file_imports_to_idx").on(t.projectId, t.toPath)],
);

export type FileImportRow = typeof fileImports.$inferSelect;

/** An *inferred* relationship (never read from code): currently a test file and the source file its name points at. */
export const fileLinks = sqliteTable(
  "file_links",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fromPath: text("from_path").notNull(),
    toPath: text("to_path").notNull(),
    reason: text("reason").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.fromPath, t.toPath] }), index("file_links_to_idx").on(t.projectId, t.toPath)],
);

export const DELIVERY_CHANNEL_VALUES = ["briefing", "context", "search", "decisions", "impact"] as const;

/**
 * One row each time Buddy handed reviewed notes to an agent (or answered a request for them with none). What the
 * agent asked — task text, search words, file names — is never stored; only when, who, how, and which notes.
 */
export const contextDeliveries = sqliteTable(
  "context_deliveries",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    at: integer("at").notNull(),
    /** As the agent identified itself ("claude-code", "codex", …). */
    agent: text("agent").notNull(),
    /** The agent's own session id when it sent one (matches `sessions.external_id`); null when unknown. */
    externalSessionId: text("external_session_id"),
    channel: text("channel", { enum: DELIVERY_CHANNEL_VALUES }).notNull(),
    /** How many notes were handed over at the time (rows below disappear when a note is deleted; this doesn't). */
    noteCount: integer("note_count").notNull(),
  },
  (t) => [index("context_deliveries_project_at_idx").on(t.projectId, t.at), index("context_deliveries_session_idx").on(t.projectId, t.agent, t.externalSessionId)],
);

export const contextDeliveryNotes = sqliteTable(
  "context_delivery_notes",
  {
    deliveryId: text("delivery_id")
      .notNull()
      .references(() => contextDeliveries.id, { onDelete: "cascade" }),
    memoryId: text("memory_id")
      .notNull()
      .references(() => memories.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.deliveryId, t.memoryId] }), index("context_delivery_notes_memory_idx").on(t.memoryId)],
);

/** Small key/value preferences (privacy, retention). Values are JSON text; unknown keys are ignored by the app. */
export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});
