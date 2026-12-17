ALTER TABLE `kb_insights` ADD `cannot_tell` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `kb_insights` ADD `dropped` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `kb_insights` ADD `context` text;