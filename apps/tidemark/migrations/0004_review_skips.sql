CREATE TABLE `review_skips` (
	`user_id` text NOT NULL,
	`period_type` text NOT NULL,
	`period_key` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `period_type`, `period_key`),
	CONSTRAINT "review_skips_type_check" CHECK("review_skips"."period_type" in ('week', 'month'))
);
--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `show_weekly_review`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `show_monthly_review`;