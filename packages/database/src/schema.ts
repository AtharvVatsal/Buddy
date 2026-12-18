import { index, integer, primaryKey, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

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

/**
 * Attention items the developer dismissed. The items themselves are still computed on request; this only remembers
 * which version of an item (its evidence fingerprint) was dismissed and why, so it stays hidden while that evidence is
 * unchanged and comes back when it changes. One row per project and kind: dismissing again replaces it.
 * `kind` and `reason` are validated by the API (`ATTENTION_KINDS`, `ATTENTION_DISMISS_REASONS` in @buddy/shared).
 */
export const attentionDismissals = sqliteTable(
  "attention_dismissals",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    fingerprint: text("fingerprint").notNull(),
    reason: text("reason").notNull(),
    dismissedAt: integer("dismissed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.kind] })],
);

// ---------------------------------------------------------------------------------------------------------------------
// The project knowledge base.
// Three layers, all owned by a project and removed with it:
//   evidence      what Buddy knows from the repository: references, hashes and metadata, never file contents or diffs
//   graph         how those facts relate, each relation marked observed (from Git/code) or inferred (rule or model)
//   intelligence  what the reasoning concluded, split into claims that each carry their own label and evidence
// Git stays the source of truth; content is read from Git or the working tree when it is needed.
// ---------------------------------------------------------------------------------------------------------------------

export const KB_SNAPSHOT_STATUS_VALUES = ["running", "completed", "failed", "interrupted"] as const;
/** "own": the identity is its own person (no .mailmap entry, no confirmed merge). */
export const KB_IDENTITY_LINK_SOURCES = ["own", "mailmap", "suggested", "confirmed"] as const;
export const KB_CHANGE_KINDS = ["A", "M", "D", "R", "C", "T"] as const;
export const KB_REF_KINDS = ["branch", "remote_branch", "tag"] as const;
export const KB_REF_EVENT_KINDS = ["created", "fast_forward", "rewritten", "deleted"] as const;
export const KB_DOC_KINDS = ["instructions", "adr", "readme", "other"] as const;
export const KB_NODE_KINDS = ["milestone", "decision", "fix", "branch_line", "module", "person"] as const;
export const KB_EDGE_KINDS = ["part_of", "fixes", "reverts", "diverged_from", "integrates", "documents", "about", "co_change", "authored"] as const;
export const KB_ENDPOINT_TYPES = ["node", "commit", "file", "doc", "memory", "ref", "person"] as const;
export const KB_ORIGINS = ["observed", "inferred"] as const;
export const KB_INSIGHT_KINDS = ["project_summary", "history", "milestone", "decision", "branch_purpose", "commit_explanation", "answer", "risk_note"] as const;
export const KB_REVIEW_STATUS_VALUES = ["unreviewed", "confirmed", "rejected"] as const;
export const KB_CLAIM_LABELS = ["documented", "observed", "inferred", "hypothetical"] as const;
export const KB_CONFIDENCE_VALUES = ["low", "medium", "high"] as const;
export const KB_CLAIM_VALIDATION_VALUES = ["valid", "relabelled", "downgraded"] as const;
export const KB_EVIDENCE_TYPES = ["commit", "file", "doc", "memory", "session", "ref", "node", "fact"] as const;
export const KB_MESSAGE_ROLES = ["user", "assistant"] as const;

/** Per project: whether knowledge is collected (the AI-reasoning switch is app-wide and lives with the provider settings). */
export const kbProjectState = sqliteTable("kb_project_state", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  collectionPaused: integer("collection_paused", { mode: "boolean" }).notNull().default(false),
  /** The first time it was enabled for the project; kept when it is turned off and on again. */
  enabledAt: integer("enabled_at"),
  /** What AI reasoning may send for this project (JSON); null until changed, meaning the defaults. */
  dataControls: text("data_controls"),
  updatedAt: integer("updated_at").notNull(),
});

/** One per ingestion run: what Buddy saw, so "what I understood then vs now" can be answered. */
export const kbSnapshots = sqliteTable(
  "kb_snapshots",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status", { enum: KB_SNAPSHOT_STATUS_VALUES }).notNull(),
    startedAt: integer("started_at").notNull(),
    finishedAt: integer("finished_at"),
    head: text("head"),
    /** A digest of every ref name and tip, to notice quickly that nothing moved. */
    refsDigest: text("refs_digest"),
    isShallow: integer("is_shallow", { mode: "boolean" }),
    commitsAdded: integer("commits_added").notNull().default(0),
    refsSeen: integer("refs_seen").notNull().default(0),
    /** Docs beyond the registry's limit, counted but not stored. */
    docsLeftOut: integer("docs_left_out").notNull().default(0),
    /** The branch milestones and branch lines are read along (a full ref name); null when none could be told. */
    defaultBranch: text("default_branch"),
    /** Version of the rules that built the derived data (co-change, fixes, milestones…) as of this run; a newer Buddy rebuilds. */
    derivedVersion: integer("derived_version").notNull().default(0),
    error: text("error"),
  },
  (t) => [index("kb_snapshots_project_idx").on(t.projectId, t.startedAt)],
);

