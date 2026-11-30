/**
 * Creates a Worker's generated secrets if they don't exist yet.
 *
 *   node scripts/ensure-secrets.ts apps/tidemark BETTER_AUTH_SECRET=random32 VAPID_PRIVATE_JWK=vapid-jwk RESEND_API_KEY=manual
 *
 * `manual` secrets can't be generated (an API key from another service):
 * a missing one is reported as a CI warning and left alone.
 *
 * Idempotent: a secret that already exists is never read or replaced (Wrangler
 * can't read secrets back anyway), so rotating one is a deliberate manual
 * `wrangler secret put`. A new value is generated in this process and handed
 * to `wrangler secret put` on stdin: it is never printed, written to disk or
 * put on a command line where `ps` could see it.
 *
 * If the Worker doesn't exist yet (first deploy), this prints a notice and
 * exits 0; CI runs it again after `wrangler deploy`, which creates it.
 *
 * Runs with Node's built-in type stripping (Node 22.18+), no build step.
 */

import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";

type Generator = "random32" | "vapid-jwk" | "manual";

const GENERATORS: Record<Exclude<Generator, "manual">, () => string> = {
  // Same as `openssl rand -base64 32`.
  random32: () => randomBytes(32).toString("base64"),
  // A P-256 private key as a one-line JWK, for Web Push (VAPID) signing.
  "vapid-jwk": () => {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    return JSON.stringify(privateKey.export({ format: "jwk" }));
  },
};

function isGenerator(value: string): value is Generator {
  return value === "manual" || value in GENERATORS;
}

function wrangler(cwd: string, args: string[], input?: string) {
  return spawnSync("pnpm", ["exec", "wrangler", ...args], {
    cwd,
    encoding: "utf8",
    ...(input !== undefined ? { input } : {}),
    // Secret values go in on stdin only; output is captured, never echoed raw.
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function existingSecrets(cwd: string): Set<string> | "no-worker" {
  const res = wrangler(cwd, ["secret", "list", "--format", "json"]);
  if (res.status !== 0) {
    const output = `${res.stdout}\n${res.stderr}`;
    if (/does not exist|not found|10007/i.test(output)) return "no-worker";
    throw new Error(`wrangler secret list failed:\n${res.stderr}`);
  }
  // Wrangler may print banner lines before the JSON array.
  const json = res.stdout.slice(res.stdout.indexOf("["));
  const list = JSON.parse(json) as { name: string }[];
  return new Set(list.map((s) => s.name));
}

function main(): void {
  const [cwd, ...specs] = process.argv.slice(2);
  if (!cwd || specs.length === 0) {
    console.error("usage: ensure-secrets.ts <app dir> NAME=generator ...");
    process.exit(2);
  }
  const wanted = specs.map((spec) => {
    const [name, generator] = spec.split("=");
    if (!name || !/^[A-Z][A-Z0-9_]*$/.test(name) || !generator || !isGenerator(generator)) {
      throw new Error(
        `Bad spec "${spec}"; generators: manual, ${Object.keys(GENERATORS).join(", ")}`,
      );
    }
    return { name, generator };
  });

  const existing = existingSecrets(cwd);
  if (existing === "no-worker") {
    console.log(`::notice::${cwd}: Worker not deployed yet; secrets will be created after deploy.`);
    return;
  }
  for (const { name, generator } of wanted) {
    if (existing.has(name)) {
      console.log(`${name}: present`);
      continue;
    }
    if (generator === "manual") {
      console.log(
        `::warning::${cwd}: secret ${name} is not set; set it with \`wrangler secret put ${name}\`.`,
      );
      continue;
    }
    const res = wrangler(cwd, ["secret", "put", name], GENERATORS[generator]());
    if (res.status !== 0) throw new Error(`wrangler secret put ${name} failed:\n${res.stderr}`);
    console.log(`${name}: created`);
  }
}

main();
