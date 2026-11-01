CREATE TABLE `context_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`at` integer NOT NULL,
	`agent` text NOT NULL,
	`external_session_id` text,
	`channel` text NOT NULL,
	`note_count` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `context_deliveries_project_at_idx` ON `context_deliveries` (`project_id`,`at`);--> statement-breakpoint
CREATE INDEX `context_deliveries_session_idx` ON `context_deliveries` (`project_id`,`agent`,`external_session_id`);--> statement-breakpoint
CREATE TABLE `context_delivery_notes` (
	`delivery_id` text NOT NULL,
	`memory_id` text NOT NULL,
	PRIMARY KEY(`delivery_id`, `memory_id`),
	FOREIGN KEY (`delivery_id`) REFERENCES `context_deliveries`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`memory_id`) REFERENCES `memories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `context_delivery_notes_memory_idx` ON `context_delivery_notes` (`memory_id`);