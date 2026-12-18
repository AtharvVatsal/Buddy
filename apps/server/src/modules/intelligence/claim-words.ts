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

/** Words and numbers as a sentence writes them: "photo.lab", "1.0", "2026", "web-tree-sitter", "9bf5610". */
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

const isHash = (word: string) => /^[0-9a-f]{7,40}$/.test(word) && /\d/.test(word) && /[a-f]/.test(word);

/**
 * A word that names one exact thing — a commit hash, a number or year, a date, a file name — so it is either in the
 * evidence or the claim is wrong about it: unlike other words, it can't be nearly right.
 */
export function isPrecise(word: string): boolean {
  return isHash(word) || /^\d+(?:\.\d+)*$/.test(word) || /^\d{4}-\d{2}-\d{2}$/.test(word) || /^[a-z0-9_-]{2,}\.[a-z]{1,5}$/.test(word);
}

/**
 * The share of a claim's key words that appear in its evidence (1 when it has none to check), and those that don't,
 * as the claim wrote them. A short hash counts as found when the evidence has the full one.
 */
export function wordCoverage(claim: string, evidence: readonly string[], ignore: readonly string[]): { share: number; missing: string[] } {
  const words = keyWords(claim, ignore);
  if (words.length === 0) return { share: 1, missing: [] };
  const found = new Set<string>();
  for (const t of tokens(spellDates(evidence.join("\n")))) {
    found.add(stem(t));
    // "web-tree-sitter" or "photo.lab" in the evidence also mentions its parts
    for (const part of t.split(/[^a-z0-9]+/)) if (part) found.add(stem(part));
    if (/^v\d/.test(t)) found.add(t.slice(1)); // a tag "v1.0" mentions version 1.0
  }
  const hashes = [...found].filter(isHash);
  const missing = words.filter((w) => !found.has(stem(w)) && !(isHash(w) && hashes.some((h) => h.startsWith(w))));
  return { share: 1 - missing.length / words.length, missing };
}

/**
 * "because …", "due to …", "so that …": where a claim states why. "since" followed by a date or a time word is a
 * time, not a reason.
 */
const REASON = new RegExp(
  `\\b(?:because(?:\\s+of)?|due\\s+to|owing\\s+to|so\\s+that|in\\s+order\\s+to|as\\s+a\\s+result\\s+of|motivated\\s+by|driven\\s+by|since(?!\\s+(?:\\d|(?:then|the\\s+(?:start|beginning)|${MONTHS.join("|")}|${[...MONTH_BY_ABBREVIATION.keys()].join("|")})\\b)))\\b`,
  "i",
);

/** The reason a claim states (to the end of its sentence) and how much of it its evidence mentions; null when it states none. */
export function reasonCoverage(claim: string, evidence: readonly string[], ignore: readonly string[]): { share: number; missing: string[] } | null {
  const m = REASON.exec(claim);
  if (!m) return null;
  // to the end of its sentence: a full stop inside "1.2.0" or "format.ts" doesn't end one
  const reason = claim.slice(m.index + m[0].length).split(/[.;!?](?:\s|$)/)[0]!;
  if (keyWords(reason, ignore).length === 0) return null;
  return wordCoverage(reason, evidence, ignore);
}
