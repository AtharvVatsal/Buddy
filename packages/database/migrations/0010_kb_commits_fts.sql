-- Full-text search over commit messages in the Knowledge Base (SQLite FTS5, external-content).
--
-- Same design as `memories_fts` (0003): the index stores no text of its own, it points at `kb_commits` rows and is
-- kept in step by triggers, so every path that changes a commit — ingestion, reconciliation, and the cascade delete
-- when a project is removed — updates search. Keyed on `kb_commits.id`, an INTEGER PRIMARY KEY, because an implicit
-- rowid may change on VACUUM and the index would then point at the wrong commits.
CREATE VIRTUAL TABLE `kb_commits_fts` USING fts5(
  subject,
  body,
  content='kb_commits',
  content_rowid='id',
  tokenize='porter unicode61 remove_diacritics 2'
);
--> statement-breakpoint
CREATE TRIGGER `kb_commits_ai` AFTER INSERT ON `kb_commits` BEGIN
  INSERT INTO `kb_commits_fts`(rowid, subject, body) VALUES (new.id, new.subject, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER `kb_commits_ad` AFTER DELETE ON `kb_commits` BEGIN
  INSERT INTO `kb_commits_fts`(`kb_commits_fts`, rowid, subject, body) VALUES ('delete', old.id, old.subject, old.body);
END;
--> statement-breakpoint
-- Only message edits re-index; marking a commit unreachable does not touch the search index.
CREATE TRIGGER `kb_commits_au` AFTER UPDATE OF subject, body ON `kb_commits` BEGIN
  INSERT INTO `kb_commits_fts`(`kb_commits_fts`, rowid, subject, body) VALUES ('delete', old.id, old.subject, old.body);
  INSERT INTO `kb_commits_fts`(rowid, subject, body) VALUES (new.id, new.subject, new.body);
END;
