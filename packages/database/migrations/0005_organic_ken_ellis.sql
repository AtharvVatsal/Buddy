CREATE TABLE `analysis_runs` (
	`project_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`phase` text,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`files_total` integer DEFAULT 0 NOT NULL,
	`files_parsed` integer DEFAULT 0 NOT NULL,
	`files_unchanged` integer DEFAULT 0 NOT NULL,
	`files_failed` integer DEFAULT 0 NOT NULL,
	`error` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `file_analysis` (
	`project_id` text NOT NULL,
	`path` text NOT NULL,
	`size` integer NOT NULL,
	`mtime_ms` integer NOT NULL,
	`state` text NOT NULL,
	`analyzed_at` integer NOT NULL,
	PRIMARY KEY(`project_id`, `path`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `file_imports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`from_path` text NOT NULL,
	`specifier` text NOT NULL,
	`kind` text NOT NULL,
	`line` integer NOT NULL,
	`to_path` text,
	`package_name` text,
	`optional` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `file_imports_from_idx` ON `file_imports` (`project_id`,`from_path`);--> statement-breakpoint
CREATE INDEX `file_imports_to_idx` ON `file_imports` (`project_id`,`to_path`);--> statement-breakpoint
CREATE TABLE `file_links` (
	`project_id` text NOT NULL,
	`from_path` text NOT NULL,
	`to_path` text NOT NULL,
	`reason` text NOT NULL,
	PRIMARY KEY(`project_id`, `from_path`, `to_path`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `file_links_to_idx` ON `file_links` (`project_id`,`to_path`);--> statement-breakpoint
CREATE TABLE `file_symbols` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` text NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`line` integer NOT NULL,
	`end_line` integer NOT NULL,
	`exported` integer DEFAULT false NOT NULL,
	`container` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `file_symbols_path_idx` ON `file_symbols` (`project_id`,`path`);--> statement-breakpoint
CREATE INDEX `file_symbols_name_idx` ON `file_symbols` (`project_id`,`name`);