// Shared by the multi-person e2e specs: quick rooms opened in browser contexts of their own.
import { type Browser, type BrowserContextOptions, expect, type Page } from "@playwright/test";

export const roomCode = (): string =>
  Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(Math.random() * 24)]).join(
    "",
  );

export interface JoinOptions {
  /** This browser's clock is off by this many ms (a mis-set laptop). */
  clockSkewMs?: number;
  context?: BrowserContextOptions;
}

/**
 * Opens quick room `code` as `name` in a browser context of its own, once it is connected.
 * Page errors and console errors (but Chromium's unload policy notice) go to `errors`.
 */
export async function join(
  browser: Browser,
  code: string,
  name: string,
  errors: string[],
  { clockSkewMs = 0, context: contextOptions = {} }: JoinOptions = {},
): Promise<Page> {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
    ...contextOptions,
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (
      (msg.type() === "error" && !msg.text().includes("unload is not allowed")) ||
      msg.text().includes("NG0955")
    ) {
      errors.push(msg.text());
    }
  });
  if (clockSkewMs !== 0) {
    await page.addInitScript((skew) => {
      const realNow = Date.now.bind(Date);
      Date.now = () => realNow() + skew;
    }, clockSkewMs);
  }
  await page.addInitScript((n) => localStorage.setItem("pp-name", n), name);
  await page.goto(`/room/${code}`);
  await expect(page.getByRole("radio", { name: "Point voting" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Reveal Votes" })).toBeEnabled();
  return page;
}

export const card = (page: Page, value: string) =>
  page.locator("app-ballot").getByRole("button", { name: value, exact: true });
