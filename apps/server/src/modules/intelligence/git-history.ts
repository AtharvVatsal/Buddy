import type { KB_CHANGE_KINDS, KB_REF_KINDS } from "@buddy/database";
import { runGit, runGitRaw, type GitResult } from "../git/run-git";

/**
 * Read-only access to a repository's history for the project knowledge base. Only `for-each-ref`, `rev-list`, `log`,
 * `merge-base` and `rev-parse` run, through `runGit` (no shell, no optional locks). Nothing here fetches or writes.
 * Output is NUL-separated wherever Git allows it, so paths and messages with spaces, tabs or unicode parse safely.
 */

export type GitRead<T> = { ok: true; value: T } | { ok: false; reason: "git_missing" | "not_a_repo" | "failed" | "timeout"; detail: string };

export interface HistoryRef {
  name: string;
  kind: (typeof KB_REF_KINDS)[number];
  /** The commit it points at (annotated tags are peeled to their commit). */
  tip: string;
}

export interface HistoryPerson {
  /** As Git recorded it. */
  name: string;
  email: string;
  /** After the repository's .mailmap (the same as recorded when there is no entry). */
  mappedName: string;
  mappedEmail: string;
}

export interface HistoryFile {
  path: string;
  changeKind: (typeof KB_CHANGE_KINDS)[number];
  /** The previous path of a rename or copy. */
  oldPath: string | null;
  /** Null for binary files. */
  added: number | null;
  removed: number | null;
}

export interface HistoryCommit {
  sha: string;
  /** Empty for a root commit, and for a shallow clone's boundary commits. */
  parents: string[];
  author: HistoryPerson;
  committer: HistoryPerson;
  authoredAt: number;
  committedAt: number;
  subject: string;
  body: string;
  coauthors: { name: string; email: string }[];
  /** Empty for merges: Git shows no diff for them by default, and Buddy doesn't invent one. */
  files: HistoryFile[];
}

const LIST_TIMEOUT_MS = 60_000;
const LIST_MAX_BUFFER = 64 * 1024 * 1024; // ~1.5 million commit ids
const BATCH_TIMEOUT_MS = 60_000;
const BATCH_MAX_BUFFER = 32 * 1024 * 1024;

function fail<T>(r: Extract<GitResult, { ok: false }>): GitRead<T> {
  // a refused command is Buddy's own mistake, reported as a failure with the refusal as its detail
  return { ok: false, reason: r.reason === "refused" ? "failed" : r.reason, detail: r.stderr.trim().slice(0, 500) };
}

/** Local branches, remote-tracking branches and tags. Symbolic refs such as `origin/HEAD` are left out. */
export async function listRefs(root: string): Promise<GitRead<HistoryRef[]>> {
  const r = await runGit(root, ["for-each-ref", "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(symref)", "refs/heads", "refs/remotes", "refs/tags"], LIST_TIMEOUT_MS, LIST_MAX_BUFFER);
  if (!r.ok) return fail(r);
  const refs: HistoryRef[] = [];
  for (const line of r.stdout.split("\n")) {
    if (!line) continue;
    const [name = "", object = "", peeled = "", symref = ""] = line.split("\0");
    if (symref) continue;
    const kind = name.startsWith("refs/heads/") ? "branch" : name.startsWith("refs/remotes/") ? "remote_branch" : "tag";
    refs.push({ name, kind, tip: peeled || object });
  }
  return { ok: true, value: refs };
}

/**
 * Every commit reachable from a branch, remote-tracking branch or tag — not the stash, notes or other refs. Commits no
 * ref reaches (already before Buddy first looked) can't be found this way.
 */
export async function listReachable(root: string): Promise<GitRead<string[]>> {
  const r = await runGit(root, ["rev-list", "--branches", "--remotes", "--tags"], LIST_TIMEOUT_MS, LIST_MAX_BUFFER);
  if (!r.ok) return fail(r);
  return { ok: true, value: r.stdout.split("\n").filter(Boolean) };
}

export async function isAncestor(root: string, ancestor: string, descendant: string): Promise<GitRead<boolean>> {
  const r = await runGit(root, ["merge-base", "--is-ancestor", ancestor, descendant]);
  if (r.ok) return { ok: true, value: true };
  if (r.reason === "failed" && r.code === 1) return { ok: true, value: false };
  return fail(r);
}

const CONVENTIONAL_DEFAULTS = ["main", "master", "trunk", "develop"];

