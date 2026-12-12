/** Shortens text to at most `cap` characters (plus "…"), preferring a line, sentence or word boundary. */
export function clip(text: string, cap: number): { text: string; truncated: boolean } {
  if (text.length <= cap) return { text, truncated: false };
  const cut = text.slice(0, cap);
  const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". "), cut.lastIndexOf(" "));
  return { text: `${(lastBreak > cap * 0.6 ? cut.slice(0, lastBreak) : cut).trimEnd()}…`, truncated: true };
}
