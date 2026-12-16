CREATE TABLE `kb_commit_coauthors` (
	`project_id` text NOT NULL,
	`sha` text NOT NULL,
	`identity_id` text NOT NULL,
	PRIMARY KEY(`project_id`, `sha`, `identity_id`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`identity_id`) REFERENCES `kb_identities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `kb_commit_coauthors_identity_idx` ON `kb_commit_coauthors` (`identity_id`);--> statement-breakpoint
CREATE TABLE `kb_merge_conflicts` (
	`project_id` text NOT NULL,
	`sha` text NOT NULL,
	`path` text NOT NULL,
	PRIMARY KEY(`project_id`, `sha`, `path`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