/** A resolved person; several identities (name + email pairs) may belong to one. */
export const kbPeople = sqliteTable("kb_people", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  isBot: integer("is_bot", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
});

/** A name + email pair exactly as Git recorded it. */
export const kbIdentities = sqliteTable(
  "kb_identities",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
  },
  (t) => [uniqueIndex("kb_identities_unique").on(t.projectId, t.name, t.email)],
);

/** Identity → person, and how Buddy knows: the repository's .mailmap, its own suggestion, or the developer. */
export const kbIdentityLinks = sqliteTable(
  "kb_identity_links",
  {
    identityId: text("identity_id")
      .notNull()
      .references(() => kbIdentities.id, { onDelete: "cascade" }),
    personId: text("person_id")
      .notNull()
      .references(() => kbPeople.id, { onDelete: "cascade" }),
    source: text("source", { enum: KB_IDENTITY_LINK_SOURCES }).notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.identityId, t.personId] }), index("kb_identity_links_person_idx").on(t.personId)],
);

/**
 * One row per commit Buddy has seen. The integer id is the full-text index's stable key (an implicit rowid may change
 * on VACUUM). Commits that stop being reachable from any ref are marked, not deleted. Messages are searchable through
 * `kb_commits_fts`, kept in sync by triggers (migration `*_kb_commits_fts.sql`); never write to it directly.
 */
export const kbCommits = sqliteTable(
  "kb_commits",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sha: text("sha").notNull(),
    authorIdentityId: text("author_identity_id").references(() => kbIdentities.id, { onDelete: "set null" }),
    committerIdentityId: text("committer_identity_id").references(() => kbIdentities.id, { onDelete: "set null" }),
    authoredAt: integer("authored_at").notNull(),
    committedAt: integer("committed_at").notNull(),
    /** Commit messages are the project's own documentation, and small: stored. */
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    parentCount: integer("parent_count").notNull(),
    isMerge: integer("is_merge", { mode: "boolean" }).notNull(),
    reachable: integer("reachable", { mode: "boolean" }).notNull().default(true),
    /** Merges only: whether the files it had to resolve were read (kb_merge_conflicts). False also when Git was too old. */
    mergeConflictsChecked: integer("merge_conflicts_checked", { mode: "boolean" }).notNull().default(false),
    firstSeenSnapshotId: text("first_seen_snapshot_id").references(() => kbSnapshots.id, { onDelete: "set null" }),
  },
  (t) => [uniqueIndex("kb_commits_project_sha_unique").on(t.projectId, t.sha), index("kb_commits_project_time_idx").on(t.projectId, t.committedAt)],
);

/** Parent links. No foreign key to the parent: in a shallow clone the parent may never be available. */
export const kbCommitParents = sqliteTable(
  "kb_commit_parents",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    childSha: text("child_sha").notNull(),
    parentSha: text("parent_sha").notNull(),
    position: integer("position").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.childSha, t.position] }), index("kb_commit_parents_parent_idx").on(t.projectId, t.parentSha)],
);

