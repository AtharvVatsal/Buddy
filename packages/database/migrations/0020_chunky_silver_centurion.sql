CREATE TABLE `architecture_views` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`scope` text NOT NULL,
	`made_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`model` text,
	`prompt_version` text,
	`instructions` text,
	`explanation` text NOT NULL,
	`graph` text NOT NULL,
	`adjustments` text NOT NULL,
	`coverage` text NOT NULL,
	`context` text,
	`basis` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `architecture_views_scope_idx` ON `architecture_views` (`project_id`,`scope`,`created_at`);
--> statement-breakpoint
-- Diagrams made before views existed become the overview of their project.
INSERT INTO `architecture_views` (`id`, `project_id`, `scope`, `made_by`, `created_at`, `model`, `prompt_version`, `instructions`, `explanation`, `graph`, `adjustments`, `coverage`, `context`, `basis`)
SELECT `id`, `project_id`, '', 'model', `created_at`, `model`, `prompt_version`, `instructions`, `explanation`, `graph`, `adjustments`, `coverage`, `context`, `basis` FROM `architecture_diagrams`;
