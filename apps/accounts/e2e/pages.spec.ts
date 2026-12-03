import { expect, test } from "@playwright/test";
import { mockApi, samplePasskeys } from "./mock-api";

const TIDEMARK = "http://localhost:5174/entries/7";
const login = (returnTo = TIDEMARK) => `/login?return_to=${encodeURIComponent(returnTo)}`;

test.describe("sign-in page", () => {
  test("names the tool from the registry and links back to it", async ({ page }) => {
    await mockApi(page);
    await page.goto(login());
    await expect(page).toHaveTitle("Sign in · Desk Drawer");
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await expect(page.getByText("to continue to Tidemark.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to Tidemark" })).toHaveAttribute(
      "href",
      TIDEMARK,
    );
    const email = page.getByLabel("Email address");
    await expect(email).toHaveAttribute("autocomplete", "email webauthn");
    // Google and passkeys are off: no buttons, no divider, no "coming soon".
    await expect(page.getByText("Sign in with Google")).toHaveCount(0);
    await expect(page.getByText("Sign in with a passkey")).toHaveCount(0);
    await expect(page.getByText("or", { exact: true })).toHaveCount(0);
  });

  test("an unknown destination reads as no destination", async ({ page }) => {
    await mockApi(page);
    await page.goto(login("https://tidemark.deskdrawer.work.evil.com/"));
    await expect(
      page.getByRole("heading", { level: 1, name: "Sign in to Desk Drawer" }),
    ).toBeVisible();
    await expect(page.getByText(/continue to/)).toHaveCount(0);
    await expect(page.getByText(/Back to/)).toHaveCount(0);
    await expect(page.getByText(/One account for Planning Poker/)).toBeVisible();
  });

  test("shows the Google and passkey slots when their flags are on", async ({ page }) => {
    await mockApi(page, { google: true, passkeys: true });
    await page.goto(login());
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with a passkey" })).toBeVisible();
  });

  test("Sign in with Google sends only the destination, then leaves for Google", async ({
    page,
  }) => {
    const api = await mockApi(page, { google: true });
    await page.goto(login());
    await page.getByRole("button", { name: "Sign in with Google" }).click();
    await expect(page.getByRole("heading", { name: "Choose an account" })).toBeVisible();
    expect(api.requests.find((r) => r.path === "/api/auth/sign-in/social")?.body).toEqual({
      provider: "google",
      returnTo: TIDEMARK,
    });
  });

  test("a cancelled Google sign-in says so under the button", async ({ page }) => {
    await mockApi(page, { google: true });
    await page.goto(`${login()}&error=access_denied`);
    const button = page.getByRole("button", { name: "Sign in with Google" });
    await expect(button).toBeVisible();
    await expect(page.getByText("Google sign-in was cancelled.")).toBeVisible();
    await expect(page.getByText("to continue to Tidemark.")).toBeVisible();
  });

  for (const [code, words] of [
    ["email_not_verified", "Google hasn't verified that address"],
    ["domain_restricted", "That Google account's address can't sign in here."],
    ["google_expired", "took too long or was started elsewhere"],
    ["<script>", "That sign-in didn't work. Try again."],
  ] as const) {
    test(`a Google sign-in refused with ${code} explains it`, async ({ page }) => {
      await mockApi(page, { google: true });
      await page.goto(`${login()}&error=${encodeURIComponent(code)}`);
      await expect(page.getByText(words)).toBeVisible();
      // The destination survived the round trip.
      await expect(page.getByText("to continue to Tidemark.")).toBeVisible();
    });
  }

  test("checks the address before sending", async ({ page }) => {
    const api = await mockApi(page);
    await page.goto(login());
    await page.getByLabel("Email address").fill("ada@");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await expect(page.getByText("Enter an email address like name@example.com.")).toBeVisible();
    await expect(page.getByLabel("Email address")).toHaveAttribute("aria-invalid", "true");
    expect(api.requests.some((r) => r.path === "/api/auth/sign-in/magic-link")).toBe(false);
  });

  test("says when the email couldn't be sent", async ({ page }) => {
    await mockApi(page, { sendError: [500, "internal", "boom"] });
    await page.goto(login());
    await page.getByLabel("Email address").fill("ada@example.com");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Couldn't send the email." }),
    ).toBeVisible();
  });

  test("email, then code, then the handoff to the tool", async ({ page }) => {
    const api = await mockApi(page);
    await page.goto(login());
    await page.getByLabel("Email address").fill(" Ada@Example.com ");
    await page.getByRole("button", { name: "Continue with email" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Check your inbox" })).toBeFocused();
    await expect(page.getByText("ada@example.com", { exact: true })).toBeVisible();
    const send = api.requests.find((r) => r.path === "/api/auth/sign-in/magic-link");
    expect(send?.body).toEqual({ email: "ada@example.com", metadata: { returnTo: TIDEMARK } });
    await expect(page.getByRole("button", { name: /Send again in \d+ s/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    // A wrong code: the message, and the field keeps focus for another try.
    const code = page.getByLabel("6-digit code");
    await code.fill("111111");
    await expect(page.getByText("That code didn't match.", { exact: false })).toBeVisible();

    // The sixth digit submits by itself.
    await code.fill("419237");
    await expect(page.getByRole("heading", { name: "What should we call you?" })).toBeVisible();
    await page.getByLabel("Your name").fill("Ada");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/api\/continue\?return_to=/);
    expect(api.continuedTo()).toBe(TIDEMARK);
    expect(api.requests.find((r) => r.path === "/api/auth/update-user")?.body).toEqual({
      name: "Ada",
    });
  });

  test("Change goes back with the address kept", async ({ page }) => {
    await mockApi(page);
    await page.goto(login());
    await page.getByLabel("Email address").fill("ada@example.com");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await page.getByRole("button", { name: "Change email address" }).click();
    await expect(page.getByLabel("Email address")).toHaveValue("ada@example.com");
  });

  test("moves on when the link is used in another tab", async ({ page }) => {
    const api = await mockApi(page);
    await page.clock.install();
    await page.goto(login());
    await page.getByLabel("Email address").fill("ada@example.com");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
    api.setUser({ id: "u1", email: "ada@example.com", name: "Ada" });
    await page.clock.runFor(5_500);
    await expect(page).toHaveURL(/\/continue\?return_to=/);
  });

  test("an already signed-in visitor goes straight to the handoff", async ({ page }) => {
    const api = await mockApi(page, {
      user: { id: "u1", email: "ada@example.com", name: "Ada" },
    });
    await page.goto(login());
    await expect(page).toHaveURL(/\/api\/continue/);
    expect(api.continuedTo()).toBe(TIDEMARK);
  });

  test("sign-up mode asks for a name and sends it", async ({ page }) => {
    const api = await mockApi(page);
    await page.goto(`${login()}&mode=signup`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Create your account" }),
    ).toBeVisible();
    await page.getByLabel("Your name").fill("Ada Lovelace");
    await page.getByLabel("Email address").fill("ada@example.com");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
    expect(api.requests.find((r) => r.path === "/api/auth/sign-in/magic-link")?.body).toMatchObject(
      {
        name: "Ada Lovelace",
      },
    );
  });

  test("shows the session-ended notice", async ({ page }) => {
    await mockApi(page);
    await page.goto("/login?next=%2Faccount&notice=session-ended");
    await expect(page.getByText("Your session ended. Sign in to carry on.")).toBeVisible();
  });
});

test.describe("confirm page", () => {
  test("requests nothing until Sign in is pressed, then hands off", async ({ page }) => {
    const api = await mockApi(page);
    await page.goto("/auth/confirm#token=abc123");
    await expect(page.getByRole("heading", { name: "Sign in to Desk Drawer" })).toBeVisible();
    // The token leaves the address bar at once.
    expect(new URL(page.url()).hash).toBe("");
    expect(api.requests.filter((r) => r.path === "/api/auth/confirm-link")).toHaveLength(0);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeFocused();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/api\/continue/);
    expect(api.requests.find((r) => r.path === "/api/auth/confirm-link")?.body).toEqual({
      token: "abc123",
    });
    expect(api.continuedTo()).toBe("https://tidemark.deskdrawer.work/");
  });

  test("warns when the link signed in someone else", async ({ page }) => {
    await mockApi(page, {
      confirm: { email: "eve@example.com", redirect: "https://tidemark.deskdrawer.work/" },
    });
    await page.goto(login());
    await page.getByLabel("Email address").fill("ada@example.com");
    await page.getByRole("button", { name: "Continue with email" }).click();
    await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();

    await page.goto("/auth/confirm#token=abc123");
    await expect(page.getByText("You'll continue to Tidemark.")).toBeVisible();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Check the account" })).toBeVisible();
    await expect(page.getByText("eve@example.com")).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "You're signed out" })).toBeVisible();
  });

  test("a used link offers the code instead", async ({ page }) => {
    await mockApi(page, {
      confirm: [400, "INVALID_TOKEN", "This link has already been used or has expired."],
    });
    await page.goto("/auth/confirm#token=old");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "This link can't be used" })).toBeFocused();
    await page.getByLabel("Email address").fill("ada@example.com");
    await page.getByLabel("6-digit code").fill("419237");
    await page.getByRole("button", { name: "Sign in" }).click();
    // A first sign-in without a name: the handoff asks for one.
    await expect(page.getByRole("heading", { name: "What should we call you?" })).toBeVisible();
  });

  test("a link without a token goes straight to the code", async ({ page }) => {
    await mockApi(page);
    await page.goto("/auth/confirm");
    await expect(page.getByRole("heading", { name: "This link can't be used" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Email me a new link" })).toBeVisible();
  });
});

test.describe("handoff", () => {
  test("sends a signed-out visitor to the sign-in page", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/continue?return_to=${encodeURIComponent(TIDEMARK)}`);
    await expect(page).toHaveURL(/\/login\?return_to=/);
  });

  test("after a Google sign-in, offers a passkey like after email", async ({ page }) => {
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
    await mockApi(page, {
      user: { id: "u1", email: "ada@example.com", name: "Ada" },
      google: true,
      passkeys: true,
    });
    await page.goto(`/continue?return_to=${encodeURIComponent(TIDEMARK)}&after=google`);
    await expect(page.getByRole("heading", { name: "Sign in faster next time?" })).toBeVisible();
    // Remembered for the sign-in page's "Last used" tag.
    expect(await page.evaluate(() => localStorage.getItem("dd:last-method"))).toBe("google");
  });

  test("offers a button when the redirect is slow", async ({ page }) => {
    await mockApi(page, { holdSession: true });
    await page.goto(`/continue?return_to=${encodeURIComponent(TIDEMARK)}`);
    await expect(page.getByText("Returning you to")).toContainText("Tidemark");
    await expect(page.getByRole("link", { name: "Continue to Tidemark" })).toBeVisible({
      timeout: 5_000,
    });
  });
});

test.describe("account page", () => {
  const ada = { id: "u1", email: "ada@example.com", name: "Ada Lovelace" };

  test("signed out: back to sign-in with a notice", async ({ page }) => {
    await mockApi(page);
    await page.goto("/account");
    await expect(page.getByText("Your session ended. Sign in to carry on.")).toBeVisible();
  });

  test("renames, and signs out", async ({ page }) => {
    const api = await mockApi(page, { user: ada });
    await page.goto("/account");
    await expect(page.getByRole("heading", { level: 1, name: "Account" })).toBeVisible();
    await expect(page.getByText("ada@example.com").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
    await page.getByLabel("Name").fill("Ada King");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    expect(api.requests.find((r) => r.path === "/api/auth/update-user")?.body).toEqual({
      name: "Ada King",
    });
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("heading", { name: "You're signed out" })).toBeVisible();
  });

  test("lists passkeys, renames one and removes another", async ({ page }) => {
    const api = await mockApi(page, {
      user: ada,
      passkeys: true,
      passkeyList: samplePasskeys(),
    });
    await page.goto("/account");
    const list = page.getByRole("list", { name: "Passkeys" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list.getByRole("listitem").first()).toContainText("iCloud Keychain");
    await expect(list.getByRole("listitem").first()).toContainText("Synced");
    await expect(list.getByRole("listitem").first()).toContainText("Last used today");
    await expect(list.getByRole("listitem").nth(1)).toContainText("This device only");
    await expect(list.getByRole("listitem").nth(1)).toContainText("Never used");

    await page.getByRole("button", { name: "Rename iCloud Keychain" }).click();
    const field = page.getByLabel("Passkey name");
    await expect(field).toBeFocused();
    await field.fill("Ada's iPhone");
    await field.press("Enter");
    await expect(list.getByRole("listitem").first()).toContainText("Ada's iPhone");
    await expect(page.getByRole("button", { name: "Rename Ada's iPhone" })).toBeFocused();
    expect(api.requests.find((r) => r.path === "/api/auth/passkey/rename")?.body).toEqual({
      id: "pk1",
      name: "Ada's iPhone",
    });

    await page.getByRole("button", { name: "Remove YubiKey 5 NFC" }).click();
    const dialog = page.getByRole("dialog", { name: "Remove “YubiKey 5 NFC”?" });
    await expect(dialog).toBeVisible();
    await page
      .locator("wa-dialog[open] .dd-dialog-actions")
      .getByRole("button", { name: "Remove" })
      .click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(page.getByText("Removed “YubiKey 5 NFC”.")).toBeVisible();
    expect(api.requests.find((r) => r.path === "/api/auth/passkey/delete")?.body).toEqual({
      id: "pk2",
    });
  });

  test("an old session confirms by email code before adding a passkey", async ({ page }) => {
    const api = await mockApi(page, { user: ada, passkeys: true, fresh: false });
    await page.goto("/account");
    await expect(page.getByText("No passkeys yet.")).toBeVisible();
    await page.getByRole("button", { name: "Add a passkey" }).click();
    await expect(page.getByText("For your security, confirm it's you.")).toBeVisible();
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(page.getByText("We sent a 6-digit code to")).toBeVisible();
    expect(api.requests.find((r) => r.path === "/api/auth/sign-in/magic-link")?.body).toMatchObject(
      { email: "ada@example.com" },
    );
    await page.getByLabel("6-digit code").fill("419237");
    await expect(page.getByText("Confirmed. You can add a passkey now.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add a passkey" })).toBeFocused();
  });

  test("Google: not connected, then Connect leaves for Google", async ({ page }) => {
    const api = await mockApi(page, { user: ada, google: true });
    await page.goto("/account");
    const row = page.locator('[data-method="google"]');
    await expect(row).toContainText("Not connected");
    await row.getByRole("button", { name: "Connect" }).click();
    await expect(page.getByRole("heading", { name: "Choose an account" })).toBeVisible();
    expect(api.requests.map((r) => r.path)).toContain("/api/auth/google/link");
  });

  test("Google: an old session confirms by email code before connecting", async ({ page }) => {
    await mockApi(page, { user: ada, google: true, fresh: false });
    await page.goto("/account");
    const row = page.locator('[data-method="google"]');
    await row.getByRole("button", { name: "Connect" }).click();
    await expect(row.getByText("For your security, confirm it's you.")).toBeVisible();
    await row.getByRole("button", { name: "Email me a code" }).click();
    await page.getByLabel("6-digit code").fill("419237");
    await expect(row.getByText("Confirmed. You can connect Google now.")).toBeVisible();
    await expect(row.getByRole("button", { name: "Connect" })).toBeFocused();
  });

  test("Google: connected as its address, and Disconnect asks first", async ({ page }) => {
    const api = await mockApi(page, {
      user: ada,
      google: true,
      googleAccount: { email: "ada@gmail.com", connectedAt: Date.now() },
    });
    await page.goto("/account?google=connected");
    const row = page.locator('[data-method="google"]');
    await expect(row).toContainText("Connected as ada@gmail.com");
    await expect(row.getByText("Google connected.")).toBeVisible();
    await expect(page).toHaveURL(/\/account$/);
    await row.getByRole("button", { name: "Disconnect" }).click();
    const dialog = page.getByRole("dialog", { name: "Disconnect Google?" });
    await expect(dialog).toBeVisible();
    await expect(page.getByText("You'll still be able to sign in by email.")).toBeVisible();
    await page
      .locator("wa-dialog[open] .dd-dialog-actions")
      .getByRole("button", { name: "Disconnect" })
      .click();
    await expect(row).toContainText("Not connected");
    await expect(row.getByText("Google disconnected.")).toBeVisible();
    expect(api.requests.map((r) => r.path)).toContain("/api/auth/google/unlink");
  });

  test("Google: says why a Connect came back without connecting", async ({ page }) => {
    await mockApi(page, { user: ada, google: true });
    await page.goto("/account?google_error=google_in_use");
    await expect(
      page.getByText("That Google account already signs in to another Desk Drawer account."),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/account$/);
  });

  test("sign out everywhere asks first", async ({ page }) => {
    const api = await mockApi(page, { user: ada });
    await page.goto("/account");
    await page.getByRole("button", { name: "Sign out everywhere" }).click();
    const dialog = page.getByRole("dialog", { name: "Sign out everywhere?" });
    await expect(dialog).toBeVisible();
    // The buttons are slotted into the dialog's footer (light DOM).
    const actions = page.locator("wa-dialog .dd-dialog-actions");
    await expect(actions.getByRole("button", { name: "Cancel" })).toBeFocused();
    await actions.getByRole("button", { name: "Sign out everywhere" }).click();
    await expect(page.getByRole("heading", { name: "Signed out everywhere" })).toBeVisible();
    expect(api.requests.map((r) => r.path)).toContain("/api/auth/revoke-sessions");
  });
});

test("unknown pages: nothing in this compartment", async ({ page }) => {
  await mockApi(page);
  await page.goto("/nope");
  await expect(page.getByRole("heading", { name: "Nothing in this compartment" })).toBeVisible();
});
