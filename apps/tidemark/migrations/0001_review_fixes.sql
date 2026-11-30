CREATE TABLE `coach_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `coach_calls_user_created_idx` ON `coach_calls` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `coach_note_sources` (
	`note_id` text NOT NULL,
	`user_id` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	PRIMARY KEY(`note_id`, `source_kind`, `source_id`),
	FOREIGN KEY (`note_id`) REFERENCES `coach_notes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `coach_note_sources_user_source_idx` ON `coach_note_sources` (`user_id`,`source_kind`,`source_id`);--> statement-breakpoint
ALTER TABLE `push_subscriptions` ADD `backoff_until` integer;--> statement-breakpoint
ALTER TABLE `settings` ADD `quiet_reset_at` integer;--> statement-breakpoint
ALTER TABLE `settings` ADD `last_push_test_at` integer;