/** Which files a commit touched, and how. Never the diff itself. */
export const kbCommitFiles = sqliteTable(
  "kb_commit_files",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sha: text("sha").notNull(),
    path: text("path").notNull(),
    changeKind: text("change_kind", { enum: KB_CHANGE_KINDS }).notNull(),
    /** The previous path of a rename or copy. */
    oldPath: text("old_path"),
    /** Null for binary files. */
    added: integer("added"),
    removed: integer("removed"),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.sha, t.path] }),
    index("kb_commit_files_path_idx").on(t.projectId, t.path),
    // notes look up where a missing file went by its old name on every read
    index("kb_commit_files_old_path_idx").on(t.projectId, t.oldPath),
  ],
);

/** Co-authors named in a commit's `Co-authored-by:` trailers. */
export const kbCommitCoauthors = sqliteTable(
  "kb_commit_coauthors",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sha: text("sha").notNull(),
    identityId: text("identity_id")
      .notNull()
      .references(() => kbIdentities.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.sha, t.identityId] }), index("kb_commit_coauthors_identity_idx").on(t.identityId)],
);

/** Files a merge commit had to resolve by hand (where Git can tell: 2.36+). Never the resolution itself. */
export const kbMergeConflicts = sqliteTable(
  "kb_merge_conflicts",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sha: text("sha").notNull(),
    path: text("path").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.sha, t.path] })],
);

/** Branches, remote-tracking branches (as of the last fetch: Buddy never fetches) and tags. */
export const kbRefs = sqliteTable(
  "kb_refs",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: KB_REF_KINDS }).notNull(),
    tipSha: text("tip_sha").notNull(),
    firstSeenSnapshotId: text("first_seen_snapshot_id").references(() => kbSnapshots.id, { onDelete: "set null" }),
    lastSeenSnapshotId: text("last_seen_snapshot_id").references(() => kbSnapshots.id, { onDelete: "set null" }),
    deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.name] })],
);

/** How refs moved between snapshots; "rewritten" means the old tip is not an ancestor of the new one. */
export const kbRefEvents = sqliteTable(
  "kb_ref_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    snapshotId: text("snapshot_id")
      .notNull()
      .references(() => kbSnapshots.id, { onDelete: "cascade" }),
    refName: text("ref_name").notNull(),
    kind: text("kind", { enum: KB_REF_EVENT_KINDS }).notNull(),
    oldSha: text("old_sha"),
    newSha: text("new_sha"),
    at: integer("at").notNull(),
  },
  (t) => [index("kb_ref_events_project_ref_idx").on(t.projectId, t.refName)],
);

/** Docs and ADRs by path and blob hash; their text is read from Git or disk when needed. */
export const kbDocs = sqliteTable(
  "kb_docs",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    blobSha: text("blob_sha").notNull(),
    title: text("title"),
    kind: text("kind", { enum: KB_DOC_KINDS }).notNull(),
    adrStatus: text("adr_status"),
    firstSeenSnapshotId: text("first_seen_snapshot_id").references(() => kbSnapshots.id, { onDelete: "set null" }),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.path] })],
);

/** Things the graph is about beyond raw evidence: milestones, decisions, fixes, lines of development… */
export const kbNodes = sqliteTable(
  "kb_nodes",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: KB_NODE_KINDS }).notNull(),
    /** Stable natural key (e.g. a milestone's commit range), so rules can rebuild a node without duplicating it. */
    key: text("key").notNull(),
    /** Deterministic attributes as JSON. */
    attrs: text("attrs").notNull().default("{}"),
    origin: text("origin", { enum: KB_ORIGINS }).notNull(),
    /** The insight that proposed the node, for inferred ones. */
    insightId: text("insight_id").references((): AnySQLiteColumn => kbInsights.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [uniqueIndex("kb_nodes_key_unique").on(t.projectId, t.kind, t.key)],
);

