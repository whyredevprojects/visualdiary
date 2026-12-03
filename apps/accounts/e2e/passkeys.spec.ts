import { type APIRequestContext, type CDPSession, expect, type Page, test } from "@playwright/test";
import { address, catchArrival, mail, requestEmail, requireWorker, TIDEMARK } from "./real";

/**
 * Passkeys against the real Worker, with Chromium's virtual authenticator
 * (CDP WebAuthn domain) standing in for Touch ID or a phone: a platform
 * authenticator with resident keys and user verification, which approves
 * every request on its own (automaticPresenceSimulation). RP ID localhost.
 */
requireWorker();

/** CDP's WebAuthn.Credential. */
interface Credential {
  credentialId: string;
  isResidentCredential: boolean;
  rpId?: string;
  privateKey: string;
  userHandle?: string;
  signCount: number;
}

interface Authenticator {
  cdp: CDPSession;
  id: string;
  credentials(): Promise<Credential[]>;
  /** Puts a passkey back, as a password manager that ignores the Signal API would keep it. */
  restore(credential: Credential): Promise<void>;
  /** Whether the next ceremonies pass user verification (fingerprint, face, PIN). */
  setUserVerified(verified: boolean): Promise<void>;
}

async function virtualAuthenticator(page: Page): Promise<Authenticator> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId: id } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return {
    cdp,
    id,
    async credentials() {
      const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId: id });
      return credentials;
    },
    async restore(credential) {
      await cdp.send("WebAuthn.addCredential", { authenticatorId: id, credential });
    },
    async setUserVerified(isUserVerified) {
      await cdp.send("WebAuthn.setUserVerified", { authenticatorId: id, isUserVerified });
    },
  };
}

/**
 * The virtual authenticator answers a passkey autofill request by itself, as
 * if the person had picked the passkey from the list. Tests of the button
 * turn autofill off, as in a browser without it.
 */
async function withoutAutofill(page: Page) {
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = async () => false;
  });
}

/** Email sign-in, then the hand-off's offer: "Add a passkey". */
async function signUpWithPasskey(page: Page, request: APIRequestContext, email: string) {
  const arrived = await catchArrival(page);
  await requestEmail(page, email);
  await page.getByLabel("6-digit code").fill((await mail(request, email)).code);
  await expect(page.getByRole("heading", { name: "Sign in faster next time?" })).toBeVisible();
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText("Passkey added.")).toBeVisible();
  // Then on to where the person was going.
  await expect.poll(arrived).toBe(TIDEMARK);
}

async function signOut(page: Page) {
  await page.goto("/account");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You're signed out" })).toBeVisible();
}

test("register after an email sign-in, then sign in with the passkey", async ({
  page,
  request,
}) => {
  await withoutAutofill(page);
  const authenticator = await virtualAuthenticator(page);
  const email = address();
  await signUpWithPasskey(page, request, email);

  const [credential, ...others] = await authenticator.credentials();
  expect(others).toHaveLength(0);
  expect(credential?.isResidentCredential).toBe(true);

  // The account is told, in the suite's own words.
  const added = await request.get(`/api/auth/dev-mailbox?to=${encodeURIComponent(email)}`);
  expect(((await added.json()) as { subject: string }).subject).toBe(
    "A passkey was added to your Desk Drawer account",
  );

  // The account page lists it.
  await page.goto("/account");
  const list = page.getByRole("list", { name: "Passkeys" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByRole("listitem")).toContainText("Never used");

  await signOut(page);
  const arrived = await catchArrival(page);
  await page.goto(`/login?return_to=${encodeURIComponent(TIDEMARK)}`);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  // Same hand-off as email, minus the offer: straight back to the app.
  await expect.poll(arrived).toBe(TIDEMARK);

  await page.goto("/account");
  await expect(page.getByText(email).first()).toBeVisible();
  await expect(list.getByRole("listitem")).toContainText("Last used today");
});

test("passkey autofill in the email field signs in", async ({ page, request }) => {
  const authenticator = await virtualAuthenticator(page);
  await signUpWithPasskey(page, request, address());
  await signOut(page);

  const arrived = await catchArrival(page);
  // The page asks for a conditional (autofill) request on load. The virtual
  // authenticator answers it as if the person picked the passkey from the
  // field's suggestions: no button pressed.
  const conditional = page.waitForRequest(
    (r) => r.url().endsWith("/api/auth/passkey/sign-in") && r.method() === "POST",
  );
  await page.goto(`/login?return_to=${encodeURIComponent(TIDEMARK)}`);
  await page.getByLabel("Email address").focus();
  await conditional;
  await expect.poll(arrived).toBe(TIDEMARK);
  expect(await authenticator.credentials()).toHaveLength(1);
});

test("a failed fingerprint check doesn't sign in", async ({ page, request }) => {
  await withoutAutofill(page);
  const authenticator = await virtualAuthenticator(page);
  await signUpWithPasskey(page, request, address());
  await signOut(page);

  await authenticator.setUserVerified(false);
  const signIns: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/auth/passkey/sign-in")) signIns.push(r.url());
  });
  await page.goto(`/login?return_to=${encodeURIComponent(TIDEMARK)}`);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  // The browser reports it like a cancelled sheet, so the page says the same.
  await expect(
    page.getByText("No passkey was used. You can sign in with email instead."),
  ).toBeVisible();
  expect(signIns).toHaveLength(0);
  await page.goto("/account");
  await expect(page.getByText("Your session ended.")).toBeVisible();
});

test("delete a passkey from the account page", async ({ page, request }) => {
  await withoutAutofill(page);
  const authenticator = await virtualAuthenticator(page);
  await signUpWithPasskey(page, request, address());

  const [kept] = await authenticator.credentials();
  if (!kept) throw new Error("No passkey on the authenticator");

  await page.goto("/account");
  const list = page.getByRole("list", { name: "Passkeys" });
  const row = list.getByRole("listitem");
  await expect(row).toHaveCount(1);
  const name = (await row.locator(".dd-passkey-name > span").first().textContent()) ?? "";
  await page.getByRole("button", { name: `Remove ${name}` }).click();
  await expect(page.getByRole("dialog", { name: `Remove “${name}”?` })).toBeVisible();
  await page
    .locator("wa-dialog[open] .dd-dialog-actions")
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(page.getByText("No passkeys yet.")).toBeVisible();
  await expect(page.getByText(`Removed “${name}”.`)).toBeVisible();

  // The Signal API told the password manager, which dropped it too.
  await expect.poll(() => authenticator.credentials()).toHaveLength(0);

  // A manager that kept it anyway (no Signal API): the server refuses it,
  // and the page tells the manager it's unknown.
  await signOut(page);
  await authenticator.restore(kept);
  await page.goto(`/login?return_to=${encodeURIComponent(TIDEMARK)}`);
  await page.getByRole("button", { name: "Sign in with a passkey" }).click();
  await expect(page.getByText("That passkey isn't linked to an account any more.")).toBeVisible();
  await expect.poll(() => authenticator.credentials()).toHaveLength(0);
  await page.goto("/account");
  await expect(page.getByText("Your session ended.")).toBeVisible();
});
