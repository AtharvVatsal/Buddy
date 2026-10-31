CREATE TABLE `memories` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`category` text NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`reason` text,
	`status` text DEFAULT 'active' NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`verified` integer DEFAULT true NOT NULL,
	`source_agent` text,
	`source_session` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `memories_project_status_idx` ON `memories` (`project_id`,`status`);--> statement-breakpoint
CREATE INDEX `memories_project_updated_idx` ON `memories` (`project_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `memory_files` (
	`memory_id` text NOT NULL,
	`path` text NOT NULL,
	PRIMARY KEY(`memory_id`, `path`),
	FOREIGN KEY (`memory_id`) REFERENCES `memories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `memory_files_path_idx` ON `memory_files` (`path`);