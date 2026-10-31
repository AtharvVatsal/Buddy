CREATE TABLE `files` (
	`project_id` text NOT NULL,
	`path` text NOT NULL,
	`size` integer NOT NULL,
	`mtime_ms` integer NOT NULL,
	`language` text,
	`kind` text NOT NULL,
	`lines` integer,
	`is_test` integer DEFAULT false NOT NULL,
	`indexed_at` integer NOT NULL,
	PRIMARY KEY(`project_id`, `path`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `files_project_language_idx` ON `files` (`project_id`,`language`);--> statement-breakpoint
CREATE TABLE `index_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`status` text NOT NULL,
	`trigger` text NOT NULL,
	`phase` text,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`files_total` integer,
	`files_processed` integer DEFAULT 0 NOT NULL,
	`files_added` integer DEFAULT 0 NOT NULL,
	`files_updated` integer DEFAULT 0 NOT NULL,
	`files_removed` integer DEFAULT 0 NOT NULL,
	`files_unchanged` integer DEFAULT 0 NOT NULL,
	`excluded_secrets` integer DEFAULT 0 NOT NULL,
	`excluded_other` integer DEFAULT 0 NOT NULL,
	`truncated` integer DEFAULT false NOT NULL,
	`error` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `index_runs_project_started_idx` ON `index_runs` (`project_id`,`started_at`);