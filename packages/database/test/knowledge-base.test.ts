import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type DatabaseHandle } from "../src/connection";

// The project knowledge base: three layers of `kb_` tables, all owned by a project.
const KB_TABLES = [
  // evidence
  "kb_snapshots",
  "kb_people",
  "kb_identities",
  "kb_identity_links",
  "kb_commits",
  "kb_commit_parents",
  "kb_commit_files",
  "kb_commit_coauthors",
  "kb_merge_conflicts",
  "kb_refs",
  "kb_ref_events",
  "kb_docs",
  // graph
  "kb_nodes",
  "kb_edges",
  // intelligence
  "kb_conversations",
  "kb_messages",
  "kb_insights",
  "kb_claims",
  "kb_claim_evidence",
  // switches
  "kb_project_state",
];

let handle: DatabaseHandle;
afterEach(() => handle?.close());

/** The raw SQLite connection behind the handle, for SQL the tests need to write directly. */
function sql(h: DatabaseHandle) {
  return (h.db as unknown as { $client: import("better-sqlite3").Database }).$client;
}

function count(h: DatabaseHandle, table: string, where = ""): number {
  return (sql(h).prepare(`select count(*) as n from ${table} ${where}`).get() as { n: number }).n;
}

/** One project with a row in every Knowledge Base table, linked the way ingestion and reasoning will link them. */
function fillProject(h: DatabaseHandle, id: string) {
  const s = sql(h);
  s.exec(`
    insert into projects (id, name, root_path, created_at, updated_at) values ('${id}', '${id}', '/work/${id}', 1, 1);
    insert into kb_project_state (project_id, enabled, collection_paused, enabled_at, updated_at) values ('${id}', 1, 0, 1, 1);
    insert into kb_snapshots (id, project_id, status, started_at) values ('${id}-snap', '${id}', 'completed', 1);
    insert into kb_people (id, project_id, display_name, is_bot, created_at) values ('${id}-person', '${id}', 'Ada', 0, 1);
    insert into kb_identities (id, project_id, name, email) values ('${id}-ident', '${id}', 'Ada', 'ada@example.com');
    insert into kb_identity_links (identity_id, person_id, source, created_at) values ('${id}-ident', '${id}-person', 'mailmap', 1);
    insert into kb_commits (project_id, sha, author_identity_id, committer_identity_id, authored_at, committed_at, subject, body, parent_count, is_merge, reachable, first_seen_snapshot_id)
      values ('${id}', 'c1', '${id}-ident', '${id}-ident', 1, 1, 'Add orders', '', 0, 0, 1, '${id}-snap');
    insert into kb_commit_parents (project_id, child_sha, parent_sha, position) values ('${id}', 'c2', 'c1', 0);
    insert into kb_commit_files (project_id, sha, path, change_kind, old_path, added, removed) values ('${id}', 'c1', 'src/orders.ts', 'A', null, 10, 0);
    insert into kb_commit_coauthors (project_id, sha, identity_id) values ('${id}', 'c1', '${id}-ident');
    insert into kb_merge_conflicts (project_id, sha, path) values ('${id}', 'c1', 'src/orders.ts');
    insert into kb_refs (project_id, name, kind, tip_sha, first_seen_snapshot_id, last_seen_snapshot_id, deleted) values ('${id}', 'refs/heads/main', 'branch', 'c1', '${id}-snap', '${id}-snap', 0);
    insert into kb_ref_events (project_id, snapshot_id, ref_name, kind, old_sha, new_sha, at) values ('${id}', '${id}-snap', 'refs/heads/main', 'created', null, 'c1', 1);
    insert into kb_docs (project_id, path, blob_sha, title, kind, adr_status, first_seen_snapshot_id, updated_at) values ('${id}', 'docs/adr/0001.md', 'b1', 'Use PostgreSQL', 'adr', 'accepted', '${id}-snap', 1);
    insert into kb_nodes (id, project_id, kind, key, attrs, origin, insight_id, created_at, updated_at) values ('${id}-node', '${id}', 'milestone', 'c1..c1', '{}', 'observed', null, 1, 1);
    insert into kb_edges (project_id, kind, from_type, from_id, to_type, to_id, weight, origin, insight_id) values ('${id}', 'part_of', 'commit', 'c1', 'node', '${id}-node', null, 'observed', null);
    insert into kb_conversations (id, project_id, title, created_at, updated_at) values ('${id}-conv', '${id}', 'History', 1, 1);
    insert into kb_insights (id, project_id, kind, subject_type, subject_id, text, provider, model, prompt_version, analysis_version, snapshot_id, created_at, stale, stale_reason, superseded_by, conversation_id, review_status)
      values ('${id}-summary', '${id}', 'project_summary', null, null, 'An order system.', 'openai-compatible', 'llama', 'v1', 1, '${id}-snap', 1, 0, null, null, null, 'unreviewed');
    insert into kb_insights (id, project_id, kind, subject_type, subject_id, text, provider, model, prompt_version, analysis_version, snapshot_id, created_at, stale, stale_reason, superseded_by, conversation_id, review_status)
      values ('${id}-answer', '${id}', 'answer', null, null, 'Orders came first.', 'openai-compatible', 'llama', 'v1', 1, '${id}-snap', 1, 0, null, null, '${id}-conv', 'unreviewed');
    insert into kb_messages (id, conversation_id, role, text, insight_id, created_at) values ('${id}-q', '${id}-conv', 'user', 'What came first?', null, 1);
    insert into kb_messages (id, conversation_id, role, text, insight_id, created_at) values ('${id}-a', '${id}-conv', 'assistant', null, '${id}-answer', 2);
    insert into kb_claims (id, insight_id, ordinal, text, label, confidence, confidence_reason, validation, alternative_to) values ('${id}-claim-s', '${id}-summary', 0, 'It manages orders.', 'observed', 'high', 'The first commit adds orders.', 'valid', null);
    insert into kb_claims (id, insight_id, ordinal, text, label, confidence, confidence_reason, validation, alternative_to) values ('${id}-claim-a', '${id}-answer', 0, 'Orders came first.', 'observed', 'high', 'Oldest commit.', 'valid', null);
    insert into kb_claim_evidence (claim_id, ordinal, ref_type, sha, path, line_start, line_end, blob_sha, memory_id, session_id, ref_name, snapshot_id, role) values ('${id}-claim-s', 0, 'commit', 'c1', null, null, null, null, null, null, null, null, 'introduces');
    insert into kb_claim_evidence (claim_id, ordinal, ref_type, sha, path, line_start, line_end, blob_sha, memory_id, session_id, ref_name, snapshot_id, role) values ('${id}-claim-a', 0, 'commit', 'c1', null, null, null, null, null, null, null, null, 'oldest');
  `);
}

