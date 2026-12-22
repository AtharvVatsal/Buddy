import type { MemoryCategory, MemoryStatus } from "@buddy/shared";

export interface CategoryMeta {
  label: string;
  /** The chapter heading in the handbook. */
  chapter: string;
  /** One line explaining what belongs here (shown in the form). */
  hint: string;
  /** CSS colour for the category dot. Always paired with the text label. */
  color: string;
  titlePlaceholder: string;
  contentPlaceholder: string;
}

export const CATEGORY_META: Record<MemoryCategory, CategoryMeta> = {
  architecture: {
    label: "Architecture",
    chapter: "Architecture",
    hint: "How the system is put together.",
    color: "var(--color-chart-1)",
    titlePlaceholder: "Backend follows a service–controller structure",
    contentPlaceholder: "Controllers only parse requests; all logic lives in services.",
  },
  decision: {
    label: "Decision",
    chapter: "Decisions",
    hint: "A choice that was made, and why.",
    color: "var(--color-chart-2)",
    titlePlaceholder: "Use PostgreSQL, not MongoDB",
    contentPlaceholder: "We need relational constraints and transactions. Don't introduce MongoDB.",
  },
  convention: {
    label: "Convention",
    chapter: "Conventions",
    hint: "A rule the project follows.",
    color: "var(--color-chart-3)",
    titlePlaceholder: "All API errors use one response shape",
    contentPlaceholder: 'Errors are { "error": { "code", "message" } } with a matching HTTP status.',
  },
  debugging_lesson: {
    label: "Debugging lesson",
    chapter: "Debugging lessons",
    hint: "A bug, and what fixed it.",
    color: "var(--color-chart-4)",
    titlePlaceholder: "401s came from header normalisation",
    contentPlaceholder: "The proxy lower-cased Authorization; the middleware compared case-sensitively.",
  },
  known_issue: {
    label: "Known issue",
    chapter: "Known issues",
    hint: "A problem that is still open.",
    color: "var(--color-chart-5)",
    titlePlaceholder: "Image uploads time out over 10 MB",
    contentPlaceholder: "Happens on the staging proxy only. Workaround: upload in chunks.",
  },
  restriction: {
    label: "Restriction",
    chapter: "Restrictions",
    hint: "Something agents must not change without approval.",
    color: "var(--color-danger)",
    titlePlaceholder: "Don't replace the JWT authentication",
    contentPlaceholder: "Other services depend on its token format. Ask before touching src/auth.",
  },
};

export const CATEGORY_ORDER = Object.keys(CATEGORY_META) as MemoryCategory[];

export const STATUS_LABEL: Record<MemoryStatus, string> = {
  active: "Active",
  outdated: "Outdated",
  archived: "Archived",
};

/** Starting points offered on the empty Memory page. */
export const STARTERS: { category: MemoryCategory; title: string; text: string }[] = [
  { category: "decision", title: "A decision and why you made it", text: "Which database, framework or approach you chose, and what you ruled out." },
  { category: "convention", title: "A rule every change should follow", text: "Naming, error handling, folder layout, how tests are written." },
  { category: "restriction", title: "Something agents must not change", text: "Code or behaviour that needs your approval before it is touched." },
];

/** Turns the "related files" textarea into a list: one path per line (commas also work). */
export function parseRelatedFiles(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
