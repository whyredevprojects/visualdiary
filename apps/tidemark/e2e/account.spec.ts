import type { Page } from "@playwright/test";
import {
  answerField,
  api,
  baseURL,
  createUser,
  expect,
  getDay,
  getMe,
  getToday,
  newUser,
  putEntry,
  saveStatus,
  setupUser,
  signIn,
  signInThroughUi,
  test,
} from "./helpers";

test("sign out, then sign in again", async ({ page }) => {
  const user = await createUser(page);
  await page.goto("/settings");
  await expect(page.getByText(user.email)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  // Signed out: a signed-in page sends you to sign-in and back afterwards.
  await page.goto("/journal");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fjournal$/);
  await signInThroughUi(page, { email: user.email, password: "not-the-password" });
  await expect(
    page.getByText("That email and password don't match. Try again, or use a sign-in link."),
  ).toBeVisible();

  await signInThroughUi(page, user);
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByRole("heading", { name: "Journal" })).toBeVisible();
});

test("signing up with an existing email keeps the original account", async ({
  page,
  playwright,
  clientIp,
}) => {
  // The account already exists (say, from Sprint Diary), in another browser.
  const original = newUser("shared");
  const elsewhere = await playwright.request.newContext({
    baseURL: baseURL(),
    extraHTTPHeaders: { "CF-Connecting-IP": clientIp },
  });
  await setupUser(elsewhere, { user: original });
  const { user: account } = await getMe(elsewhere);
  await elsewhere.dispose();

  // Signing up again with a different password looks like it worked (sign-up
  // never reveals who has an account), but the follow-up sign-in can't use
  // the new password: the original account is unchanged.
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Someone Else");
  await page.getByLabel("Email").fill(original.email);
  await page.getByLabel("Password", { exact: true }).fill("a-different-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByText(
      "Couldn't sign you in. If you already have an account with this email, sign in instead or reset your password.",
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up$/);

  await page.getByRole("link", { name: "Sign in" }).click();
  await signInThroughUi(page, original);
  await expect(page).toHaveURL(/\/today$/);
  const me = await getMe(page.request);
  expect(me.user).toEqual(account);
  expect(me.user.name).toBe(original.name);
});

test("another user can't see your days", async ({ page, playwright, clientIp }) => {
  const owner = await playwright.request.newContext({
    baseURL: baseURL(),
    extraHTTPHeaders: { "CF-Connecting-IP": clientIp },
  });
  await setupUser(owner);
  const { date } = await getToday(owner);
  await putEntry(owner, date, "evening", { wentWell: "Owner's private line.", status: "done" });
  expect((await getDay(owner, date)).evening?.wentWell).toBe("Owner's private line.");
  await owner.dispose();

  await createUser(page);
  const day = await getDay(page.request, date);
  expect(day.morning).toBeNull();
  expect(day.evening).toBeNull();
  expect(await api(page.request, "GET", `/entries?from=${date}&to=${date}`)).toEqual([]);
  expect(await api(page.request, "GET", "/entries/search?q=private")).toEqual([]);

  await page.goto(`/journal/${date}`);
  await expect(page.getByText("Nothing written yet.")).toBeVisible();
  await expect(page.getByText("Owner's private line.")).toHaveCount(0);

  // And without any session, the API refuses outright.
  await page.context().clearCookies();
  const res = await page.request.get(`/api/days/${date}`);
  expect(res.status()).toBe(401);
});

/** Makes saving an evening entry fail as if offline, so the text stays on the device. */
async function blockEntrySaves(page: Page) {
  await page.route(/\/api\/days\/[^/]+\/evening$/, (route) =>
    route.request().method() === "PUT" ? route.abort("internetdisconnected") : route.continue(),
  );
}

const draftKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("tm-draft:")));

async function writeUnsyncedEvening(page: Page, text: string) {
  await blockEntrySaves(page);
  await page.goto("/write/evening");
  await answerField(page, "What went well today?").fill(text);
  await expect(saveStatus(page)).toHaveText(
    "Saved on this device. It will sync when you're back online.",
  );
}

test("signing out warns about unsynced writing, then leaves none of it behind", async ({
  page,
}) => {
  await createUser(page);
  await writeUnsyncedEvening(page, "Not synced yet.");
  expect(await draftKeys(page)).toHaveLength(1);

  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign out?" });
  await expect(dialog).toBeVisible();
  await expect(
    page.getByText(
      "You have writing that hasn't synced yet. Signing out removes it from this device.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/settings$/);
  expect(await draftKeys(page)).toHaveLength(1);

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign out anyway" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(await draftKeys(page)).toEqual([]);
});

test("a draft left on a shared browser never reaches the next account", async ({ page }) => {
  const first = await createUser(page);
  const { date } = await getToday(page.request);
  await writeUnsyncedEvening(page, "First account's private words.");
  await page.unroute(/\/api\/days\/[^/]+\/evening$/);

  // The session ends without an explicit sign-out; someone else signs in here.
  await page.context().clearCookies();
  await setupUser(page.request);
  await page.goto("/write/evening");
  await expect(answerField(page, "What went well today?")).toHaveValue("");
  await page.goto("/today");
  await page.waitForLoadState("networkidle");
  expect((await getDay(page.request, date)).evening).toBeNull();
  // Still on the device, for the account that wrote it.
  expect(await draftKeys(page)).toHaveLength(1);

  // The first account signs back in: their own draft syncs.
  await page.context().clearCookies();
  await signIn(page.request, first);
  await page.goto("/today");
  await expect
    .poll(async () => (await getDay(page.request, date)).evening?.wentWell ?? null)
    .toBe("First account's private words.");
  await expect.poll(() => draftKeys(page)).toEqual([]);
});
