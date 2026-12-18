/**
 * Whether a claim's words appear in the evidence it cites. A rough check, not understanding: it catches a claim
 * whose evidence doesn't mention what it says (a made-up reason, a wrong date), which a citation alone can't.
 */

/** Words that carry no claim of their own, and words every answer about a project's history uses. */
const COMMON = new Set(
  `a an the and or but nor of to in on at by for with from into onto over under as is are was were be been being am it its it's this that
  these those there their theirs they them he she his her hers we our ours you your yours i me my not no can could would should may might
  must will shall do does did done doing has have had having which who whom whose what when where why how than then so such also only
  just more most less least many much some any each every all both either neither very about after before during while since until up
  down out off again further once here other others same own via per use uses used using like including include includes included new
  first last one two several various if because though although whether yet still already now even ever never always often around
  across along among within without upon make makes made making
  project projects commit commits evidence repository repo codebase milestone milestones candidate candidates readme documentation doc
  docs explicitly stated states state mention mentions mentioned show shows shown indicate indicates indicated suggest suggests
  suggested based according describe describes described appear appears appeared seem seems seemed likely possibly probably clearly`
    .split(/\s+/)
    .filter(Boolean),
);

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_BY_ABBREVIATION = new Map(MONTHS.map((m) => [m.slice(0, 3), m]));
MONTH_BY_ABBREVIATION.set("sept", "september");

/** Words and numbers as a sentence writes them: "keeper.raw", "1.0", "2026", "web-tree-sitter", "9bf5610". */
const TOKEN = /[a-z0-9][a-z0-9_.+-]*[a-z0-9]|[a-z0-9]/g;

function tokens(text: string): string[] {
  const plain = text
    .toLowerCase()
    .replace(/\be\d{1,2}\b/g, " ") // the evidence ids the model was given (E1…E99), not codes such as E231
    .replace(/(\d),(?=\d{3}\b)/g, "$1"); // 53,292 → 53292
  return (plain.match(TOKEN) ?? []).map((t) => t.replace(/\.+$/, "")).map((t) => MONTH_BY_ABBREVIATION.get(t.replace(/\.$/, "")) ?? t);
}

/** A plain stemmer: enough to match "changes", "changed" and "change", "copies" and "copy", or "chosen" and "chose". */
function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  let w = word;
  if (w.endsWith("ies") && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  const before = w;
  if (w.endsWith("en") && w.length >= 5 && !w.endsWith("een")) w = w.slice(0, -2); // chosen, written, taken
  else if (w.endsWith("ing") && w.length >= 6) w = w.slice(0, -3);
  else if (w.endsWith("ed") && w.length >= 5) w = w.slice(0, -2);
  if (w !== before && w.length >= 4 && /([^aeiouylsz])\1$/.test(w)) w = w.slice(0, -1); // stopped → stopp → stop; added stays add
  if (w.endsWith("e") && w.length > 3) w = w.slice(0, -1);
  return w;
}

function ignored(names: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const name of names) {
    for (const t of tokens(name)) {
      out.add(t);
      for (const part of t.split(/[^a-z0-9]+/)) if (part) out.add(part);
    }
  }
  return out;
}

/** The claim's words that carry meaning, as written (lower-cased), each once. `ignore`: the project's own names. */
export function keyWords(text: string, ignore: readonly string[]): string[] {
  const skip = ignored(ignore);
  const out: string[] = [];
  for (const t of tokens(text)) {
    if (COMMON.has(t) || skip.has(t) || (t.length < 3 && !/^\d/.test(t)) || out.includes(t)) continue;
    out.push(t);
  }
  return out;
}

/** An ISO date as the words a sentence would use: "2026-10-31" also reads as "2026 october 31". */
function spellDates(text: string): string {
  return text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (all, y: string, m: string, d: string) => `${all} ${y} ${MONTHS[Number(m) - 1] ?? ""} ${Number(d)}`);
}

/**
 * The share of a claim's key words that appear in its evidence (1 when it has none to check), and those that don't,
 * as the claim wrote them.
 */
export function wordCoverage(claim: string, evidence: readonly string[], ignore: readonly string[]): { share: number; missing: string[] } {
  const words = keyWords(claim, ignore);
  if (words.length === 0) return { share: 1, missing: [] };
  const found = new Set<string>();
  for (const t of tokens(spellDates(evidence.join("\n")))) {
    found.add(stem(t));
    // "web-tree-sitter" or "keeper.raw" in the evidence also mentions its parts
    for (const part of t.split(/[^a-z0-9]+/)) if (part) found.add(stem(part));
    if (/^v\d/.test(t)) found.add(t.slice(1)); // a tag "v1.0" mentions version 1.0
  }
  const missing = words.filter((w) => !found.has(stem(w)));
  return { share: 1 - missing.length / words.length, missing };
}
