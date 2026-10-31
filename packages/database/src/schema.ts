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
    trigger: text("trigger", { enum: ["auto", "manual"] }).notNull(),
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
