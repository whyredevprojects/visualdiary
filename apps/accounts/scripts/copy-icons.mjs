// Copies the Font Awesome Free SVGs the login pages use into public/icons/fa
// so <wa-icon> loads them from our own origin (CSP: connect-src 'self').
// Keep this list to what the pages use (docs/home/design.md 4.6).
// Run after adding an icon: `node scripts/copy-icons.mjs`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules/@fortawesome/fontawesome-free/svgs");
const dest = join(root, "public/icons/fa");

const ICONS = {
  regular: ["envelope", "user"],
  solid: [
    "key",
    "fingerprint",
    "arrow-right",
    "arrow-left",
    "check",
    "circle-check",
    "triangle-exclamation",
    "circle-info",
    "xmark",
    "right-from-bracket",
    "desktop",
    "sun",
    "moon",
    "circle-half-stroke",
    "rotate-right",
    "wifi",
  ],
};

for (const [variant, names] of Object.entries(ICONS)) {
  mkdirSync(join(dest, variant), { recursive: true });
  for (const name of names) {
    // <wa-icon> supplies the accessible name; the SVG itself is decorative.
    const svg = readFileSync(join(src, variant, `${name}.svg`), "utf8").replace(
      "<svg ",
      '<svg aria-hidden="true" ',
    );
    writeFileSync(join(dest, variant, `${name}.svg`), svg);
  }
}
console.log("Copied icons to public/icons/fa");
