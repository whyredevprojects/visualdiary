-- Sign-in is passwordless (an emailed link or code). Hand-written data
-- migration; the accounts.password column stays (better-auth's adapter
-- expects it) but every password is removed.
DELETE FROM `accounts` WHERE `provider_id` = 'credential';
--> statement-breakpoint
-- Sessions of accounts whose address was never proven (password sign-ups)
-- end; signing in by link or code proves the address and verifies them.
DELETE FROM `sessions` WHERE `user_id` IN (SELECT `id` FROM `users` WHERE `email_verified` = 0);
--> statement-breakpoint
-- Outstanding password-reset tokens (better-auth's identifier prefix).
DELETE FROM `verifications` WHERE `identifier` LIKE 'reset-password:%';
