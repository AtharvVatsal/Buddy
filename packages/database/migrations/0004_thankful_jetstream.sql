CREATE TABLE `session_events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` text NOT NULL,
	`session_id` text NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`source` text,
	`tool_name` text,
	`tool_kind` text,
	`ok` integer,
	`interrupted` integer DEFAULT false NOT NULL,
	`duration_ms` integer,
	`path` text,
	`sensitive` integer DEFAULT false NOT NULL,
	`command_category` text,
	`exit_code` integer,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_events_uid_unique` ON `session_events` (`uid`);--> statement-breakpoint
CREATE INDEX `session_events_session_at_idx` ON `session_events` (`session_id`,`at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`agent` text NOT NULL,
	`external_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`last_event_at` integer NOT NULL,
	`end_reason` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_agent_external_unique` ON `sessions` (`project_id`,`agent`,`external_id`);--> statement-breakpoint
CREATE INDEX `sessions_project_started_idx` ON `sessions` (`project_id`,`started_at`);