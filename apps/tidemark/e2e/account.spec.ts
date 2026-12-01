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
  latestEmail,
  newUser,
  putEntry,
  requestCodeThroughUi,
  requestSignInEmail,
  saveStatus,
  setupUser,
  signIn,
  signInDetails,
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
  const email = await requestCodeThroughUi(page, user);
  const { code } = signInDetails(email);
  expect(email.subject).toBe("Sign in to Tidemark");
  expect(email.text).toContain("click the link, or enter this code");

  // A wrong code is refused in place; six digits submit on their own.
  await page.getByLabel("Code").fill(code === "000000" ? "111111" : "000000");
  await expect(page.getByRole("alert")).toHaveText("That code isn't right, or it has expired.");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fjournal$/);

  await page.getByLabel("Code").fill(code);
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByRole("heading", { name: "Journal" })).toBeVisible();
});

test("signing in with the emailed link creates the account and starts onboarding", async ({
  page,
}) => {
  const user = newUser("link");
  await page.goto("/sign-in");
  const email = await requestCodeThroughUi(page, user);
  const { link, code } = signInDetails(email);

  // The link opens a confirm page that does nothing on its own (link
  // scanners open links too), and the token leaves the address bar.
  expect(link).toMatch(/\/auth\/confirm#token=/);
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Sign in to Tidemark" })).toBeVisible();
  // The link's account isn't claimed before it's used (it may not be ours).
  await expect(page.getByText(user.email)).toHaveCount(0);
  await expect(page).toHaveURL(/\/auth\/confirm$/);
  await page.waitForTimeout(500);
  expect((await page.request.get("/api/me")).status()).toBe(401);

  // A scanner's GET of the old-style verify URL doesn't use it either.
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token") ?? "";
  const scanned = await page.request.get(`/api/auth/magic-link/verify?token=${token}`, {
    maxRedirects: 0,
  });
  expect(scanned.status()).toBe(302);
  expect((await page.request.get("/api/me")).status()).toBe(401);

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/welcome$/);
  expect((await getMe(page.request)).user.email).toBe(user.email);

  // The link works once: the second time, the page offers the code instead.
  await page.context().clearCookies();
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("This link has already been used or has expired.")).toBeVisible();
  // (Signing in cleared the remembered address, so it's typed here.)
  await page.getByLabel("Email").fill(user.email);
  // Using the link didn't burn the code.
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Sign in with the code" }).click();
  await expect(page).toHaveURL(/\/welcome$/);
});

test("a link for someone else's account says whose account you're now in", async ({ page }) => {
  // This browser asked to sign in as `me`…
  const me = newUser("me");
  await page.goto("/sign-in");
  await requestCodeThroughUi(page, me);
  // …but opens a link for `other` (say, sent by them: login CSRF).
  const other = newUser("other");
  const { link } = signInDetails(await requestSignInEmail(page.request, other));
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("alert")).toContainText(`You're now signed in as ${other.email}.`);
  await expect(page).toHaveURL(/\/auth\/confirm$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect((await page.request.get("/api/me")).status()).toBe(401);
});

test("signing up with an existing email signs into the original account and keeps its name", async ({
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

  // "Signing up" again is the same email-a-link-and-code flow; it signs in to
  // the existing account rather than creating another or renaming it.
  const earlier = await latestEmail(page.request, original.email);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Someone Else");
  await page.getByLabel("Email").fill(original.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("We sent a link and a 6-digit code to")).toBeVisible();
  const { code } = signInDetails(await latestEmail(page.request, original.email, earlier));
  await page.getByLabel("Code").fill(code);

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
