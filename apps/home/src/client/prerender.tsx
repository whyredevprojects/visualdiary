/**
 * Server-render entry, used only at build time by scripts/prerender.ts
 * (built by vite.prerender.config.ts). Renders each public page in its
 * signed-out form.
 */
import { renderToString } from "react-dom/server";
import { PAGES, type PageId } from "../shared/pages";
import { App } from "./App";

export type { PageId };
export { PAGES };

export function render(page: PageId): string {
  return renderToString(<App page={page} boot={null} />);
}