describe("the Knowledge Base tables", () => {
  it("exist after migrating a new database", () => {
    handle = openDatabase(":memory:");
    const names = (sql(handle).prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]).map((r) => r.name);
    for (const t of KB_TABLES) expect(names, t).toContain(t);
  });

  it("find a file's renames by its old name through an index, not by reading the whole history", () => {
    // notes look up where their missing files went on every read; on a history of 50,000 commits a scan took ~300 ms
    handle = openDatabase(":memory:");
    const plan = (sql(handle).prepare("explain query plan select path from kb_commit_files where project_id = ? and change_kind = 'R' and old_path in (?, ?)").all("p", "a", "b") as { detail: string }[]).map((r) => r.detail).join(" | ");
    expect(plan).toMatch(/USING (COVERING )?INDEX \w*old_path/);
  });

  it("are all removed with their project, and leave other projects alone", () => {
    handle = openDatabase(":memory:");
    fillProject(handle, "p1");
    fillProject(handle, "p2");
    for (const t of KB_TABLES) expect(count(handle, t), t).toBeGreaterThan(0);

    sql(handle).exec("delete from projects where id = 'p1'");

    const left = (t: string) =>
      t === "kb_messages"
        ? count(handle, t, "where conversation_id like 'p1-%'")
        : t === "kb_claims"
          ? count(handle, t, "where id like 'p1-%'")
          : t === "kb_claim_evidence"
            ? count(handle, t, "where claim_id like 'p1-%'")
            : t === "kb_identity_links"
              ? count(handle, t, "where identity_id like 'p1-%'")
              : count(handle, t, "where project_id = 'p1'");
    for (const t of KB_TABLES) expect(left(t), t).toBe(0);
    expect(count(handle, "kb_commits", "where project_id = 'p2'")).toBe(1);
    expect(count(handle, "kb_claim_evidence", "where claim_id like 'p2-%'")).toBe(2);
  });

  it("deleting a conversation removes its messages and answers, but not the project's own knowledge", () => {
    handle = openDatabase(":memory:");
    fillProject(handle, "p1");

    sql(handle).exec("delete from kb_conversations where id = 'p1-conv'");

    expect(count(handle, "kb_messages")).toBe(0);
    expect(count(handle, "kb_insights", "where id = 'p1-answer'")).toBe(0);
    expect(count(handle, "kb_claims", "where id = 'p1-claim-a'")).toBe(0);
    expect(count(handle, "kb_claim_evidence", "where claim_id = 'p1-claim-a'")).toBe(0);
    // shared project knowledge stays
    expect(count(handle, "kb_insights", "where id = 'p1-summary'")).toBe(1);
    expect(count(handle, "kb_claim_evidence", "where claim_id = 'p1-claim-s'")).toBe(1);
    expect(count(handle, "kb_commits")).toBe(1);
  });

  it("keeps one commit per sha in a project, but the same sha may exist in two projects", () => {
    handle = openDatabase(":memory:");
    fillProject(handle, "p1");
    fillProject(handle, "p2");
    expect(() =>
      sql(handle).exec(`insert into kb_commits (project_id, sha, authored_at, committed_at, subject, body, parent_count, is_merge, reachable) values ('p1', 'c1', 1, 1, 'again', '', 0, 0, 1)`),
    ).toThrow(/UNIQUE/);
  });
});

