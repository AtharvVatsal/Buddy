import { z } from "zod";

/**
 * Code intelligence: what Buddy knows about a project's source after reading it with tree-sitter.
 *
 * Every relationship says where it came from. `detected` = found in the code (an import statement).
 * `inferred` = guessed from names (a test file that looks like it belongs to a source file). Buddy never
 * presents an inferred relationship as a detected one.
 */
export const EDGE_ORIGINS = ["detected", "inferred"] as const;
export const EdgeOriginSchema = z.enum(EDGE_ORIGINS);
export type EdgeOrigin = z.infer<typeof EdgeOriginSchema>;

export const AnalysisStatusSchema = z.object({
  status: z.enum(["running", "completed", "failed"]),
  phase: z.enum(["parsing", "linking"]).nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /** Source files in a supported language. */
  filesTotal: z.number().int().nonnegative(),
  filesParsed: z.number().int().nonnegative(),
  filesUnchanged: z.number().int().nonnegative(),
  filesFailed: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type AnalysisStatus = z.infer<typeof AnalysisStatusSchema>;

export const CodeSummarySchema = z.object({
  /** Null until the first analysis has been started. */
  analysis: AnalysisStatusSchema.nullable(),
  /** Languages Buddy reads (TypeScript, JavaScript, Python), with the number of files analysed in each. */
  languages: z.array(z.object({ language: z.string(), files: z.number().int().nonnegative() })),
  symbols: z.number().int().nonnegative(),
  imports: z.object({
    /** Import statements found. */
    total: z.number().int().nonnegative(),
    /** Resolved to a file in the project. */
    internal: z.number().int().nonnegative(),
    /** Names a package outside the project. */
    external: z.number().int().nonnegative(),
    /** Looks like a project file but no such file exists (or could not be worked out). */
    unresolved: z.number().int().nonnegative(),
  }),
  /** Inferred test↔source links. */
  inferredLinks: z.number().int().nonnegative(),
  externalPackages: z.array(z.object({ name: z.string(), files: z.number().int().nonnegative() })),
  /** Files that could not be read into the graph (too large, unreadable, or with syntax errors). */
  skipped: z.object({ tooLarge: z.number().int().nonnegative(), unreadable: z.number().int().nonnegative(), syntaxErrors: z.number().int().nonnegative() }),
  /** Source files in languages Buddy does not read yet (so absent from the graph). */
  unsupportedCodeFiles: z.number().int().nonnegative(),
});
export type CodeSummary = z.infer<typeof CodeSummarySchema>;

export const SYMBOL_KINDS = ["function", "class", "method", "interface", "type", "enum", "variable", "constant"] as const;
export const SymbolKindSchema = z.enum(SYMBOL_KINDS);
export type SymbolKind = z.infer<typeof SymbolKindSchema>;

export const SymbolSchema = z.object({
  name: z.string(),
  kind: SymbolKindSchema,
  line: z.number().int().positive(),
  endLine: z.number().int().positive(),
  exported: z.boolean(),
  container: z.string().nullable(),
});
export type CodeSymbol = z.infer<typeof SymbolSchema>;

export const SymbolHitSchema = SymbolSchema.extend({ path: z.string() });
export type SymbolHit = z.infer<typeof SymbolHitSchema>;

export const RelatedFileSchema = z.object({
  path: z.string(),
  origin: EdgeOriginSchema,
  /** Why Buddy thinks the files are related, in a sentence. */
  reason: z.string(),
  isTest: z.boolean(),
});
export type RelatedFile = z.infer<typeof RelatedFileSchema>;

export const FileDetailSchema = z.object({
  path: z.string(),
  language: z.string().nullable(),
  lines: z.number().int().nullable(),
  isTest: z.boolean(),
  /** How the file was read: `unsupported` = no grammar for its language. */
  state: z.enum(["parsed", "syntax_errors", "too_large", "unreadable", "unsupported", "not_analyzed"]),
  symbols: z.array(SymbolSchema),
  imports: z.array(
    z.object({
      specifier: z.string(),
      kind: z.enum(["import", "reexport", "require", "dynamic"]),
      line: z.number().int().positive(),
      /** The project file it resolves to. */
      to: z.string().nullable(),
      /** The external package, if it names one. */
      package: z.string().nullable(),
    }),
  ),
  /** Files that import this one (detected), plus inferred test links. */
  usedBy: z.array(RelatedFileSchema),
  /** Inferred test files for this source file, and the source file for this test. */
  relatedTests: z.array(RelatedFileSchema),
});
export type FileDetail = z.infer<typeof FileDetailSchema>;

export const ModuleSchema = z.object({
  name: z.string(),
  files: z.number().int().nonnegative(),
  codeFiles: z.number().int().nonnegative(),
  lines: z.number().int().nonnegative(),
  symbols: z.number().int().nonnegative(),
  testFiles: z.number().int().nonnegative(),
  /** Other modules this one imports from (detected imports only), counted as file-to-file imports. */
  dependsOn: z.array(z.object({ module: z.string(), imports: z.number().int().positive() })),
  usedBy: z.array(z.object({ module: z.string(), imports: z.number().int().positive() })),
  /** External packages most used by this module's files. */
  packages: z.array(z.object({ name: z.string(), files: z.number().int().positive() })),
});
export type CodeModule = z.infer<typeof ModuleSchema>;

export const ModuleMapSchema = z.object({
  modules: z.array(ModuleSchema),
  /** True when the project was too large for the whole map to be returned. */
  truncated: z.boolean(),
});
export type ModuleMap = z.infer<typeof ModuleMapSchema>;

export const FilePathQuerySchema = z.object({ path: z.string().min(1).max(1000) });

/** The indexed files under one folder, in path order. */
export const FOLDER_LISTING_LIMIT = 500;
export const FolderListingSchema = z.object({
  path: z.string(),
  files: z.array(z.object({ path: z.string(), language: z.string().nullable(), lines: z.number().int().nonnegative().nullable(), size: z.number().int().nonnegative(), isTest: z.boolean() })),
  /** Every indexed file under the folder, listed or not. */
  total: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type FolderListing = z.infer<typeof FolderListingSchema>;
export const SymbolSearchQuerySchema = z.object({ q: z.string().min(1).max(100), limit: z.coerce.number().int().min(1).max(100).optional() });
export const SymbolSearchResultSchema = z.object({ symbols: z.array(SymbolHitSchema), truncated: z.boolean() });
export type SymbolSearchResult = z.infer<typeof SymbolSearchResultSchema>;

// ---- change intelligence -------------------------------------------------------------------------

export const CHANGE_STATUSES = ["modified", "added", "deleted", "renamed", "untracked"] as const;

export const ChangedFileSchema = z.object({
  path: z.string(),
  status: z.enum(CHANGE_STATUSES),
  /** Lines added / removed according to git; null when git doesn't say (binary, untracked, renamed). */
  added: z.number().int().nonnegative().nullable(),
  removed: z.number().int().nonnegative().nullable(),
  language: z.string().nullable(),
  isTest: z.boolean(),
  /** Whether the file is in the code graph; false means its dependents could not be worked out. */
  analyzed: z.boolean(),
  /** Files that import this one directly. */
  directDependents: z.number().int().nonnegative(),
});
export type ChangedFile = z.infer<typeof ChangedFileSchema>;

export const AffectedFileSchema = z.object({
  path: z.string(),
  /** 1 = imports a changed file directly; 2+ = through other files. */
  distance: z.number().int().positive(),
  /** The changed file this one is reached from (the nearest one). */
  via: z.string(),
  isTest: z.boolean(),
});
export type AffectedFile = z.infer<typeof AffectedFileSchema>;

export const RiskFactorSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** Points this factor adds to the 0–100 attention score. */
  points: z.number().int().nonnegative(),
  /** The most it could ever add. */
  max: z.number().int().positive(),
  /** The evidence behind it: file names, counts. Always present when points > 0. */
  evidence: z.array(z.string()),
});
export type RiskFactor = z.infer<typeof RiskFactorSchema>;

export const RiskAssessmentSchema = z.object({
  score: z.number().int().min(0).max(100),
  level: z.enum(["low", "moderate", "high"]),
  factors: z.array(RiskFactorSchema),
  /** Things Buddy could not assess, so the score may understate the risk. */
  uncertainty: z.array(z.string()),
  /** Always shown with the score. */
  note: z.string(),
});
export type RiskAssessment = z.infer<typeof RiskAssessmentSchema>;

/** Note categories that state how the project should be; a change to their files deserves a second look. */
export const DECISION_CATEGORIES = ["restriction", "decision", "architecture", "convention"] as const;

export const DecisionCheckSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.enum(DECISION_CATEGORIES),
  /** Outdated notes are still listed (the developer marked them, but they may still matter), labelled. */
  status: z.enum(["active", "outdated"]),
  verified: z.boolean(),
  /** The start of the note, so the reader can compare without opening it. */
  excerpt: z.string(),
  /** Changed files this note is about. */
  paths: z.array(z.string()),
  /** The subset of `paths` that the change deletes. */
  deletedPaths: z.array(z.string()),
});
export type DecisionCheck = z.infer<typeof DecisionCheckSchema>;

