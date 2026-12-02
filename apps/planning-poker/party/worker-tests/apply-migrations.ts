import { applyD1Migrations, env } from "cloudflare:test";

// Runs before each test file; applyD1Migrations is idempotent.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS ?? []);
await applyD1Migrations(env.ACCOUNTS_DB, env.TEST_ACCOUNTS_MIGRATIONS ?? []);
