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
  // Signed out of every app in the suite; Tidemark shows its landing page.
  await expect(page).toHaveURL(`${baseURL()}/`);
  await expect(page.getByRole("link", { name: "Start reflecting" })).toBeVisible();
  expect((await page.request.get("/api/me")).status()).toBe(401);

  // Signed out: a signed-in page sends you to the login page and back afterwards.
  await page.goto("/journal?from=nav");
  await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2Fjournal%3Ffrom%3Dnav$/);
  await signInThroughUi(page, user);
  await expect(page).toHaveURL(/\/journal\?from=nav$/);
  await expect(page.getByRole("heading", { name: "Journal" })).toBeVisible();
});

test("old sign-in URLs and emailed links go to the central login", async ({ page }) => {
  await page.goto("/sign-in?next=%2Fjournal");
  await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2Fjournal$/);
  await page.goto("/sign-up");
  await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2F&mode=signup$/);
  await page.goto("/forgot-password");
  await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2F$/);

  // A link emailed before the cutover: the token rides along in the fragment
  // (to the central confirm page in production; the dev form here).
  await page.goto("/auth/confirm#token=abc123");
  await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2F#token=abc123$/);
  await expect(page.getByRole("heading", { name: "Dev sign-in" })).toBeVisible();
});

test("signing in elsewhere as someone else replaces what this browser showed", async ({ page }) => {
  const first = await createUser(page);
  await page.goto("/settings");
  await expect(page.getByText(first.email)).toBeVisible();
  const lastUser = () => page.evaluate(() => localStorage.getItem("accounts:last-user-id"));
  const firstId = (await getMe(page.request)).user.id;
  expect(await lastUser()).toBe(firstId);

  // Another Desk Drawer app signs this browser in as someone else (same cookie).
  await page.context().clearCookies();
  const second = await setupUser(page.request);
  await page.reload();
  await expect(page.getByText(second.email)).toBeVisible();
  await expect(page.getByText(first.email)).toHaveCount(0);
  expect(await lastUser()).toBe((await getMe(page.request)).user.id);
  expect(await lastUser()).not.toBe(firstId);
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
  await expect(page).toHaveURL(`${baseURL()}/`);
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
