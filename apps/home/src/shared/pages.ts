/**
 * The app's pages. There is no client-side router: each page is its own
 * document (static HTML for signed-out visitors, scripts/prerender.ts), and
 * links are plain navigations. Used by the client, the prerender and the
 * Worker.
 */

export type PageId = "home" | "about" | "privacy" | "terms" | "not-found";

export interface PageMeta {
  /** Prerendered file in dist/client, served by the assets binding. */
  file: string;
  title: string;
  description: string;
}

export const PAGES: Record<PageId, PageMeta> = {
  home: {
    file: "index.html",
    title: "Desk Drawer",
    description: "Small tools for the working day. One account opens all of them.",
  },
  about: {
    file: "about.html",
    title: "About · Desk Drawer",
    description: "What Desk Drawer is, its four tools, and how the one account works.",
  },
  privacy: {
    file: "privacy.html",
    title: "Privacy · Desk Drawer",
    description: "What Desk Drawer and its tools keep about you, and why.",
  },
  terms: {
    file: "terms.html",
    title: "Terms of service · Desk Drawer",
    description: "The terms for using Desk Drawer, its account and its tools.",
  },
  "not-found": {
    file: "404.html",
    title: "Nothing in this compartment · Desk Drawer",
    description: "There's no page at this address.",
  },
};

export function pageFor(pathname: string): PageId {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/" || path === "/index.html") return "home";
  if (path === "/about") return "about";
  if (path === "/privacy") return "privacy";
  if (path === "/terms") return "terms";
  return "not-found";
}

export function titleFor(page: PageId, signedIn: boolean): string {
  return page === "home" && signedIn ? "Your drawer · Desk Drawer" : PAGES[page].title;
}
