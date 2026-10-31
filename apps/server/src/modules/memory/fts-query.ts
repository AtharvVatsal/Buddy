const MAX_TOKENS = 12;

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
