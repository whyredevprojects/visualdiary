import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

/**
 * Helpers for the specs that drive the real Worker (sign-in.spec.ts,
 * passkeys.spec.ts): sign-in emails land in the dev mailbox (DEV_MAILBOX=1
 * in .dev.vars.e2e).
 */

/** Skips the file's tests when the Worker can't answer. */
export function requireWorker(): void {
  test.beforeAll(async ({ request }) => {
    const res = await request.get("/api/config");
    test.skip(!res.ok(), "The accounts Worker isn't answering /api/config");
  });
}

export const TIDEMARK = "http://localhost:5174/entries/7";

let counter = 0;
export const address = () => `e2e-${Date.now()}-${counter++}@example.com`;

export async function mail(
  request: APIRequestContext,
  to: string,
): Promise<{ code: string; link: string }> {
  let text = "";
  await expect
    .poll(async () => {
      const res = await request.get(`/api/auth/dev-mailbox?to=${encodeURIComponent(to)}`);
      if (!res.ok()) return false;
      text = ((await res.json()) as { text: string }).text;
      return true;
    })
    .toBe(true);
  const code = text.match(/\b(\d{6})\b/)?.[1];
  const link = text.match(
    /https?:\/\/\S+?(?:\/auth\/confirm#token=|magic-link\/verify\?token=)\S+/,
  )?.[0];
  if (!code || !link) throw new Error(`No code or link in:\n${text}`);
  return { code, link };
}

export async function requestEmail(page: Page, email: string, returnTo = TIDEMARK) {
  await page.goto(`/login?return_to=${encodeURIComponent(returnTo)}`);
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
}

/**
 * /api/continue 302s to the app's dev origin, which isn't running here: note
 * the request (routes don't see requests that follow a redirect), and report
 * it once the tab has settled there. Nothing answers, so Chromium commits its
 * error page a moment after the request; a `goto` started in that gap is
 * interrupted by it ("interrupted by another navigation to
 * chrome-error://chromewebdata/"), which a slow CI runner hits.
 */
export async function catchArrival(page: Page) {
  let requested: string | null = null;
  let arrived: string | null = null;
  page.on("request", (request) => {
    if (request.url().startsWith("http://localhost:5174/")) requested = request.url();
  });
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame() || !requested) return;
    const url = frame.url();
    if (url.startsWith("http://localhost:5174/") || url.startsWith("chrome-error://")) {
      arrived = requested;
    }
  });
  return () => arrived;
}