export const ChangeAnalysisSchema = z.object({
  /** False when the project is not a git repository: there is no way to know what changed. */
  isGitRepo: z.boolean(),
  /** The analysis the impact is based on; null if the code has never been analysed. */
  analysisCompletedAt: z.iso.datetime().nullable(),
  changed: z.array(ChangedFileSchema),
  /** True when more files changed than are listed. */
  changedTruncated: z.boolean(),
  affected: z.array(AffectedFileSchema),
  affectedTruncated: z.boolean(),
  /** Tests that import a changed or affected file (detected) or whose name matches one (inferred). */
  relatedTests: z.array(RelatedFileSchema.extend({ forFile: z.string() })),
  /** Memories linked to the changed files, as a reminder of decisions and lessons. */
  memories: z.array(z.object({ id: z.string(), title: z.string(), category: z.string(), verified: z.boolean(), path: z.string() })),
  /**
   * Decisions, restrictions, architecture notes and conventions about files this change touches — one entry per
   * note. Buddy cannot tell whether the change agrees with a note, only that it touches what the note is about.
   */
  decisionChecks: z.array(DecisionCheckSchema),
  /** What recorded agent sessions show about tests since the change. */
  testEvidence: z.object({
    /** The newest modification time among the changed files, if known. */
    changedAt: z.iso.datetime().nullable(),
    /** A command that looked like a test run was observed after that time. */
    testRunObserved: z.boolean(),
    /** Result of the latest such run: null = not reported (Codex) or none. */
    lastResult: z.enum(["passed", "failed", "not_reported"]).nullable(),
    lastAt: z.iso.datetime().nullable(),
  }),
  /** Earlier recorded problems in the same files. */
  history: z.object({ failedToolCalls: z.number().int().nonnegative(), sessions: z.number().int().nonnegative(), files: z.array(z.string()) }),
  risk: RiskAssessmentSchema.nullable(),
});
export type ChangeAnalysis = z.infer<typeof ChangeAnalysisSchema>;

export const ImpactQuerySchema = z.object({ paths: z.array(z.string().min(1).max(1000)).max(200).optional() });
