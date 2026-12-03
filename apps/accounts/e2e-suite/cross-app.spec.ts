import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

/**
 * One account across the suite, against real local servers
 * (playwright.suite.config.ts): sign in once on the login origin, be signed
 * in on Tidemark, Sandglass and the Desk Drawer home page, sign out in one
 * app, be signed out everywhere; then back in with the passkey added after
 * the first sign-in.
 *
 * Locally every dev server is on `localhost`, and cookies ignore ports, so
 * the accounts Worker's host-only session cookie reaches every app, as the
 * `Domain=deskdrawer.work` cookie does in production.
 */

const ACCOUNTS = "http://localhost:5176";
const TIDEMARK = "http://localhost:5199";
const SANDGLASS = "http://localhost:5198";
const HOME = "http://localhost:5197";

interface Me {
  user: { id: string; email: string; name: string };
}

/** The sign-in code from the accounts dev mailbox (DEV_MAILBOX=1). */
async function signInCode(request: APIRequestContext, to: string): Promise<string> {
  let text = "";
  await expect
    .poll(async () => {
      const res = await request.get(
        `${ACCOUNTS}/api/auth/dev-mailbox?to=${encodeURIComponent(to)}`,
      );
      if (!res.ok()) return false;
      text = ((await res.json()) as { text: string }).text;
      return true;
    })
    .toBe(true);
  const code = text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`No code in:\n${text}`);
  return code;
}

/** GET an app's API in the page's cookie jar. */
function get(page: Page, url: string) {
  return page.request.get(url, { failOnStatusCode: false });
}

test("sign in once, signed in everywhere; sign out in one app, signed out everywhere; passkey back in", async ({
  page,
}) => {
  const email = `suite-${Date.now()}@example.com`;
  // A platform authenticator (Touch ID, say), so the login page offers a passkey.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  // It would answer passkey autofill by itself; this test presses the button.
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = async () => false;
  });

  // Signed out everywhere to begin with.
  expect((await get(page, `${TIDEMARK}/api/me`)).status()).toBe(401);
  expect((await get(page, `${SANDGLASS}/api/me`)).status()).toBe(401);
  expect(await (await get(page, `${HOME}/api/auth/session`)).json()).toEqual({ user: null });

  // A Tidemark deep link, signed out: Tidemark sends you to the real login page.
  await page.goto(`${TIDEMARK}/api/auth/login?next=%2Fjournal`);
  await expect(page).toHaveURL(
    `${ACCOUNTS}/login?return_to=${encodeURIComponent(`${TIDEMARK}/journal`)}`,
  );
  await expect(page.getByText("Tidemark").first()).toBeVisible();

  // Email, then the code from the dev mailbox.
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Continue with email" }).click();
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
  await page.getByLabel("6-digit code").fill(await signInCode(page.request, email));

  // After an email sign-in the login origin offers a passkey; take it.
  await expect(page.getByRole("heading", { name: "Sign in faster next time?" })).toBeVisible();
  await page.getByRole("button", { name: "Add a passkey" }).click();

  // Back on Tidemark (it may route a new account through its onboarding first).
  await page.waitForURL((url) => url.origin === TIDEMARK);
  const tidemark = await get(page, `${TIDEMARK}/api/me`);
  expect(tidemark.status()).toBe(200);
  const { user } = (await tidemark.json()) as Me;
  expect(user.email).toBe(email);

  // The same session, unasked, in Sandglass...
  const sandglass = await get(page, `${SANDGLASS}/api/me`);
  expect(sandglass.status()).toBe(200);
  expect(((await sandglass.json()) as Me).user).toEqual(user);

  // ...and on the home page, which renders your drawer.
  await page.goto(HOME);
  await expect(page.getByRole("heading", { level: 1, name: "Your drawer" })).toBeVisible();
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  // Sign out in Sandglass (skipping its onboarding to reach Settings).
  const onboarded = await page.request.post(`${SANDGLASS}/api/settings/onboarded`, {
    headers: { Origin: SANDGLASS },
  });
  expect(onboarded.ok()).toBe(true);
  await page.goto(`${SANDGLASS}/settings`);
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(`${SANDGLASS}/`);

  // Signed out of every app, the home page and the login origin.
  expect((await get(page, `${SANDGLASS}/api/me`)).status()).toBe(401);
  expect((await get(page, `${TIDEMARK}/api/me`)).status()).toBe(401);
  expect(await (await get(page, `${HOME}/api/auth/session`)).json()).toEqual({ user: null });
  expect(await (await get(page, `${ACCOUNTS}/api/auth/session`)).json()).toEqual({ user: null });
  await page.goto(HOME);
  await expect(
    page.getByRole("heading", { level: 1, name: "Small tools for the working day." }),
  ).toBeVisible();
  await page.goto(`${TIDEMARK}/journal`);
  await expect(page).toHaveURL(/^http:\/\/localhost:5176\/login\?return_to=/);

  // Back in with the passkey: no email, same hand-off, every app signed in.
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await page.waitForURL((url) => url.origin === TIDEMARK);
  expect(((await (await get(page, `${TIDEMARK}/api/me`)).json()) as Me).user).toEqual(user);
  expect(((await (await get(page, `${SANDGLASS}/api/me`)).json()) as Me).user).toEqual(user);
});
