CREATE TABLE `architecture_traces` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`view_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`model` text NOT NULL,
	`question` text NOT NULL,
	`steps` text NOT NULL,
	`dropped` text NOT NULL,
	`cannot_tell` text,
	`context` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`view_id`) REFERENCES `architecture_views`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `architecture_traces_view_idx` ON `architecture_traces` (`view_id`,`created_at`);