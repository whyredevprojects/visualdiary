CREATE TABLE `coach_credentials` (
	`user_id` text PRIMARY KEY NOT NULL,
	`ciphertext` text,
	`iv` text,
	`key_version` integer,
	`key_hint` text,
	`enabled` integer NOT NULL,
	`tier` text NOT NULL,
	`tp_morning` integer NOT NULL,
	`tp_evening` integer NOT NULL,
	`tp_weekly` integer NOT NULL,
	`tp_monthly` integer NOT NULL,
	`profile` text DEFAULT '' NOT NULL,
	`paused_reason` text,
	`last_validated_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `coach_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`touchpoint` text NOT NULL,
	`target_kind` text NOT NULL,
	`target_key` text NOT NULL,
	`target_date` text NOT NULL,
	`prompt_version` text NOT NULL,
	`model` text NOT NULL,
	`input_hash` text NOT NULL,
	`status` text NOT NULL,
	`output` text,
	`sent_text` text NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`experiment_ids` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `coach_notes_user_target_hash_idx` ON `coach_notes` (`user_id`,`target_key`,`input_hash`);--> statement-breakpoint
CREATE INDEX `coach_notes_user_date_idx` ON `coach_notes` (`user_id`,`target_date`);--> statement-breakpoint
CREATE INDEX `coach_notes_user_created_idx` ON `coach_notes` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `coach_usage` (
	`user_id` text NOT NULL,
	`month` text NOT NULL,
	`calls` integer NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cost_micros` integer NOT NULL,
	PRIMARY KEY(`user_id`, `month`)
);
--> statement-breakpoint
CREATE TABLE `entries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`type` text NOT NULL,
	`form` text,
	`went_well` text NOT NULL,
	`didnt_go` text NOT NULL,
	`do_differently` text NOT NULL,
	`intention_outcome` text,
	`feel` integer,
	`status` text NOT NULL,
	`backfilled` integer NOT NULL,
	`private` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`completed_at` integer,
	CONSTRAINT "entries_type_check" CHECK("entries"."type" in ('morning', 'evening')),
	CONSTRAINT "entries_status_check" CHECK("entries"."status" in ('draft', 'done')),
	CONSTRAINT "entries_feel_check" CHECK("entries"."feel" is null or "entries"."feel" between 1 and 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entries_user_date_type_idx` ON `entries` (`user_id`,`date`,`type`);--> statement-breakpoint
CREATE TABLE `experiment_checkins` (
	`experiment_id` text NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`outcome` text NOT NULL,
	`evidence` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`experiment_id`, `date`),
	FOREIGN KEY (`experiment_id`) REFERENCES `experiments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `experiment_checkins_user_idx` ON `experiment_checkins` (`user_id`);--> statement-breakpoint
CREATE TABLE `experiments` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`plan` text NOT NULL,
	`why` text NOT NULL,
	`status` text NOT NULL,
	`source_note_id` text,
	`review_after_days` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`closed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `experiments_source_note_id_unique` ON `experiments` (`source_note_id`);--> statement-breakpoint
CREATE INDEX `experiments_user_idx` ON `experiments` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `memories` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`period_key` text NOT NULL,
	`text` text NOT NULL,
	`stale` integer NOT NULL,
	`edited_by_user` integer NOT NULL,
	`headline` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memories_user_period_idx` ON `memories` (`user_id`,`kind`,`period_key`);--> statement-breakpoint
CREATE TABLE `nudge_log` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`target_key` text NOT NULL,
	`channel` text DEFAULT 'push' NOT NULL,
	`sent_at` integer NOT NULL,
	`delivered` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `nudge_log_user_kind_target_idx` ON `nudge_log` (`user_id`,`kind`,`target_key`);--> statement-breakpoint
CREATE INDEX `nudge_log_user_sent_idx` ON `nudge_log` (`user_id`,`sent_at`);--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`label` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_success_at` integer,
	`failure_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_unique` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `push_subscriptions_user_idx` ON `push_subscriptions` (`user_id`);--> statement-breakpoint
CREATE TABLE `reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`period_type` text NOT NULL,
	`period_key` text NOT NULL,
	`answers` text NOT NULL,
	`status` text NOT NULL,
	`private` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`completed_at` integer,
	CONSTRAINT "reviews_type_check" CHECK("reviews"."period_type" in ('week', 'month'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reviews_user_period_idx` ON `reviews` (`user_id`,`period_type`,`period_key`);--> statement-breakpoint
CREATE TABLE `safety_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`level` text NOT NULL,
	`touchpoint` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `safety_events_user_date_idx` ON `safety_events` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`time_zone` text NOT NULL,
	`working_days` text NOT NULL,
	`morning_enabled` integer NOT NULL,
	`morning_time` text NOT NULL,
	`evening_enabled` integer NOT NULL,
	`evening_time` text NOT NULL,
	`weekly_enabled` integer NOT NULL,
	`weekly_time` text NOT NULL,
	`monthly_enabled` integer NOT NULL,
	`monthly_time` text NOT NULL,
	`follow_up_enabled` integer NOT NULL,
	`quiet_start` text NOT NULL,
	`quiet_end` text NOT NULL,
	`paused_until` text,
	`auto_paused` integer NOT NULL,
	`last_active_at` integer,
	`onboarded_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `talk_to_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`note_id` text,
	`who` text NOT NULL,
	`theme_key` text,
	`shown_at` integer NOT NULL,
	`response` text,
	`responded_at` integer
);
--> statement-breakpoint
CREATE INDEX `talk_to_user_shown_idx` ON `talk_to_suggestions` (`user_id`,`shown_at`);--> statement-breakpoint
CREATE INDEX `talk_to_note_idx` ON `talk_to_suggestions` (`note_id`);--> statement-breakpoint
CREATE TABLE `themes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`label` text NOT NULL,
	`kind` text NOT NULL,
	`within_control` text NOT NULL,
	`count` integer NOT NULL,
	`first_seen` text NOT NULL,
	`last_seen` text NOT NULL,
	`dates` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `themes_user_key_idx` ON `themes` (`user_id`,`key`);