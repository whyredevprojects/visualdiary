// Copies the Font Awesome Free SVGs the app uses into public/icons/fa (served from our own
// origin; main.ts points <wa-icon> there with setIconPath). Without it, Web Awesome fetches each
// icon from Font Awesome's CDN at runtime, and an icon that fails to load leaves a blank gap.
//
// The names come from the templates themselves: every `<wa-icon … name="…">` under src/, in the
// variant it asks for (`variant="regular"`, otherwise solid). A name that isn't in Font Awesome
// Free in that variant fails this script, so it fails the build.
// Runs before build, dev and start; the output is git-ignored.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const svgs = join(dirname(require.resolve("@fortawesome/fontawesome-free/package.json")), "svgs");
const dest = join(root, "public/icons/fa");
const VARIANTS = new Set(["solid", "regular"]);

/** @param {string} dir @returns {string[]} */
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|html)$/.test(entry.name) && !entry.name.endsWith(".spec.ts") ? [path] : [];
  });
}

const names = new Set();
const problems = [];
for (const file of sourceFiles(join(root, "src"))) {
  for (const [tag] of readFileSync(file, "utf8").matchAll(/<wa-icon\b[^>]*>/g)) {
    const name = /\sname="([^"]+)"/.exec(tag)?.[1];
    const variant = /\svariant="([^"]+)"/.exec(tag)?.[1] ?? "solid";
    if (!VARIANTS.has(variant)) problems.push(`${file}: unsupported icon variant "${variant}"`);
    else if (name) names.add(`${variant}/${name}`);
    else
      problems.push(`${file}: <wa-icon> without a static name="…" (${tag.replace(/\s+/g, " ")})`);
  }
}

rmSync(dest, { recursive: true, force: true });
for (const variant of VARIANTS) mkdirSync(join(dest, variant), { recursive: true });
for (const icon of [...names].sort()) {
  let svg;
  try {
    svg = readFileSync(join(svgs, `${icon}.svg`), "utf8");
  } catch {
    problems.push(`"${icon}" isn't a Font Awesome Free icon`);
    continue;
  }
  // <wa-icon> supplies the accessible name; the SVG itself is decorative.
  writeFileSync(join(dest, `${icon}.svg`), svg.replace("<svg ", '<svg aria-hidden="true" '));
}

if (problems.length > 0) {
  console.error(`copy-icons:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Copied ${names.size} icons to public/icons/fa`);
