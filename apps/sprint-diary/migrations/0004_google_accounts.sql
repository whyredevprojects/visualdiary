-- Sign in with Google (central-login plan, M6) on the accounts Worker.
-- Additive: apply before deploying the accounts Worker that writes it.
-- accounts.email is ours (the address Google reported, for the account
-- page). The unique index keeps one Google identity on one user; the only
-- rows before this were password rows, removed by 0002_passwordless.
ALTER TABLE `accounts` ADD `email` text;--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_provider_account_unique` ON `accounts` (`provider_id`,`account_id`);