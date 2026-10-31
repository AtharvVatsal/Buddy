-- Full-text search over memories (SQLite FTS5, external-content).
--
-- The index stores no text of its own: it points at `memories` rows (content='memories') and is kept
-- in step by the triggers below. Because they are triggers, EVERY path that changes a memory updates
-- search — API edits, true deletes, and the cascade delete that happens when a project is removed.
-- A deleted memory therefore cannot be retrieved (product spec §8.3). Verified by tests.
--
-- Tokenizer: porter (stemming: "authenticating" finds "authentication") over unicode61 with
-- diacritics removed. `reason` is NULL-able, so every statement uses coalesce(reason, '') consistently —
-- external-content 'delete' commands must be given exactly the values that were indexed.
CREATE VIRTUAL TABLE `memories_fts` USING fts5(
  title,
  content,
  reason,
  content='memories',
  content_rowid='rowid',
  tokenize='porter unicode61 remove_diacritics 2'
);
--> statement-breakpoint
CREATE TRIGGER `memories_ai` AFTER INSERT ON `memories` BEGIN
  INSERT INTO `memories_fts`(rowid, title, content, reason)
  VALUES (new.rowid, new.title, new.content, coalesce(new.reason, ''));
END;
--> statement-breakpoint
CREATE TRIGGER `memories_ad` AFTER DELETE ON `memories` BEGIN
  INSERT INTO `memories_fts`(`memories_fts`, rowid, title, content, reason)
  VALUES ('delete', old.rowid, old.title, old.content, coalesce(old.reason, ''));
END;
--> statement-breakpoint
-- Only text edits re-index; pinning, archiving etc. do not touch the search index.
CREATE TRIGGER `memories_au` AFTER UPDATE OF title, content, reason ON `memories` BEGIN
  INSERT INTO `memories_fts`(`memories_fts`, rowid, title, content, reason)
  VALUES ('delete', old.rowid, old.title, old.content, coalesce(old.reason, ''));
  INSERT INTO `memories_fts`(rowid, title, content, reason)
  VALUES (new.rowid, new.title, new.content, coalesce(new.reason, ''));
END;
--> statement-breakpoint
INSERT INTO `memories_fts`(`memories_fts`) VALUES ('rebuild');
