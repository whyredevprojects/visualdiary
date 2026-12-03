/**
 * Writes the public pages as static HTML (docs/home/design.md §8), after
 * `vite build` (the client, in dist/client) and the server-render build of
 * src/client/prerender.tsx (dist/prerender). Each page is the built
 * index.html with:
 *   - the page's signed-out markup inside #root (the client hydrates it),
 *   - its own <title> and description,
 *   - preloads for the two latin variable fonts.
 * So `/`, `/about`, `/privacy`, `/terms` and the 404 page paint with no JavaScript.
 *
 * Runs with Node's built-in type stripping: `node scripts/prerender.ts`.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

type PageId = "home" | "about" | "privacy" | "terms" | "not-found";
interface PageMeta {
  file: string;
  title: string;
  description: string;
}
interface PrerenderModule {
  PAGES: Record<PageId, PageMeta>;
  render(page: PageId): string;
}

const appDir = path.resolve(import.meta.dirname, "..");
const clientDir = path.join(appDir, "dist/client");
const entry = path.join(appDir, "dist/prerender/prerender.js");

const { PAGES, render } = (await import(pathToFileURL(entry).href)) as PrerenderModule;
const shell = readFileSync(path.join(clientDir, "index.html"), "utf8");

if (!shell.includes('<div id="root"></div>')) {
  throw new Error("dist/client/index.html has no empty #root to fill");
}

const fonts = readdirSync(path.join(clientDir, "assets")).filter((file) =>
  /^(bricolage-grotesque|hanken-grotesk)-latin-wght-normal-.*\.woff2$/.test(file),
);
if (fonts.length !== 2) {
  throw new Error(`Expected the two latin variable fonts in dist/client/assets, found ${fonts}`);
}
const preloads = fonts
  .map(
    (file) =>
      `<link rel="preload" href="/assets/${file}" as="font" type="font/woff2" crossorigin />`,
  )
  .join("\n    ");

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function replaceOnce(html: string, search: RegExp | string, replacement: string): string {
  const found = typeof search === "string" ? html.includes(search) : search.test(html);
  if (!found) throw new Error(`Prerender: no match for ${search}`);
  return html.replace(search, () => replacement);
}

for (const [page, meta] of Object.entries(PAGES) as [PageId, PageMeta][]) {
  let html = shell;
  html = replaceOnce(html, /<title>[^<]*<\/title>/, `<title>${escapeHtml(meta.title)}</title>`);
  html = replaceOnce(
    html,
    /<meta name="description" content="[^"]*" \/>/,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
  );
  html = replaceOnce(html, "</title>", `</title>\n    ${preloads}`);
  html = replaceOnce(html, '<div id="root"></div>', `<div id="root">${render(page)}</div>`);
  writeFileSync(path.join(clientDir, meta.file), html);
  console.log(`Prerendered ${page} → dist/client/${meta.file}`);
}
