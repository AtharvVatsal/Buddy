import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DOC_SUGGESTION_ADR_DIRS, DOC_SUGGESTION_FILES, DOC_SUGGESTION_SOURCE, type ApplyDocSuggestionsResult, type DocSuggestion, type DocSuggestionPreview } from "@buddy/shared";
import { extractCandidates, type DocText } from "./doc-import";
import type { MemoryService } from "./service";

/** Documentation is small; anything bigger is generated or not documentation. */
const MAX_DOC_BYTES = 256 * 1024;
const MAX_RECORDS = 100;
const NOT_A_RECORD = /^(template|readme|index)(\.|-|$)/i;

type Source = DocSuggestionPreview["sources"][number];

/**
 * Reads a fixed list of documentation files inside a project (never a symlink, never outside the root, never
 * written to) and offers their sections as note suggestions. Applying re-reads the files and accepts only keys.
 */
export class DocSuggestionService {
  constructor(
    private readonly memory: Pick<MemoryService, "create" | "similar">,
    private readonly resolveRoot: (projectId: string) => string,
  ) {}

  async preview(projectId: string): Promise<DocSuggestionPreview> {
    const { sources, suggestions } = await this.read(projectId);
    return { sources, suggestions: suggestions.map((s) => ({ ...s, existing: this.existing(projectId, s.title) })) };
  }

  async apply(projectId: string, keys: string[]): Promise<ApplyDocSuggestionsResult> {
    const byKey = new Map((await this.read(projectId)).suggestions.map((s) => [s.key, s]));
    let created = 0;
    let skipped = 0;
    for (const key of new Set(keys)) {
      const s = byKey.get(key);
      if (!s || this.existing(projectId, s.title)) {
        skipped++;
        continue;
      }
      this.memory.create(projectId, { category: s.category, title: s.title, content: s.content, reason: s.reason }, { agent: DOC_SUGGESTION_SOURCE, session: null, verified: false });
      created++;
    }
    return { created, skipped };
  }

  private existing(projectId: string, title: string): { id: string; title: string } | null {
    const hit = this.memory.similar(projectId, { title }).find((m) => m.exact);
    return hit ? { id: hit.memory.id, title: hit.memory.title } : null;
  }

  private async read(projectId: string): Promise<{ sources: Source[]; suggestions: DocSuggestion[] }> {
    const root = this.resolveRoot(projectId);
    const sources: Source[] = [];
    const suggestions: DocSuggestion[] = [];
    const take = (path: string, docs: DocText[], note: string | null, found = true) => {
      const found_ = extractCandidates(docs);
      suggestions.push(...found_);
      sources.push({ path, found, suggestions: found_.length, note });
    };

    for (const rel of DOC_SUGGESTION_FILES) {
      const r = await readDoc(root, rel);
      if (r.kind === "missing") take(rel, [], null, false);
      else if (r.kind === "skipped") take(rel, [], r.note);
      else take(rel, [{ path: rel, text: r.text }], null);
    }

    for (const dirRel of DOC_SUGGESTION_ADR_DIRS) {
      const names = await listRecords(root, dirRel);
      if (names === null) {
        take(dirRel, [], null, false);
        continue;
      }
      const docs: DocText[] = [];
      let skippedFiles = 0;
      for (const name of names.slice(0, MAX_RECORDS)) {
        const r = await readDoc(root, `${dirRel}/${name}`);
        if (r.kind === "ok") docs.push({ path: `${dirRel}/${name}`, text: r.text });
        else skippedFiles++;
      }
      const notes = [names.length > MAX_RECORDS ? `only the first ${MAX_RECORDS} records were read` : null, skippedFiles > 0 ? `${skippedFiles} file(s) skipped (too large or not a plain file)` : null].filter(Boolean);
      take(dirRel, docs, notes.length ? notes.join("; ") : null);
    }
    return { sources, suggestions };
  }
}

type ReadResult = { kind: "ok"; text: string } | { kind: "missing" } | { kind: "skipped"; note: string };

/** lstat first: a symlink (which could point anywhere) or a special file is never opened. */
async function readDoc(root: string, rel: string): Promise<ReadResult> {
  const abs = join(root, ...rel.split("/"));
  let st;
  try {
    st = await lstat(abs);
  } catch {
    return { kind: "missing" };
  }
  if (st.isSymbolicLink()) return { kind: "skipped", note: "it is a symbolic link, which Buddy does not follow" };
  if (!st.isFile()) return { kind: "missing" };
  if (st.size > MAX_DOC_BYTES) return { kind: "skipped", note: `too large to be documentation (over ${MAX_DOC_BYTES / 1024} KB)` };
  try {
    return { kind: "ok", text: await readFile(abs, "utf8") };
  } catch {
    return { kind: "skipped", note: "it could not be read" };
  }
}

async function listRecords(root: string, dirRel: string): Promise<string[] | null> {
  const abs = join(root, ...dirRel.split("/"));
  try {
    const st = await lstat(abs);
    if (!st.isDirectory()) return null;
    return (await readdir(abs)).filter((n) => /\.md$/i.test(n) && !NOT_A_RECORD.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  } catch {
    return null;
  }
}
