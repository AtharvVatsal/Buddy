CREATE TABLE `kb_claim_evidence` (
	`claim_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`ref_type` text NOT NULL,
	`sha` text,
	`path` text,
	`line_start` integer,
	`line_end` integer,
	`blob_sha` text,
	`memory_id` text,
	`session_id` text,
	`ref_name` text,
	`snapshot_id` text,
	`role` text,
	PRIMARY KEY(`claim_id`, `ordinal`),
	FOREIGN KEY (`claim_id`) REFERENCES `kb_claims`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `kb_claims` (
	`id` text PRIMARY KEY NOT NULL,
	`insight_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`text` text NOT NULL,
	`label` text NOT NULL,
	`confidence` text NOT NULL,
	`confidence_reason` text NOT NULL,
	`validation` text NOT NULL,
	`alternative_to` text,
	FOREIGN KEY (`insight_id`) REFERENCES `kb_insights`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_claims_insight_idx` ON `kb_claims` (`insight_id`,`ordinal`);--> statement-breakpoint
CREATE TABLE `kb_commit_files` (
	`project_id` text NOT NULL,
	`sha` text NOT NULL,
	`path` text NOT NULL,
	`change_kind` text NOT NULL,
	`old_path` text,
	`added` integer,
	`removed` integer,
	PRIMARY KEY(`project_id`, `sha`, `path`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_commit_files_path_idx` ON `kb_commit_files` (`project_id`,`path`);--> statement-breakpoint
CREATE TABLE `kb_commit_parents` (
	`project_id` text NOT NULL,
	`child_sha` text NOT NULL,
	`parent_sha` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`project_id`, `child_sha`, `position`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_commit_parents_parent_idx` ON `kb_commit_parents` (`project_id`,`parent_sha`);--> statement-breakpoint
CREATE TABLE `kb_commits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`sha` text NOT NULL,
	`author_identity_id` text,
	`committer_identity_id` text,
	`authored_at` integer NOT NULL,
	`committed_at` integer NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`parent_count` integer NOT NULL,
	`is_merge` integer NOT NULL,
	`reachable` integer DEFAULT true NOT NULL,
	`first_seen_snapshot_id` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_identity_id`) REFERENCES `kb_identities`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`committer_identity_id`) REFERENCES `kb_identities`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`first_seen_snapshot_id`) REFERENCES `kb_snapshots`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kb_commits_project_sha_unique` ON `kb_commits` (`project_id`,`sha`);--> statement-breakpoint
CREATE INDEX `kb_commits_project_time_idx` ON `kb_commits` (`project_id`,`committed_at`);--> statement-breakpoint
CREATE TABLE `kb_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_conversations_project_idx` ON `kb_conversations` (`project_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `kb_docs` (
	`project_id` text NOT NULL,
	`path` text NOT NULL,
	`blob_sha` text NOT NULL,
	`title` text,
	`kind` text NOT NULL,
	`adr_status` text,
	`first_seen_snapshot_id` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`project_id`, `path`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`first_seen_snapshot_id`) REFERENCES `kb_snapshots`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `kb_edges` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`from_type` text NOT NULL,
	`from_id` text NOT NULL,
	`to_type` text NOT NULL,
	`to_id` text NOT NULL,
	`weight` integer,
	`origin` text NOT NULL,
	`insight_id` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`insight_id`) REFERENCES `kb_insights`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kb_edges_unique` ON `kb_edges` (`project_id`,`kind`,`from_type`,`from_id`,`to_type`,`to_id`);--> statement-breakpoint
CREATE INDEX `kb_edges_to_idx` ON `kb_edges` (`project_id`,`to_type`,`to_id`);--> statement-breakpoint
CREATE TABLE `kb_identities` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kb_identities_unique` ON `kb_identities` (`project_id`,`name`,`email`);--> statement-breakpoint
CREATE TABLE `kb_identity_links` (
	`identity_id` text NOT NULL,
	`person_id` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`identity_id`, `person_id`),
	FOREIGN KEY (`identity_id`) REFERENCES `kb_identities`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `kb_people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_identity_links_person_idx` ON `kb_identity_links` (`person_id`);--> statement-breakpoint
CREATE TABLE `kb_insights` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`subject_type` text,
	`subject_id` text,
	`text` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`prompt_version` text NOT NULL,
	`analysis_version` integer NOT NULL,
	`snapshot_id` text,
	`created_at` integer NOT NULL,
	`stale` integer DEFAULT false NOT NULL,
	`stale_reason` text,
	`superseded_by` text,
	`conversation_id` text,
	`review_status` text DEFAULT 'unreviewed' NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`snapshot_id`) REFERENCES `kb_snapshots`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`superseded_by`) REFERENCES `kb_insights`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`conversation_id`) REFERENCES `kb_conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_insights_project_kind_idx` ON `kb_insights` (`project_id`,`kind`);--> statement-breakpoint
CREATE INDEX `kb_insights_conversation_idx` ON `kb_insights` (`conversation_id`);--> statement-breakpoint
CREATE TABLE `kb_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`text` text,
	`insight_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `kb_conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`insight_id`) REFERENCES `kb_insights`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `kb_messages_conversation_idx` ON `kb_messages` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `kb_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`attrs` text DEFAULT '{}' NOT NULL,
	`origin` text NOT NULL,
	`insight_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`insight_id`) REFERENCES `kb_insights`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kb_nodes_key_unique` ON `kb_nodes` (`project_id`,`kind`,`key`);--> statement-breakpoint
CREATE TABLE `kb_people` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`display_name` text NOT NULL,
	`is_bot` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `kb_project_state` (
	`project_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`collection_paused` integer DEFAULT false NOT NULL,
	`enabled_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `kb_ref_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`snapshot_id` text NOT NULL,
	`ref_name` text NOT NULL,
	`kind` text NOT NULL,
	`old_sha` text,
	`new_sha` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`snapshot_id`) REFERENCES `kb_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_ref_events_project_ref_idx` ON `kb_ref_events` (`project_id`,`ref_name`);--> statement-breakpoint
CREATE TABLE `kb_refs` (
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`tip_sha` text NOT NULL,
	`first_seen_snapshot_id` text,
	`last_seen_snapshot_id` text,
	`deleted` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`project_id`, `name`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`first_seen_snapshot_id`) REFERENCES `kb_snapshots`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`last_seen_snapshot_id`) REFERENCES `kb_snapshots`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `kb_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`head` text,
	`refs_digest` text,
	`is_shallow` integer,
	`commits_added` integer DEFAULT 0 NOT NULL,
	`refs_seen` integer DEFAULT 0 NOT NULL,
	`error` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_snapshots_project_idx` ON `kb_snapshots` (`project_id`,`started_at`);