/**
 * The branch the project's main line of development lives on, as a full ref name: `origin/HEAD`'s branch (the local
 * one when it exists), else main / master / trunk / develop, else the checked-out branch; null when none applies
 * (e.g. a detached HEAD in a repository with none of those names).
 */
export async function defaultBranch(root: string, refs: readonly HistoryRef[]): Promise<GitRead<string | null>> {
  const names = new Set(refs.map((r) => r.name));
  const symref = async (name: string): Promise<GitRead<string | null>> => {
    const r = await runGit(root, ["symbolic-ref", "-q", name]);
    if (r.ok) return { ok: true, value: r.stdout.trim() };
    if (r.reason === "failed" && r.code === 1) return { ok: true, value: null };
    return fail(r);
  };
  const remoteHead = await symref("refs/remotes/origin/HEAD");
  if (!remoteHead.ok) return remoteHead;
  if (remoteHead.value) {
    const local = `refs/heads/${remoteHead.value.replace(/^refs\/remotes\/origin\//, "")}`;
    if (names.has(local)) return { ok: true, value: local };
    if (names.has(remoteHead.value)) return { ok: true, value: remoteHead.value };
  }
  for (const n of CONVENTIONAL_DEFAULTS) if (names.has(`refs/heads/${n}`)) return { ok: true, value: `refs/heads/${n}` };
  const head = await symref("HEAD");
  if (!head.ok) return head;
  return { ok: true, value: head.value && names.has(head.value) ? head.value : null };
}

