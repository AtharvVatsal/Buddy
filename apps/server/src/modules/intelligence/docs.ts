import { and, eq, inArray } from "drizzle-orm";
import { kbClaimEvidence, kbClaims, kbDocs, kbInsights, type BuddyDb, type KB_DOC_KINDS } from "@buddy/database";
import { DOC_SUGGESTION_ADR_DIRS, type DocText } from "@buddy/shared";
import { AppError } from "../../lib/errors";
import { isSecretPath } from "../indexing/exclusions";
import { adrStatus, isDecisionRecordPath, splitSections } from "../memory/doc-import";
import { listTree, MAX_BLOB_BYTES, readBlobs as gitReadBlobs, readObjects, type GitRead } from "./git-history";

export type DocKind = (typeof KB_DOC_KINDS)[number];

const INSTRUCTION_FILES = new Set(["CLAUDE.md", ".claude/CLAUDE.md", "AGENTS.md", ".github/copilot-instructions.md"]);
export const MAX_DOCS = 1000;

/**
 * Whether a path is documentation, and which kind: the doc-suggestion source list, extended to every markdown file at
 * the root or under `docs/` or `doc/`. Null for anything else.
 */
export function docKind(path: string): DocKind | null {
  // many projects (most Python ones) keep their README in reStructuredText or plain text
  if (/(^|\/)readme(\.rst|\.txt)?$/i.test(path)) return "readme";
  if (!/\.md$/i.test(path)) return null;
  if (INSTRUCTION_FILES.has(path)) return "instructions";
  if (isDecisionRecordPath(path) || DOC_SUGGESTION_ADR_DIRS.some((dir) => path.startsWith(`${dir}/`))) return "adr";
  if (/(^|\/)readme\.md$/i.test(path)) return "readme";
  if (!path.includes("/") || path.startsWith("docs/") || path.startsWith("doc/")) return "other";
  return null;
}

/** The first `# ` heading, else a frontmatter `title:`, else the file name without `.md`; a reStructuredText README's first heading. */
function titleOf(path: string, text: string | undefined): string {
  if (text !== undefined && /\.rst$/i.test(path)) {
    // a title is a line with a line of =, -, ~ or similar under it (and maybe over it)
    const lines = text.split(/\r?\n/);
    for (let i = 0; i + 1 < lines.length; i++) {
      const title = lines[i]!.trim();
      if (title && !/^([=\-~^"'`#*+])\1+$/.test(title) && /^([=\-~^"'`#*+])\1+$/.test(lines[i + 1]!.trim())) return title.slice(0, 200);
    }
  }
  if (text !== undefined && /\.md$/i.test(path)) {
    const h1 = splitSections(text).find((s) => s.level === 1)?.heading;
    if (h1) return h1.slice(0, 200);
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
    const title = front && /^title:\s*["']?(.+?)["']?\s*$/m.exec(front)?.[1];
    if (title) return title.slice(0, 200);
  }
  return path.split("/").pop()!.replace(/\.(md|rst|txt)$/i, "");
}

export interface RegisterDocsOptions {
  clock?: () => number;
  maxDocs?: number;
  readBlobs?: typeof gitReadBlobs;
}

/**
 * Brings `kb_docs` in line with the docs committed at `head`. Only docs whose blob changed are read again; rows for
 * docs no longer in that tree are removed (the registry is derived from HEAD, like the file index). Docs past the
 * limit (alphabetically) are counted, not stored.
 */
export async function registerDocs(
  db: BuddyDb,
  projectId: string,
  root: string,
  head: string,
  snapshotId: string,
  opts: RegisterDocsOptions = {},
): Promise<GitRead<{ added: number; changed: number; removed: number; leftOut: number }>> {
  const tree = await listTree(root, head);
  if (!tree.ok) return tree;
  const candidates = tree.value
    .map((e) => ({ ...e, kind: docKind(e.path) }))
    .filter((e): e is typeof e & { kind: DocKind } => e.kind !== null)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const max = opts.maxDocs ?? MAX_DOCS;
  const kept = candidates.slice(0, max);

  const existing = new Map(db.select().from(kbDocs).where(eq(kbDocs.projectId, projectId)).all().map((d) => [d.path, d]));
  const changed = kept.filter((d) => existing.get(d.path)?.blobSha !== d.blobSha || existing.get(d.path)?.kind !== d.kind);
  const toRead = [...new Set(changed.filter((d) => d.size <= MAX_BLOB_BYTES).map((d) => d.blobSha))];
  const texts = toRead.length > 0 ? await (opts.readBlobs ?? gitReadBlobs)(root, toRead) : { ok: true as const, value: new Map<string, string>() };
  if (!texts.ok) return texts;

  const now = (opts.clock ?? Date.now)();
  const keptPaths = new Set(kept.map((d) => d.path));
  const gone = [...existing.keys()].filter((p) => !keptPaths.has(p));
  db.transaction(() => {
    for (const d of changed) {
      const text = texts.value.get(d.blobSha);
      const row = { blobSha: d.blobSha, kind: d.kind, title: titleOf(d.path, text), adrStatus: d.kind === "adr" && text !== undefined ? adrStatus(text) : null, updatedAt: now };
      db.insert(kbDocs)
        .values({ projectId, path: d.path, firstSeenSnapshotId: snapshotId, ...row })
        .onConflictDoUpdate({ target: [kbDocs.projectId, kbDocs.path], set: row })
        .run();
    }
    for (let i = 0; i < gone.length; i += 500) db.delete(kbDocs).where(and(eq(kbDocs.projectId, projectId), inArray(kbDocs.path, gone.slice(i, i + 500)))).run();
  });
  const added = changed.filter((d) => !existing.has(d.path)).length;
  return { ok: true, value: { added, changed: changed.length - added, removed: gone.length, leftOut: candidates.length - kept.length } };
}

/** The most of a doc's text shown at once; the rest stays in the repository. */
const MAX_DOC_TEXT_CHARS = 200_000;

/**
 * A doc's text at a version Buddy recorded: its current registered version, or one an answer of this project cited
 * (which may since have changed). Anything else, and any secret-looking path, is not found.
 */
export async function readDocAt(db: BuddyDb, projectId: string, root: string, path: string, blobSha: string): Promise<DocText> {
  if (isSecretPath(path)) throw AppError.notFound("No such doc version was recorded for this project");
  const registered = db.select({ blobSha: kbDocs.blobSha }).from(kbDocs).where(and(eq(kbDocs.projectId, projectId), eq(kbDocs.path, path))).get();
  const cited =
    registered?.blobSha === blobSha ||
    !!db
      .select({ claimId: kbClaimEvidence.claimId })
      .from(kbClaimEvidence)
      .innerJoin(kbClaims, eq(kbClaims.id, kbClaimEvidence.claimId))
      .innerJoin(kbInsights, eq(kbInsights.id, kbClaims.insightId))
      .where(and(eq(kbInsights.projectId, projectId), eq(kbClaimEvidence.refType, "doc"), eq(kbClaimEvidence.path, path), eq(kbClaimEvidence.blobSha, blobSha)))
      .get();
  if (!cited) throw AppError.notFound("No such doc version was recorded for this project");
  const read = await readObjects(root, [blobSha]);
  if (!read.ok) throw AppError.internal("Git couldn't read the doc.");
  const text = read.value[0];
  if (text == null) throw AppError.notFound("That version of the doc is no longer in the repository");
  return { path, blobSha, current: registered?.blobSha === blobSha, text: text.slice(0, MAX_DOC_TEXT_CHARS), truncated: text.length > MAX_DOC_TEXT_CHARS };
}