describe("searching commit messages", () => {
  const search = (h: DatabaseHandle, q: string) =>
    (sql(h).prepare("select c.sha from kb_commits_fts f join kb_commits c on c.id = f.rowid where kb_commits_fts match ? order by c.sha").all(q) as { sha: string }[]).map((r) => r.sha);
  const addCommit = (h: DatabaseHandle, project: string, sha: string, subject: string, body = "") =>
    sql(h)
      .prepare("insert into kb_commits (project_id, sha, authored_at, committed_at, subject, body, parent_count, is_merge, reachable) values (?, ?, 1, 1, ?, ?, 1, 0, 1)")
      .run(project, sha, subject, body);

  it("runs on a SQLite build with FTS5", () => {
    handle = openDatabase(":memory:");
    const options = (sql(handle).prepare("pragma compile_options").all() as { compile_options: string }[]).map((r) => r.compile_options);
    expect(options).toContain("ENABLE_FTS5");
  });

  it("finds commits by words in their subject or body, with stemming", () => {
    handle = openDatabase(":memory:");
    fillProject(handle, "p1");
    addCommit(handle, "p1", "c2", "Switch sessions to cookies", "Authenticating with tokens leaked into logs.");
    addCommit(handle, "p1", "c3", "Tidy the README");
    expect(search(handle, "cookie")).toEqual(["c2"]);
    expect(search(handle, "authentication")).toEqual(["c2"]);
    expect(search(handle, "orders")).toEqual(["c1"]);
  });

  it("follows edits and deletions, including a removed project's commits", () => {
    handle = openDatabase(":memory:");
    fillProject(handle, "p1");
    fillProject(handle, "p2");
    addCommit(handle, "p1", "c2", "Switch sessions to cookies");
    sql(handle).exec("update kb_commits set subject = 'Switch sessions to tokens' where sha = 'c2'");
    expect(search(handle, "cookies")).toEqual([]);
    expect(search(handle, "tokens")).toEqual(["c2"]);

    sql(handle).exec("delete from kb_commits where sha = 'c2'");
    expect(search(handle, "tokens")).toEqual([]);

    sql(handle).exec("delete from projects where id = 'p1'");
    expect(search(handle, "orders")).toEqual(["c1"]); // only p2's commit is left
    expect((sql(handle).prepare("select count(*) as n from kb_commits_fts").get() as { n: number }).n).toBe(1);
  });
});
