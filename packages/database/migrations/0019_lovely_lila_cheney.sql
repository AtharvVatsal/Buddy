CREATE TABLE `architecture_diagrams` (
	`project_id` text PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`created_at` integer NOT NULL,
	`model` text NOT NULL,
	`prompt_version` text NOT NULL,
	`instructions` text,
	`explanation` text NOT NULL,
	`graph` text NOT NULL,
	`adjustments` text NOT NULL,
	`coverage` text NOT NULL,
	`context` text NOT NULL,
	`basis` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
