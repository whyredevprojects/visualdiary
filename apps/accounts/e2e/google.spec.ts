import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import type { GoogleIdentity } from "./fake-google-core";
import { address, catchArrival, mail, requestEmail, requireWorker, TIDEMARK } from "./real";

/**
 * Sign in with Google end to end: the real Worker, and the fake Google
 * (e2e/fake-google.ts) standing in for Google's consent page, token and
 * userinfo endpoints. The browser really leaves for the fake's origin and
 * comes back to /api/auth/callback/google, under the login page's own CSP.
 */
requireWorker();

const FAKE_GOOGLE = "http://localhost:5195";

let sub = 0;
function identity(email: string, overrides: Partial<GoogleIdentity> = {}): GoogleIdentity {
  return {
    sub: `1100${Date.now()}${sub++}`,
    email,
    email_verified: true,
    name: "Ada Lovelace",
    ...overrides,
  };
}

/** What the fake Google's next consent does. */
async function nextConsent(request: APIRequestContext, consent: GoogleIdentity | "deny") {
  const res = await request.post(`${FAKE_GOOGLE}/__next`, {
    data: consent === "deny" ? { deny: true } : consent,
  });
  expect(res.ok()).toBe(true);
}

async function signInWithGoogle(page: Page, returnTo = TIDEMARK) {
  await page.goto(`/login?return_to=${encodeURIComponent(returnTo)}`);
  await page.getByRole("button", { name: "Sign in with Google" }).click();
}

async function sessionUser(page: Page) {
  const res = await page.request.get("/api/auth/session");
  return ((await res.json()) as { user: { email: string; name: string } | null }).user;
}

async function signOut(page: Page) {
  await page.goto("/account");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You're signed out" })).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  const config = (await (await request.get("/api/config")).json()) as { google: boolean };
  expect(config.google, "GOOGLE_CLIENT_ID/SECRET in .dev.vars.e2e").toBe(true);
});

test("a new person signs up with Google and lands in the tool", async ({ page, request }) => {
  const email = address();
  await nextConsent(request, identity(email));
  const arrived = await catchArrival(page);
  // Through Google's origin and back: the handoff, then the tool.
  const leftFor = page.waitForRequest((r) => r.url().startsWith(`${FAKE_GOOGLE}/o/oauth2/v2/auth`));
  await signInWithGoogle(page);
  const consent = new URL((await leftFor).url());
  expect(consent.searchParams.get("redirect_uri")).toBe(
    "http://localhost:5196/api/auth/callback/google",
  );
  // Without a platform authenticator there's no passkey offer: straight on.
  await expect.poll(arrived).toBe(TIDEMARK);
  expect(await sessionUser(page)).toMatchObject({ email, name: "Ada Lovelace" });

  // Remembered for the login page's "Last used" tag.
  await page.goto("/account");
  expect(await page.evaluate(() => localStorage.getItem("dd:last-method"))).toBe("google");
});

test("after a Google sign-in, the handoff offers a passkey", async ({ page, request }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  });
  await nextConsent(request, identity(address()));
  const arrived = await catchArrival(page);
  await signInWithGoogle(page);
  await expect(page.getByRole("heading", { name: "Sign in faster next time?" })).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  await expect.poll(arrived).toBe(TIDEMARK);
});

test("cancelling on Google's page comes back to sign-in, destination kept", async ({
  page,
  request,
}) => {
  await nextConsent(request, "deny");
  await signInWithGoogle(page);
  await expect(page.getByText("Google sign-in was cancelled.")).toBeVisible();
  await expect(page.getByText("to continue to Tidemark.")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("error")).toBe("access_denied");
  expect(await sessionUser(page)).toBeNull();
});

test("Google with a verified address signs in to the existing account and links it", async ({
  page,
  request,
}) => {
  const email = address();
  // An account made by email (named from the address by the Worker).
  const arrived = await catchArrival(page);
  await requestEmail(page, email);
  await page.getByLabel("6-digit code").fill((await mail(request, email)).code);
  await expect.poll(arrived).toBe(TIDEMARK);
  const before = await sessionUser(page);
  await signOut(page);

  await nextConsent(request, identity(email, { name: "Someone Else" }));
  await signInWithGoogle(page);
  await expect.poll(async () => (await sessionUser(page))?.email).toBe(email);
  // The same account: its name isn't replaced by Google's.
  expect((await sessionUser(page))?.name).toBe(before?.name);

  await page.goto("/account");
  await expect(page.locator('[data-method="google"]')).toContainText(`Connected as ${email}`);
});

test("an unverified Google address is refused, whether or not it has an account", async ({
  page,
  request,
}) => {
  await nextConsent(request, identity(address(), { email_verified: false }));
  await signInWithGoogle(page);
  await expect(page.getByText("Google hasn't verified that address")).toBeVisible();
  await expect(page.getByText("to continue to Tidemark.")).toBeVisible();
  expect(await sessionUser(page)).toBeNull();
});

test("the account page connects and disconnects Google", async ({ page, request }) => {
  const email = address();
  const arrived = await catchArrival(page);
  await requestEmail(page, email);
  await page.getByLabel("6-digit code").fill((await mail(request, email)).code);
  await expect.poll(arrived).not.toBeNull();

  await page.goto("/account");
  const row = page.locator('[data-method="google"]');
  await expect(row).toContainText("Not connected");
  // A different, verified Google address may be connected on purpose.
  const gmail = `ada.${Date.now()}@gmail.com`;
  await nextConsent(request, identity(gmail));
  await row.getByRole("button", { name: "Connect" }).click();
  await expect(row.getByText("Google connected.")).toBeVisible();
  await expect(row).toContainText(`Connected as ${gmail}`);
  await expect(page).toHaveURL(/\/account$/);

  await row.getByRole("button", { name: "Disconnect" }).click();
  await page
    .locator("wa-dialog[open] .dd-dialog-actions")
    .getByRole("button", { name: "Disconnect" })
    .click();
  await expect(row).toContainText("Not connected");
  // Email sign-in remains: the account is still the email one.
  expect((await sessionUser(page))?.email).toBe(email);
});
