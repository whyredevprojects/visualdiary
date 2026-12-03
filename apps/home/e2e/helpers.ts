/**
 * Shared helpers for the end-to-end suite.
 *
 * Signing in: the e2e dev server runs the fake accounts service beside the
 * app (vite.config.ts), so `/login` leads to the app's own
 * /api/auth/dev-login form, which signs in by email alone. `signIn` posts
 * that form with `page.request`, which shares the browser context's
 * cookies. The real login pages have their own suite (apps/accounts/e2e).
 */
import { test as base, expect, type Page } from "@playwright/test";

export { expect };

export const USER = { name: "Ada Lovelace", email: "ada@example.com" };

export async function signIn(page: Page, baseURL: string, user = USER): Promise<void> {
  const res = await page.request.post("/api/auth/dev-login", {
    headers: { Origin: baseURL },
    form: { email: user.email, name: user.name, next: "/" },
    maxRedirects: 0,
  });
  if (res.status() !== 303) {
    throw new Error(`dev sign-in failed: ${res.status()} ${await res.text()}`);
  }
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
