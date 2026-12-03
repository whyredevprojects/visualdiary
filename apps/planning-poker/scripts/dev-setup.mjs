// Runs before `pnpm run dev` / `dev:suite`: the folder `wrangler dev` serves assets from must
// exist, and the Worker needs a .dev.vars. A missing .dev.vars is created from .dev.vars.example.
// An existing one is only ever appended to: variables it lacks (APP_ORIGIN and ACCOUNTS_URL,
// new with central login) are added from the example; nothing in it is changed.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

mkdirSync("dist/planning-poker/browser", { recursive: true });

const example = readFileSync(".dev.vars.example", "utf8");

if (!existsSync(".dev.vars")) {
  writeFileSync(".dev.vars", example, { mode: 0o600 });
  console.log("Created .dev.vars from .dev.vars.example.");
} else {
  const current = readFileSync(".dev.vars", "utf8");
  const has = (name) => new RegExp(`^${name}=`, "m").test(current);
  const missing = example
    .split("\n")
    .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line) && !has(line.slice(0, line.indexOf("="))));
  if (missing.length > 0) {
    const lead = current.endsWith("\n") || current === "" ? "" : "\n";
    appendFileSync(".dev.vars", `${lead}${missing.join("\n")}\n`);
    console.log(`Added to .dev.vars: ${missing.map((l) => l.split("=")[0]).join(", ")}.`);
  }
}