/**
 * Typed relations. Endpoints are (type, id) pairs pointing into different tables, so they carry no foreign key; they
 * are removed with the project, and rebuilt by the rules that made them.
 */
export const kbEdges = sqliteTable(
  "kb_edges",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: KB_EDGE_KINDS }).notNull(),
    fromType: text("from_type", { enum: KB_ENDPOINT_TYPES }).notNull(),
    fromId: text("from_id").notNull(),
    toType: text("to_type", { enum: KB_ENDPOINT_TYPES }).notNull(),
    toId: text("to_id").notNull(),
    /** E.g. how often two files changed together. */
    weight: integer("weight"),
    origin: text("origin", { enum: KB_ORIGINS }).notNull(),
    insightId: text("insight_id").references((): AnySQLiteColumn => kbInsights.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("kb_edges_unique").on(t.projectId, t.kind, t.fromType, t.fromId, t.toType, t.toId),
    index("kb_edges_to_idx").on(t.projectId, t.toType, t.toId),
  ],
);

/** A developer's conversation about the project. Deleting it removes its messages and its answers. */
export const kbConversations = sqliteTable(
  "kb_conversations",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: text("title"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("kb_conversations_project_idx").on(t.projectId, t.updatedAt)],
);

/**
 * Something the reasoning produced: a summary, an explanation, an answer. Records which provider, model and prompt
 * version made it, so a provider change regenerates selectively instead of re-reading the history.
 */
export const kbInsights = sqliteTable(
  "kb_insights",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: KB_INSIGHT_KINDS }).notNull(),
    /** What it is about, e.g. ("node", milestone id) or ("commit", sha); null for project-wide insights. */
    subjectType: text("subject_type", { enum: KB_ENDPOINT_TYPES }),
    subjectId: text("subject_id"),
    text: text("text").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    analysisVersion: integer("analysis_version").notNull(),
    snapshotId: text("snapshot_id").references(() => kbSnapshots.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
    /** Evidence it cites changed (moved refs, an edited doc…): still readable, worth regenerating. */
    stale: integer("stale", { mode: "boolean" }).notNull().default(false),
    staleReason: text("stale_reason"),
    supersededBy: text("superseded_by").references((): AnySQLiteColumn => kbInsights.id, { onDelete: "set null" }),
    /** Answers belong to a conversation and go with it; project-level insights have none. */
    conversationId: text("conversation_id").references(() => kbConversations.id, { onDelete: "cascade" }),
    reviewStatus: text("review_status", { enum: KB_REVIEW_STATUS_VALUES }).notNull().default("unreviewed"),
    /** JSON list: what the model said the evidence doesn't establish. */
    cannotTell: text("cannot_tell").notNull().default("[]"),
    /** JSON list of {text, reason}: claims Buddy threw away, kept so the reader sees what didn't hold up and why. */
    dropped: text("dropped").notNull().default("[]"),
    /** JSON: what was sent (evidence count, left out, withheld, redactions) and how long it took; never the text. */
    context: text("context"),
  },
  (t) => [index("kb_insights_project_kind_idx").on(t.projectId, t.kind), index("kb_insights_conversation_idx").on(t.conversationId)],
);

