/**
 * The pages as scripts/prerender.ts renders them (signed-out), and the
 * signed-in drawer as the client renders it.
 */
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/client/App";
import { TOOLS } from "../src/shared/tools";
import type { BootData } from "../src/shared/viewer";

// The real menu loads Web Awesome's dropdown, which needs a DOM.
vi.mock("../src/client/components/AccountMenu", () => ({
  default: () => <span>account menu</span>,
}));

const BOOT: BootData = {
  viewer: { id: "u1", name: "Ada Lovelace", email: "ada@example.com" },
  accountsUrl: "https://accounts.test",
};

function links(html: string): string[] {
  return [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1] ?? "");
}

describe("home, signed out", () => {
  const html = renderToString(<App page="home" boot={null} />);

  it("pitches, shows the tray and the one key", () => {
    expect(html).toContain("Small tools for the working day.");
    expect(html).toContain("Four of them so far. One account opens all of them.");
    expect(html).toContain("One key");
    expect(html).toContain("Sign in or create an account");
    expect(html).toContain("No account needed for quick rooms.");
  });

  it("links every compartment to its tool, and sign-in to /login", () => {
    const hrefs = links(html);
    for (const tool of TOOLS) expect(hrefs).toContain(tool.origin);
    expect(hrefs.filter((h) => h === "/login")).toHaveLength(2);
  });

  it("names each compartment link by tool and blurb", () => {
    for (const tool of TOOLS) {
      expect(html).toContain(`aria-label="${tool.name}. ${tool.blurb}"`);
    }
  });

  it("draws the empty compartment hidden from assistive tech", () => {
    expect(html).toMatch(/<li class="dd-compartment dd-compartment--empty" aria-hidden="true">/);
  });

  it("has one h1 and tool names as h3", () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html.match(/<h3 class="dd-compartment__name"/g)).toHaveLength(TOOLS.length);
  });
});

describe("home, signed in", () => {
  const html = renderToString(<App page="home" boot={BOOT} />);

  it("is your drawer, with no pitch and no sign-in", () => {
    expect(html).toContain("Your drawer");
    expect(html).toContain("Signed in as ada@example.com");
    expect(html).not.toContain("One key");
    expect(links(html)).not.toContain("/login");
  });

  it("keeps the tray", () => {
    for (const tool of TOOLS) expect(links(html)).toContain(tool.origin);
  });
});

describe("other pages", () => {
  it("renders About, Privacy, Terms and the 404 with the footer", () => {
    const about = renderToString(<App page="about" boot={null} />);
    expect(about).toContain("About Desk Drawer");
    expect(about).toContain("How the account works");
    const privacy = renderToString(<App page="privacy" boot={null} />);
    expect(privacy).toContain("What do you store about me?");
    const terms = renderToString(<App page="terms" boot={null} />);
    expect(terms).toContain("Terms of service");
    expect(links(terms)).toContain("/privacy");
    const notFound = renderToString(<App page="not-found" boot={null} />);
    expect(notFound).toContain("Nothing in this compartment");
    for (const page of [about, privacy, terms, notFound]) {
      expect(page).toContain("Made by Yehudar Development");
      expect(links(page)).toEqual(expect.arrayContaining(["/about", "/privacy", "/terms", "/"]));
    }
  });
});
