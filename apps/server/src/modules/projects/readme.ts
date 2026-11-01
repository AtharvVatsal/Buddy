import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { ReadmeDraft } from "@buddy/shared";

const README = /^readme(?:\.(md|markdown|txt|rst))?$/i;
const MAX_READ_BYTES = 256 * 1024;
const MAX_PARAGRAPHS = 2;
const TARGET_CHARS = 600;

/**
 * A starting point for the project description: the opening prose of the README in the project root. Only that one
 * file is read (never through a symlink), and the result is a suggestion — nothing is stored until the developer saves.
 */
export async function readmeDraft(rootPath: string): Promise<ReadmeDraft> {
  let names: string[];
  try {
    names = await readdir(rootPath);
  } catch {
    return { source: null, text: null };
  }
  // README.md first, then other spellings, so a repo with both picks the Markdown one
  const candidates = names.filter((n) => README.test(n)).sort((a, b) => rank(a) - rank(b));
  for (const name of candidates) {
    const text = await readSmallFile(join(rootPath, name));
    if (text === null) continue;
    return { source: name, text: openingProse(text) };
  }
  return { source: null, text: null };
}

const rank = (name: string) => (/\.md$/i.test(name) ? 0 : /\.markdown$/i.test(name) ? 1 : 2);

async function readSmallFile(path: string): Promise<string | null> {
  try {
    const info = await lstat(path);
    if (!info.isFile()) return null; // a symlink or folder named README is not followed
    const handle = await open(path, "r");
    try {
      const buffer = Buffer.alloc(Math.min(info.size, MAX_READ_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return buffer.subarray(0, bytesRead).toString("utf8");
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/**
 * The first one or two prose paragraphs of a README, as plain text: the introduction before the first section
 * heading. Headings, badges, images, quotes, code, tables, lists and HTML are skipped. Null when there is none.
 */
export function openingProse(markdown: string): string | null {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const paragraphs: string[] = [];
  let current: string[] = [];
  let inFence = false;

  const flush = () => {
    if (current.length > 0) paragraphs.push(current.join(" "));
    current = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      flush();
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const setext = trimmed !== "" && /^(=+|-+)$/.test((lines[i + 1] ?? "").trim());
    if (/^#{1,6}\s/.test(trimmed) || setext) {
      flush();
      // the first heading after some prose ends the introduction; headings before it (the title) are skipped
      if (paragraphs.length > 0) break;
      if (setext) i++;
      continue;
    }
    if (trimmed === "") {
      flush();
      if (paragraphs.length >= MAX_PARAGRAPHS) break;
      continue;
    }
    if (isNoise(trimmed)) {
      flush();
      continue;
    }
    current.push(trimmed);
  }
  flush();

  const prose = paragraphs.map(plain).filter((p) => p.length > 0).slice(0, MAX_PARAGRAPHS);
  if (prose.length === 0) return null;
  return clip(prose.join("\n\n"), TARGET_CHARS);
}

/** Lines that are decoration or structure rather than a description. */
function isNoise(line: string): boolean {
  return (
    /^(\[!\[|!\[)/.test(line) || // badges and images
    /^</.test(line) || // HTML
    /^>/.test(line) || // quotes (often status notes)
    /^\|/.test(line) || // tables
    /^([-*+]|\d+[.)])\s/.test(line) || // lists
    /^(-{3,}|\*{3,}|_{3,})$/.test(line) // rules
  );
}

/** Markdown inline syntax to plain text: links keep their label, emphasis and code marks go. */
function plain(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cuts at the last sentence end within `max` characters, or at a word boundary if there is none. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf(".\n"));
  if (sentence > max * 0.5) return head.slice(0, sentence + 1);
  return `${head.slice(0, head.lastIndexOf(" ")).trimEnd()}…`;
}