/** The commit HEAD points at, or null in a repository with no commits yet. */
export async function headCommit(root: string): Promise<GitRead<string | null>> {
  const r = await runGit(root, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
  if (r.ok) return { ok: true, value: r.stdout.trim() };
  if (r.reason === "failed" && r.code === 1) return { ok: true, value: null };
  return fail(r);
}

export async function isShallow(root: string): Promise<GitRead<boolean>> {
  const r = await runGit(root, ["rev-parse", "--is-shallow-repository"]);
  if (!r.ok) return fail(r);
  return { ok: true, value: r.stdout.trim() === "true" };
}

// One commit = a record mark, then these NUL-separated fields, then its raw and numstat file entries.
const FIELDS = ["%H", "%P", "%an", "%ae", "%aN", "%aE", "%at", "%cn", "%ce", "%cN", "%cE", "%ct", "%s", "%b"];
const LOG_FORMAT = `%x1e${FIELDS.join("%x00")}`;

/**
 * Reads the given commits (a few hundred at a time keeps the command line and the output bounded). If the output is
 * too large, the batch is split; a single commit whose file list is still too large is read without its files.
 */
export async function readCommits(root: string, shas: readonly string[], maxBuffer = BATCH_MAX_BUFFER): Promise<GitRead<HistoryCommit[]>> {
  if (shas.length === 0) return { ok: true, value: [] };
  const r = await runGit(root, ["log", "--no-walk=unsorted", "-z", "--raw", "--numstat", "-M", `--format=${LOG_FORMAT}`, ...shas], BATCH_TIMEOUT_MS, maxBuffer);
  if (r?.ok) return { ok: true, value: parseCommitLog(r.stdout) };
  if (!r.tooLarge) return fail(r); // a real error: never hide it by reading less
  if (shas.length > 1) {
    const half = Math.ceil(shas.length / 2);
    const [a, b] = await Promise.all([readCommits(root, shas.slice(0, half), maxBuffer), readCommits(root, shas.slice(half), maxBuffer)]);
    if (!a.ok) return a;
    if (!b.ok) return b;
    return { ok: true, value: [...a.value, ...b.value] };
  }
  const bare = await runGit(root, ["log", "--no-walk", "-z", `--format=${LOG_FORMAT}`, shas[0]!], BATCH_TIMEOUT_MS);
  if (!bare.ok) return fail(bare);
  return { ok: true, value: parseCommitLog(bare.stdout) };
}

const CO_AUTHOR = /^co-authored-by:\s*(.+?)\s*<([^<>\s]+)>\s*$/gim;

function toKind(status: string): HistoryFile["changeKind"] {
  const letter = status[0];
  return letter === "A" || letter === "M" || letter === "D" || letter === "R" || letter === "C" || letter === "T" ? letter : "M";
}

/** Parses `git log -z --raw --numstat --format=LOG_FORMAT` output. Exported for tests. */
export function parseCommitLog(output: string): HistoryCommit[] {
  const tokens = output.split("\0");
  const commits: HistoryCommit[] = [];
  let i = 0;
  while (i < tokens.length) {
    const start = tokens[i]!.replace(/^\n+/, "");
    if (!start.startsWith("\u001e")) {
      i++;
      continue;
    }
    const f = [start.slice(1), ...tokens.slice(i + 1, i + FIELDS.length)];
    i += FIELDS.length;
    const [sha = "", parents = "", an = "", ae = "", aN = "", aE = "", at = "0", cn = "", ce = "", cN = "", cE = "", ct = "0", subject = "", body = ""] = f;
    const trimmedBody = body.replace(/\s+$/, "");
    const files = new Map<string, HistoryFile>();
    const fileFor = (path: string) => {
      let file = files.get(path);
      if (!file) files.set(path, (file = { path, changeKind: "M", oldPath: null, added: null, removed: null }));
      return file;
    };

    // file entries until the next commit's record mark
    while (i < tokens.length) {
      const t = tokens[i]!.replace(/^\n+/, "");
      if (t.startsWith("\u001e")) break;
      i++;
      if (t === "") continue;
      if (t.startsWith(":")) {
        const status = t.slice(t.lastIndexOf(" ") + 1);
        const kind = toKind(status);
        if (kind === "R" || kind === "C") {
          const oldPath = tokens[i++] ?? "";
          const file = fileFor(tokens[i++] ?? "");
          file.changeKind = kind;
          file.oldPath = oldPath;
        } else {
          fileFor(tokens[i++] ?? "").changeKind = kind;
        }
        continue;
      }
      const numstat = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(t);
      if (numstat) {
        let path = numstat[3]!;
        if (path === "") {
          i++; // the rename's old path; the raw entry already recorded it
          path = tokens[i++] ?? "";
        }
        const file = fileFor(path);
        file.added = numstat[1] === "-" ? null : Number(numstat[1]);
        file.removed = numstat[2] === "-" ? null : Number(numstat[2]);
      }
    }

    commits.push({
      sha,
      parents: parents ? parents.split(" ") : [],
      author: { name: an, email: ae, mappedName: aN, mappedEmail: aE },
      committer: { name: cn, email: ce, mappedName: cN, mappedEmail: cE },
      authoredAt: Number(at) * 1000,
      committedAt: Number(ct) * 1000,
      subject,
      body: trimmedBody,
      coauthors: [...trimmedBody.matchAll(CO_AUTHOR)].map((m) => ({ name: m[1]!, email: m[2]! })),
      files: [...files.values()],
    });
  }
  return commits;
}

/** `--remerge-diff` arrived in Git 2.36. Takes `git version` output. */
export function supportsRemergeDiff(versionOutput: string): boolean {
  const m = /git version (\d+)\.(\d+)/.exec(versionOutput);
  if (!m) return false;
  const major = Number(m[1]);
  return major > 2 || (major === 2 && Number(m[2]) >= 36);
}

export async function gitVersion(root: string): Promise<GitRead<string>> {
  const r = await runGit(root, ["version"]);
  return r.ok ? { ok: true, value: r.stdout.trim() } : fail(r);
}

/**
 * The files each merge had to resolve: Git re-does the merge (`--remerge-diff`, Git 2.36+) and compares it with the
 * recorded result. The objects that re-merge needs go to a temporary folder under the object store that Git deletes
 * afterwards; no ref, index or working-tree file changes, and a repository Git can't write to just fails the read. Files edited by hand during the
 * merge differ too, so only those Git reports a conflict for count. Paths come from the NUL-separated name list;
 * the patch only says which of them conflicted. A merge whose output is too large even on its own is left out of
 * the result, i.e. stays unchecked.
 */
export async function readMergeConflicts(root: string, merges: readonly string[], maxBuffer = BATCH_MAX_BUFFER): Promise<GitRead<Map<string, string[]>>> {
  const out = new Map<string, string[]>();
  if (merges.length === 0) return { ok: true, value: out };
  const common = ["-c", "core.quotePath=false", "log", "--no-walk=unsorted", "--remerge-diff", "--format=%x1e%H"];
  const names = await runGit(root, [...common, "-z", "--name-only", ...merges], BATCH_TIMEOUT_MS, maxBuffer);
  const patch = names.ok ? await runGit(root, [...common, ...merges], BATCH_TIMEOUT_MS, maxBuffer) : names;
  if (!patch.ok || !names.ok) {
    const failed = !names.ok ? names : (patch as Extract<GitResult, { ok: false }>);
    if (!failed.tooLarge) return fail(failed);
    if (merges.length === 1) return { ok: true, value: out };
    const half = Math.ceil(merges.length / 2);
    for (const part of [merges.slice(0, half), merges.slice(half)]) {
      const r = await readMergeConflicts(root, part, maxBuffer);
      if (!r.ok) return r;
      for (const [sha, paths] of r.value) out.set(sha, paths);
    }
    return { ok: true, value: out };
  }

  const changed = new Map<string, string[]>();
  for (const chunk of names.stdout.split("\u001e").slice(1)) {
    const [sha = "", ...paths] = chunk.split("\0").map((t) => t.replace(/^\n+/, ""));
    changed.set(sha, paths.filter(Boolean));
  }
  for (const chunk of patch.stdout.split("\u001e").slice(1)) {
    const lines = chunk.split("\n");
    const sha = lines[0]!.trim();
    const conflictHeaders: string[] = [];
    let header = "";
    for (const line of lines) {
      if (line.startsWith("diff --git ")) header = line;
      else if (line.startsWith("remerge CONFLICT") && header) conflictHeaders.push(header);
    }
    const paths = changed.get(sha) ?? [];
    out.set(
      sha,
      paths.filter((p) => conflictHeaders.some((h) => h === `diff --git a/${p} b/${p}` || h.endsWith(` b/${p}`) || h.startsWith(`diff --git a/${p} b/`))),
    );
  }
  return { ok: true, value: out };
}

export interface TreeEntry {
  path: string;
  blobSha: string;
  /** In bytes. */
  size: number;
}

/** Every file (blob) in a commit's tree, with its blob sha and size. Submodules and symlinks' targets aren't files here. */
export async function listTree(root: string, commit: string): Promise<GitRead<TreeEntry[]>> {
  const r = await runGit(root, ["ls-tree", "-r", "-z", "-l", "--full-tree", commit], LIST_TIMEOUT_MS, LIST_MAX_BUFFER);
  if (!r.ok) return fail(r);
  const entries: TreeEntry[] = [];
  for (const record of r.stdout.split("\0")) {
    const m = /^\d+ blob ([0-9a-f]+)\s+(\d+)\t(.+)$/s.exec(record);
    if (m) entries.push({ blobSha: m[1]!, size: Number(m[2]), path: m[3]! });
  }
  return { ok: true, value: entries };
}

export const MAX_BLOB_BYTES = 256 * 1024;
const BLOB_BATCH = 100; // 100 × 256 KB stays within the output limit
const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * The text of each requested object (`cat-file --batch`), in request order: a blob sha, or `<commit>:<path>` for a
 * file as it was in a commit. Null for an object that is missing, not a blob, larger than 256 KB or not UTF-8 text.
 */
export async function readObjects(root: string, specs: readonly string[]): Promise<GitRead<(string | null)[]>> {
  const out: (string | null)[] = [];
  for (let i = 0; i < specs.length; i += BLOB_BATCH) {
    const batch = specs.slice(i, i + BLOB_BATCH);
    const r = await runGitRaw(root, ["cat-file", "--batch"], batch.map((s) => `${s}\n`).join(""), BATCH_TIMEOUT_MS, BATCH_MAX_BUFFER);
    if (!r.ok) return fail(r);
    const buf = r.stdout;
    let at = 0;
    for (let k = 0; k < batch.length; k++) {
      const eol = buf.indexOf(0x0a, at);
      if (eol < 0) {
        out.push(null);
        continue;
      }
      const header = buf.subarray(at, eol).toString("utf8");
      at = eol + 1;
      // "<sha> <type> <size>" for an object, "<request> missing" (or "ambiguous") otherwise
      const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header);
      if (!m) {
        out.push(null);
        continue;
      }
      const size = Number(m[2]);
      const content = buf.subarray(at, at + size);
      at += size + 1; // the content is followed by a newline
      if (m[1] !== "blob" || size > MAX_BLOB_BYTES) {
        out.push(null);
        continue;
      }
      try {
        out.push(utf8.decode(content));
      } catch {
        out.push(null); // not UTF-8 text
      }
    }
  }
  return { ok: true, value: out };
}

/** The text of the given blobs, by sha; blobs `readObjects` gives null for are left out. */
export async function readBlobs(root: string, shas: readonly string[]): Promise<GitRead<Map<string, string>>> {
  const r = await readObjects(root, shas);
  if (!r.ok) return r;
  const out = new Map<string, string>();
  r.value.forEach((text, i) => {
    if (text !== null) out.set(shas[i]!, text);
  });
  return { ok: true, value: out };
}
