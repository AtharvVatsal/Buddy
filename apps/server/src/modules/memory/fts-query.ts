const MAX_TOKENS = 12;
const MAX_TASK_TERMS = 10;

/** Splits free text into lower-case word tokens (letters and digits, any script). */
export function tokenize(text: string): string[] {
  return (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, MAX_TOKENS);
}

/**
 * Turns what a person typed into a safe FTS5 MATCH expression.
 *
 * Raw user input must never reach MATCH: `AND`, a lone quote, `-word`, `(`, `col:x` and friends are
 * FTS syntax and make SQLite throw. Every token is therefore emitted as a quoted string (a literal),
 * all tokens are required (implicit AND), and — when `prefixLast` — the last one matches as a prefix
 * so search works while typing ("auth" finds "authentication").
 *
 * Returns null when the text contains no searchable word.
 */
export function toMatchQuery(text: string, { prefixLast = true }: { prefixLast?: boolean } = {}): string | null {
  const tokens = tokenize(text);
  if (tokens.length === 0) return null;
  return tokens.map((t, i) => (prefixLast && i === tokens.length - 1 ? `"${t}"*` : `"${t}"`)).join(" ");
}

/**
 * Words that say nothing about *what* a task is about. Includes everyday task verbs ("add", "implement",
 * "refactor"…) because they are in almost every request and would match unrelated memories.
 */
const STOPWORDS = new Set(
  (
    "a about above after again all also an and any are as at be because been before being below between both but by can could did do does doing down during each " +
    "few for from further had has have having he her here hers him his how i if in into is it its just me more most my no nor not now of off on once only or other our out over " +
    "own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who " +
    "whom why will with would you your " +
    "add implement create make update change refactor write build new please need needs want help work working code project app application feature function " +
    "get set use used using let lets should must like etc via per"
  ).split(" "),
);

/**
 * A safe FTS5 expression for a *task description*: significant words only, any of which may match
 * (ranking by bm25 decides relevance), short words as prefixes ("auth" → "authentication").
 * Also returns the terms so the caller can explain *why* something matched.
 */
export function toTaskQuery(text: string): { match: string; terms: string[] } | null {
  const all = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms: string[] = [];
  for (const word of all.slice(0, 80)) {
    if (word.length < 2 || STOPWORDS.has(word) || /^\d+$/.test(word) || terms.includes(word)) continue;
    terms.push(word);
    if (terms.length >= MAX_TASK_TERMS) break;
  }
  if (terms.length === 0) return null;
  const match = terms.map((t) => (t.length >= 3 && t.length <= 5 ? `"${t}"*` : `"${t}"`)).join(" OR ");
  return { match, terms };
}
