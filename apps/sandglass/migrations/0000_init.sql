CREATE TABLE `absences` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`work_day_id` text NOT NULL,
	`kind` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer,
	`tag_id` text,
	`note` text,
	`allowance_id` text,
	`source` text NOT NULL,
	`edited` integer NOT NULL,
	`original_start_at` integer,
	`original_end_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`work_day_id`) REFERENCES `work_days`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "absences_order_ck" CHECK("absences"."end_at" IS NULL OR "absences"."end_at" >= "absences"."start_at")
);
--> statement-breakpoint
CREATE INDEX `absences_day_idx` ON `absences` (`user_id`,`work_day_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `absences_user_tag_idx` ON `absences` (`user_id`,`tag_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `absences_user_open_uq` ON `absences` (`user_id`) WHERE "absences"."end_at" IS NULL;--> statement-breakpoint
CREATE TABLE `allowances` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`minutes` integer NOT NULL,
	`uses_per_day` integer NOT NULL,
	`weekdays` text NOT NULL,
	`tag_id` text,
	`builtin` text,
	`sort_order` integer NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "allowances_minutes_ck" CHECK("allowances"."minutes" >= 0 AND "allowances"."uses_per_day" >= 0)
);
--> statement-breakpoint
CREATE INDEX `allowances_user_idx` ON `allowances` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `allowances_user_builtin_uq` ON `allowances` (`user_id`,`builtin`);--> statement-breakpoint
CREATE TABLE `day_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`type` text NOT NULL,
	`target_minutes` integer,
	`credited_minutes` integer NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `day_overrides_user_date_uq` ON `day_overrides` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `milestones` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `key`)
);
--> statement-breakpoint
CREATE TABLE `pay_period_submissions` (
	`user_id` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`submitted_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `period_start`)
);
--> statement-breakpoint
CREATE TABLE `punch_log` (
	`user_id` text NOT NULL,
	`client_id` text NOT NULL,
	`action` text NOT NULL,
	`device_at` integer NOT NULL,
	`received_at` integer NOT NULL,
	`work_date` text,
	`effect` text NOT NULL,
	`undone_at` integer,
	PRIMARY KEY(`user_id`, `client_id`)
);
--> statement-breakpoint
CREATE INDEX `punch_log_user_received_idx` ON `punch_log` (`user_id`,`received_at`);--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`label` text NOT NULL,
	`failure_count` integer DEFAULT 0 NOT NULL,
	`backoff_until` integer,
	`last_success_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_uq` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `push_subscriptions_user_idx` ON `push_subscriptions` (`user_id`);--> statement-breakpoint
CREATE TABLE `reminder_log` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `key`)
);
--> statement-breakpoint
CREATE TABLE `reminder_state` (
	`user_id` text PRIMARY KEY NOT NULL,
	`next_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reminder_state_next_idx` ON `reminder_state` (`next_at`);--> statement-breakpoint
CREATE TABLE `segments` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`work_day_id` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer,
	`start_zone` text NOT NULL,
	`end_zone` text,
	`source` text NOT NULL,
	`edited` integer NOT NULL,
	`original_start_at` integer,
	`original_end_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`work_day_id`) REFERENCES `work_days`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "segments_order_ck" CHECK("segments"."end_at" IS NULL OR "segments"."end_at" >= "segments"."start_at")
);
--> statement-breakpoint
CREATE INDEX `segments_day_idx` ON `segments` (`user_id`,`work_day_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `segments_user_start_idx` ON `segments` (`user_id`,`start_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `segments_user_open_uq` ON `segments` (`user_id`) WHERE "segments"."end_at" IS NULL;--> statement-breakpoint
CREATE TABLE `settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`time_zone` text NOT NULL,
	`week_starts_on` integer NOT NULL,
	`rollover_hour` integer NOT NULL,
	`max_session_minutes` integer NOT NULL,
	`schedule` text NOT NULL,
	`pay_period_kind` text NOT NULL,
	`pay_period_anchor` text NOT NULL,
	`payday_offset_days` integer NOT NULL,
	`ask_reason_when_early` integer NOT NULL,
	`hours_format` text NOT NULL,
	`decimal_places` integer NOT NULL,
	`clock_format` text NOT NULL,
	`rounding` integer NOT NULL,
	`countdown_seconds` integer NOT NULL,
	`show_even_time` integer NOT NULL,
	`celebrations` integer NOT NULL,
	`reminders` text NOT NULL,
	`quiet_start` text NOT NULL,
	`quiet_end` text NOT NULL,
	`paused_until` text,
	`tracking_since` text NOT NULL,
	`last_active_at` integer,
	`last_push_test_at` integer,
	`onboarded_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`icon` text NOT NULL,
	`builtin` text,
	`sort_order` integer NOT NULL,
	`archived_at` integer,
	`merged_into` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tags_user_idx` ON `tags` (`user_id`,`sort_order`);--> statement-breakpoint
CREATE UNIQUE INDEX `tags_user_builtin_uq` ON `tags` (`user_id`,`builtin`);--> statement-breakpoint
CREATE TABLE `work_days` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`time_zone` text NOT NULL,
	`target_minutes` integer NOT NULL,
	`allowances` text NOT NULL,
	`closed_at` integer,
	`shortfall_tag_id` text,
	`shortfall_note` text,
	`manual` integer NOT NULL,
	`celebrated_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`shortfall_tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_days_user_date_uq` ON `work_days` (`user_id`,`date`);