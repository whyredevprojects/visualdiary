import { defineConfig } from "drizzle-kit";

// Only used to *generate* SQL migrations from the schema. Migrations are
// applied by Wrangler (`pnpm db:migrate:local` / `pnpm db:migrate:remote`).
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/worker/db/schema.ts",
  out: "./migrations",
});