/** One statement within an insight, with its own label, confidence (never a percentage) and evidence. */
export const kbClaims = sqliteTable(
  "kb_claims",
  {
    id: text("id").primaryKey(),
    insightId: text("insight_id")
      .notNull()
      .references(() => kbInsights.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    text: text("text").notNull(),
    label: text("label", { enum: KB_CLAIM_LABELS }).notNull(),
    confidence: text("confidence", { enum: KB_CONFIDENCE_VALUES }).notNull(),
    confidenceReason: text("confidence_reason").notNull(),
    /** "downgraded": the model's label or citations didn't hold up, and Buddy lowered it. */
    validation: text("validation", { enum: KB_CLAIM_VALIDATION_VALUES }).notNull(),
    /** For a hypothetical claim: what it is an alternative to. */
    alternativeTo: text("alternative_to"),
  },
  (t) => [index("kb_claims_insight_idx").on(t.insightId, t.ordinal)],
);

/** What a claim rests on. Notes and sessions carry no foreign key: if one disappears the claim becomes stale, not lost. */
export const kbClaimEvidence = sqliteTable(
  "kb_claim_evidence",
  {
    claimId: text("claim_id")
      .notNull()
      .references(() => kbClaims.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    refType: text("ref_type", { enum: KB_EVIDENCE_TYPES }).notNull(),
    sha: text("sha"),
    path: text("path"),
    lineStart: integer("line_start"),
    lineEnd: integer("line_end"),
    blobSha: text("blob_sha"),
    memoryId: text("memory_id"),
    sessionId: text("session_id"),
    refName: text("ref_name"),
    /** A knowledge-graph node (a milestone candidate, a branch line) cited as a structure fact. */
    nodeId: text("node_id"),
    snapshotId: text("snapshot_id"),
    /** The part the evidence plays, e.g. "introduces", "documents the reason". */
    role: text("role"),
  },
  (t) => [primaryKey({ columns: [t.claimId, t.ordinal] })],
);

export const kbMessages = sqliteTable(
  "kb_messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => kbConversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: KB_MESSAGE_ROLES }).notNull(),
    /** The developer's question; null for an answer, whose content is its insight. */
    text: text("text"),
    insightId: text("insight_id").references(() => kbInsights.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("kb_messages_conversation_idx").on(t.conversationId, t.createdAt)],
);

/**
 * Architecture views of each project: the overview (scope "") and the inside of components (scope = the folder).
 * Every view made is kept; the newest of a scope is the one shown. A new one is written only once it has been made,
 * so a failed attempt never loses the last good one.
 */
export const architectureViews = sqliteTable(
  "architecture_views",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** "" for the overview, otherwise the project folder whose inside this is. */
    scope: text("scope").notNull(),
    /** "model": proposed by the configured model and checked; "buddy": drawn by Buddy from the files alone. */
    madeBy: text("made_by", { enum: ["model", "buddy"] }).notNull(),
    createdAt: integer("created_at").notNull(),
    /** Null when Buddy drew it without a model. */
    model: text("model"),
    promptVersion: text("prompt_version"),
    /** What the developer asked for when generating it, if anything. */
    instructions: text("instructions"),
    explanation: text("explanation").notNull(),
    /** JSON: the checked groups, nodes and edges. */
    graph: text("graph").notNull(),
    /** JSON list: what Buddy changed in the model's proposal, in words. */
    adjustments: text("adjustments").notNull(),
    /** JSON: code files and how many are in a component. */
    coverage: text("coverage").notNull(),
    /** JSON: what was sent (counts and switches, never the text) and how long it took; null when nothing was sent. */
    context: text("context"),
    /** JSON: what the code showed that wasn't drawn, to tell later changes from what was left out on purpose. */
    basis: text("basis").notNull(),
  },
  (t) => [index("architecture_views_scope_idx").on(t.projectId, t.scope, t.createdAt)],
);

export type ArchitectureViewRow = typeof architectureViews.$inferSelect;

/** A flow traced through one architecture view: the model's steps, each checked against that view's arrows. */
export const architectureTraces = sqliteTable(
  "architecture_traces",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Deleted with its view: the steps name that view's components. */
    viewId: text("view_id")
      .notNull()
      .references(() => architectureViews.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
    model: text("model").notNull(),
    /** As asked, with anything secret-looking blanked. */
    question: text("question").notNull(),
    /** JSON: the checked steps. */
    steps: text("steps").notNull(),
    /** JSON list: steps left out, in words. */
    dropped: text("dropped").notNull(),
    cannotTell: text("cannot_tell"),
    /** JSON: what was sent (counts only, never the text). */
    context: text("context").notNull(),
  },
  (t) => [index("architecture_traces_view_idx").on(t.viewId, t.createdAt)],
);

export type ArchitectureTraceRow = typeof architectureTraces.$inferSelect;
