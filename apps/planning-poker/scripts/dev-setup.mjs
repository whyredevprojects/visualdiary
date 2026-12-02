// Runs before `pnpm run dev`: the folder `wrangler dev` serves assets from must exist, and
// local sign-in needs a .dev.vars. A missing .dev.vars is created from .dev.vars.example with a
// fresh session-signing secret; an existing one is never touched.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

mkdirSync("dist/planning-poker/browser", { recursive: true });

if (!existsSync(".dev.vars")) {
  const secret = randomBytes(32).toString("base64");
  const vars = readFileSync(".dev.vars.example", "utf8").replace(
    /^BETTER_AUTH_SECRET=.*$/m,
    `BETTER_AUTH_SECRET=${secret}`,
  );
  writeFileSync(".dev.vars", vars, { mode: 0o600 });
  console.log("Created .dev.vars (local session secret; sign-in emails print to the console).");
}
