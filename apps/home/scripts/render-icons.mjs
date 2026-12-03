// Renders the PNG icons from the SVG mark (docs/home/design.md §4.7) with
// Playwright's Chromium. Run after changing public/favicon.svg or
// public/icon-maskable.svg:
//   node scripts/render-icons.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "../public");
const icons = [
  // Full-bleed: iOS rounds the corners itself.
  { source: "icon-maskable.svg", out: "apple-touch-icon.png", size: 180, opaque: true },
  { source: "favicon.svg", out: "icon-192.png", size: 192, opaque: false },
  { source: "favicon.svg", out: "icon-512.png", size: 512, opaque: false },
  { source: "icon-maskable.svg", out: "icon-512-maskable.png", size: 512, opaque: true },
];

const browser = await chromium.launch();
try {
  for (const icon of icons) {
    const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } });
    const svg = readFileSync(join(publicDir, icon.source), "utf8");
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`,
    );
    await page.screenshot({ path: join(publicDir, icon.out), omitBackground: !icon.opaque });
    await page.close();
    console.log(`public/${icon.out}`);
  }
} finally {
  await browser.close();
}
