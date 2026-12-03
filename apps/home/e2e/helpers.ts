/**
 * Shared helpers for the end-to-end suite.
 *
 * Signing in: central login isn't wired in yet (src/worker/viewer.ts), so a
 * `dd_stub_viewer=1` cookie stands in for a session on the e2e dev server
 * (STUB_VIEWER=1 in .dev.vars.e2e). Replace with the accounts testing fake
 * when the contract lands.
 */
import { type BrowserContext, test as base, expect, type Page } from "@playwright/test";

export { expect };

/** The user the stub signs in as. */
export const STUB_USER = { name: "Ada Lovelace", email: "ada@example.com" };

export async function signInAsStub(context: BrowserContext, baseURL: string): Promise<void> {
  await context.addCookies([{ name: "dd_stub_viewer", value: "1", url: baseURL }]);
}

/**
 * Fails the test on any console error or uncaught exception in the page:
 * hydration mismatches, CSP violations, missing icons.
 */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        // A 404 page's own document status is reported as a console error.
        const isDocument = message.location().url === page.url();
        if (isDocument && message.text().startsWith("Failed to load resource")) return;
        errors.push(message.text());
      });
      await use(errors);
      expect(errors, "console errors").toEqual([]);
    },
    { auto: true },
  ],
});

/** The tray's compartment links, in order. */
export function compartments(page: Page) {
  return page.getByRole("list").first().getByRole("link");
}
