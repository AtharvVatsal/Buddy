import { createHash } from "node:crypto";
import { MEMORY_CONTENT_MAX, MEMORY_REASON_MAX, MEMORY_TITLE_MAX, type DocSuggestion, type MemoryCategory } from "@buddy/shared";
import { clip } from "../../lib/text";

/**
 * Turns a project's own documentation into note suggestions, by fixed rules — no model. Instruction files
 * (CLAUDE.md, AGENTS.md…) give one suggestion per substantial section; a README gives only its design-type
 * sections; a decision record (ADR) gives one decision. Everything is a *suggestion*: the developer reviews it.
 */

export interface Section {
  level: number;
  heading: string;
  body: string;
}

export interface DocText {
  /** Project-relative path, `/`-separated. */
  path: string;
  text: string;
}

const MIN_BODY_CHARS = 20;
const SKIP_HEADING = /\b(licen[cs]e|table of contents|credits|acknowledg\w*|changelog|screenshots?|badges?|sponsors?)\b|^contents$/i;
const README_KEEP = /\b(architecture|design|how it works|structure|layout|conventions?|decisions?|limitations?|known issues?|security|principles?|philosophy|caveats?|gotchas?)\b/i;
const ADR_DROPPED = /\b(superseded|deprecated|rejected)\b/i;

/** Splits markdown at headings. `#` lines inside fenced code and HTML comments are not headings. */
export function splitSections(markdown: string): Section[] {
  const text = markdown.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const out: Section[] = [];
  let current: Section | null = null;
  let fence: string | null = null;
  const lines: string[] = [];
  const flush = () => {
    if (current) out.push({ ...current, body: lines.join("\n").trim() });
    lines.length = 0;
  };
  for (const line of text.split("\n")) {
    const f = /^\s{0,3}(```|~~~)/.exec(line);
    if (f) fence = fence === null ? f[1]! : fence === f[1] ? null : fence;
    const h = fence === null && !f ? /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (h) {
      flush();
      current = { level: h[1]!.length, heading: plainHeading(h[2]!), body: "" };
    } else if (current) lines.push(line);
  }
  flush();
  return out;
}

function plainHeading(raw: string): string {
  return raw
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links → their text
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A category from the heading's words; "convention" when nothing more specific fits (the developer can change it). */
export function guessCategory(heading: string): MemoryCategory {
  const h = heading.toLowerCase();
  if (/\b(known issues?|gotchas?|pitfalls?|caveats?|troubleshoot\w*|limitations?)\b/.test(h)) return "known_issue";
  if (/\b(debug\w*|lessons?)\b/.test(h)) return "debugging_lesson";
  if (/\b(rules?|never|must|don'?t|do not|forbidden|safety|security|restrictions?|non-negotiable|constraints?)\b/.test(h)) return "restriction";
  if (/\b(decisions?|decided|chose|choose|why)\b/.test(h)) return "decision";
  if (/\b(architecture|structure|layout|design|modules?|how it works|components?)\b/.test(h)) return "architecture";
  return "convention";
}

export function isDecisionRecordPath(path: string): boolean {
  return /(^|\/)(adr|decisions)\/[^/]+\.md$/i.test(path);
}

const keyOf = (...parts: string[]) => createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 16);
const title = (t: string) => clip(t, MEMORY_TITLE_MAX - 1).text;

export function extractCandidates(docs: DocText[]): DocSuggestion[] {
  const out: DocSuggestion[] = [];
  for (const doc of docs) {
    if (isDecisionRecordPath(doc.path)) {
      const c = fromDecisionRecord(doc);
      if (c) out.push(c);
      continue;
    }
    const readme = /(^|\/)readme\.md$/i.test(doc.path);
    const seen = new Map<string, number>();
    for (const s of splitSections(doc.text)) {
      if (s.level === 1 || !s.heading || SKIP_HEADING.test(s.heading)) continue;
      if (readme && !README_KEEP.test(s.heading)) continue;
      if (s.body.replace(/\s/g, "").length < MIN_BODY_CHARS) continue;
      const n = (seen.get(s.heading) ?? 0) + 1; // the same heading twice in one file gets distinct keys
      seen.set(s.heading, n);
      out.push({
        key: keyOf(doc.path, s.heading, String(n)),
        source: doc.path,
        category: guessCategory(s.heading),
        title: title(s.heading),
        content: clip(s.body, MEMORY_CONTENT_MAX - 1).text,
        reason: clip(`Suggested from ${doc.path}, section “${s.heading}”.`, MEMORY_REASON_MAX - 1).text,
      });
    }
  }
  return out;
}

/** A decision record's status: a "## Status" section ("Accepted") or a "Status: accepted" line under the title. */
export function adrStatus(markdown: string): string | null {
  const sections = splitSections(markdown);
  const h1 = sections.find((s) => s.level === 1);
  const text = sections.find((s) => s.level > 1 && /^status$/i.test(s.heading))?.body ?? /^status:\s*(.+)$/im.exec(h1?.body ?? markdown)?.[1] ?? "";
  const line = text.split("\n").map((l) => l.trim()).find(Boolean);
  return line ? line.slice(0, 80) : null;
}

function fromDecisionRecord(doc: DocText): DocSuggestion | null {
  const sections = splitSections(doc.text);
  const h1 = sections.find((s) => s.level === 1);
  const named = (name: RegExp) => sections.find((s) => s.level > 1 && name.test(s.heading));
  if (ADR_DROPPED.test(adrStatus(doc.text) ?? "")) return null;

  const heading = h1?.heading ?? doc.path.split("/").pop()!.replace(/\.md$/i, "");
  const decision = named(/^decision( outcome)?$/i)?.body ?? (h1?.body ?? doc.text).replace(/^status:.*$/im, "").trim();
  if (decision.replace(/\s/g, "").length < MIN_BODY_CHARS / 2) return null;
  const context = named(/^context( and problem statement)?$/i)?.body;
  const from = `Suggested from ${doc.path}.`;
  return {
    key: keyOf(doc.path, "adr"),
    source: doc.path,
    category: "decision",
    title: title(heading),
    content: clip(decision, MEMORY_CONTENT_MAX - 1).text,
    reason: context ? `${clip(context, MEMORY_REASON_MAX - from.length - 10).text} (${from})` : from,
  };
}
