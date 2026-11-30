CREATE TABLE `jottings` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`local_time` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`text` text NOT NULL,
	`private` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `jottings_user_date_idx` ON `jottings` (`user_id`,`date`,`occurred_at`);