import type { Page } from "@playwright/test";
import type { MeDto } from "../src/shared/api";
import {
  createUser,
  expect,
  getJottings,
  getMe,
  getReview,
  getToday,
  putEntry,
  putJotting,
  signInThroughUi,
  test,
} from "./helpers";

/*
 * Jottings: short notes made during the day (UX spec §10). Captured on
 * Today, listed on Today and the day view, read-only on the evening write
 * screen and in the weekly pre-read, and found by Journal search.
 */

const trigger = (page: Page) => page.getByRole("button", { name: "Jot something down" });
const composer = (page: Page) => page.getByRole("dialog", { name: "Jot something down" });
const jottingBox = (page: Page) => page.getByRole("textbox", { name: "Your jotting" });
const rows = (page: Page) => page.locator(".tm-jottings .tm-jot-row");
const todayStatus = (page: Page) => page.locator(".tm-jottings .tm-status");
const draftKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("tm-draft:")));

/**
 * Jottings stamped a second apart, oldest first. Only seconds back, so they
 * stay on today even when the suite runs just after the 04:00 rollover.
 */
async function seed(page: Page, texts: readonly string[]) {
  const now = Date.now();
  for (const [i, text] of texts.entries()) {
    await putJotting(page.request, { text, occurredAt: now - (texts.length - i) * 1000 });
  }
}

/** Lets the next `times` creates reach the server but loses their responses. */
async function loseCreateResponses(page: Page, times: number) {
  await page.route(
    "**/api/jottings/*",
    async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await route.fetch();
      await route.abort("connectionreset");
    },
    { times },
  );
}

test("jot from Today: Ctrl+Enter saves, the row appears and focus returns", async ({ page }) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  await page.goto("/today");
  // Nothing jotted yet: just the control, no heading.
  await expect(page.getByRole("heading", { name: "Jotted today" })).toHaveCount(0);

  await trigger(page).click();
  await expect(composer(page)).toBeVisible();
  await expect(jottingBox(page)).toBeFocused();
  await jottingBox(page).fill("Standup ran long, feeling flat");
  await jottingBox(page).press("Control+Enter");

  await expect(composer(page)).toBeHidden();
  await expect(page.getByRole("heading", { name: "Jotted today" })).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Standup ran long, feeling flat");
  await expect(rows(page).first().locator("time")).toHaveText(/^\d{1,2}:\d{2}$/);
  await expect(todayStatus(page)).toHaveText("Saved");
  await expect(trigger(page)).toBeFocused();
  const saved = await getJottings(page.request, date);
  expect(saved.map((j) => j.text)).toEqual(["Standup ran long, feeling flat"]);
});

test("saving nothing asks for a few words and creates nothing", async ({ page }) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  await page.goto("/today");
  await trigger(page).click();
  await jottingBox(page).fill("   ");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Write a few words first." }),
  ).toBeVisible();
  await expect(composer(page)).toBeVisible();
  expect(await getJottings(page.request, date)).toEqual([]);
});

test("more than three collapse to the latest three", async ({ page }) => {
  await createUser(page);
  await seed(page, ["one", "two", "three", "four", "five"]);
  await page.goto("/today");
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText("three");

  const more = page.getByRole("button", { name: "Show 2 earlier" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(rows(page)).toHaveCount(5);
  const fewer = page.getByRole("button", { name: "Show fewer" });
  await expect(fewer).toHaveAttribute("aria-expanded", "true");
  await fewer.click();
  await expect(rows(page)).toHaveCount(3);
});

test("edit a jotting from its row", async ({ page }) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  await seed(page, ["Dreading the 1:1"]);
  await page.goto("/today");
  await page.getByRole("button", { name: /^Edit jotting from \d/ }).click();
  const dialog = page.getByRole("dialog", { name: "Edit jotting" });
  await expect(dialog).toBeVisible();
  await expect(page.getByText(/^Jotted at \d{1,2}:\d{2}$/)).toBeVisible();
  await expect(jottingBox(page)).toHaveValue("Dreading the 1:1");
  await jottingBox(page).fill("The 1:1 went fine");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(rows(page).first()).toContainText("The 1:1 went fine");
  expect((await getJottings(page.request, date))[0]?.text).toBe("The 1:1 went fine");
});

test("delete asks first, with Cancel focused, then removes it", async ({ page }) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  await seed(page, ["Delete me"]);
  await page.goto("/today");
  await page.getByRole("button", { name: /^Edit jotting from/ }).click();
  await page.getByRole("button", { name: "Delete" }).click();

  const confirm = page.getByRole("dialog", { name: "Delete jotting" });
  await expect(confirm).toBeVisible();
  await expect(
    page.getByText(
      "Delete this jotting? This can't be undone. Any coach note that drew on it is removed too.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.getByRole("button", { name: "Delete", exact: true }).click();

  await expect(confirm).toBeHidden();
  await expect(rows(page)).toHaveCount(0);
  await expect(todayStatus(page)).toHaveText("Deleted.");
  await expect(trigger(page)).toBeFocused();
  expect(await getJottings(page.request, date)).toEqual([]);
});

test("keep a jotting from the coach", async ({ page }) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  // A configured coach, faked at the network layer (as in coach.spec.ts):
  // the switch only shows when there is a coach to keep it from.
  await page.route("**/api/me", async (route) => {
    const res = await route.fetch();
    const me = (await res.json()) as MeDto;
    await route.fulfill({
      response: res,
      json: { ...me, coach: { ...me.coach, configured: true, enabled: true } },
    });
  });
  await page.goto("/today");
  await trigger(page).click();
  await jottingBox(page).fill("Annoyed at the reorg news");
  const keep = page.getByRole("switch", { name: "Keep from the coach" });
  await keep.click({ force: true }); // wa-switch hides its own input
  await expect(keep).toBeChecked();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(composer(page)).toBeHidden();
  await expect(rows(page).first()).toContainText("Kept from the coach");
  expect((await getJottings(page.request, date))[0]?.private).toBe(true);
});

test("/jot opens Today with the composer, once", async ({ page }) => {
  await createUser(page);
  await page.goto("/jot");
  await expect(page).toHaveURL(/\/today$/);
  await expect(composer(page)).toBeVisible();
  await expect(jottingBox(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(composer(page)).toBeHidden();
  await expect(trigger(page)).toBeFocused();

  await page.reload();
  await expect(trigger(page)).toBeVisible();
  await expect(composer(page)).toBeHidden();
});

// Signs in on the dev sign-in form (the fake accounts service); `next` survives it.
test("/jot signed out goes through sign-in, then opens the composer", async ({ page }) => {
  const user = await createUser(page);
  await page.context().clearCookies();
  await page.goto("/jot");
  await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2Fjot$/);
  await signInThroughUi(page, user);
  await expect(page).toHaveURL(/\/today$/);
  await expect(composer(page)).toBeVisible();
});

test("offline, a jotting is kept on the device and syncs when back online", async ({
  page,
  context,
}) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  const { user } = await getMe(page.request);
  await page.goto("/today");
  await expect(trigger(page)).toBeVisible();

  await context.setOffline(true);
  await trigger(page).click();
  await jottingBox(page).fill("Jotted on the train with no signal");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(composer(page)).toBeHidden();
  await expect(todayStatus(page)).toHaveText(
    "Saved on this device. It will sync when you're back online.",
  );
  await expect(rows(page).first()).toContainText("On this device");
  const kept = await draftKeys(page);
  const prefix = `tm-draft:u:${encodeURIComponent(user.id)}:jotting:`;
  expect(kept).toHaveLength(1);
  expect(kept[0]?.startsWith(prefix)).toBe(true);
  const id = kept[0]?.slice(prefix.length);

  await context.setOffline(false);
  await expect(rows(page).first()).not.toContainText("On this device");
  await expect
    .poll(async () => (await getJottings(page.request, date)).map((j) => [j.id, j.text]))
    .toEqual([[id, "Jotted on the train with no signal"]]);
  await expect.poll(() => draftKeys(page)).toEqual([]);
});

test("a lost response while online is kept on the device and synced at once", async ({ page }) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  await page.goto("/today");
  await loseCreateResponses(page, 1);
  await trigger(page).click();
  await jottingBox(page).fill("Saved, but the answer got lost");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(composer(page)).toBeHidden();
  // No "online" event comes, yet the copy syncs and the marker goes.
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).not.toContainText("On this device");
  await expect.poll(() => draftKeys(page)).toEqual([]);
  expect((await getJottings(page.request, date)).map((j) => j.text)).toEqual([
    "Saved, but the answer got lost",
  ]);
});

test("deleting an unsynced jotting whose create landed deletes it on the server too", async ({
  page,
}) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  await page.goto("/today");
  // The create lands but neither it nor the immediate sync hears back.
  await loseCreateResponses(page, 2);
  await trigger(page).click();
  await jottingBox(page).fill("Landed, then deleted");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(rows(page).first()).toContainText("On this device");
  await expect.poll(async () => (await getJottings(page.request, date)).length).toBe(1);

  await page.getByRole("button", { name: /^Edit jotting from/ }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Delete this jotting? This can't be undone.")).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect.poll(async () => (await getJottings(page.request, date)).length).toBe(0);
  await expect.poll(() => draftKeys(page)).toEqual([]);
  // A reload doesn't bring it back.
  await page.reload();
  await expect(trigger(page)).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test("the counter shows near the limit, and the limit holds", async ({ page }) => {
  await createUser(page);
  await page.goto("/today");
  await trigger(page).click();
  const field = page.locator("wa-textarea.tm-jot-field");
  await jottingBox(page).fill("x".repeat(850));
  await expect(field).not.toHaveAttribute("with-count");
  await jottingBox(page).fill("x".repeat(950));
  await expect(field).toHaveAttribute("with-count");
  await expect(field.locator("[part='count']")).toContainText("50");
  await jottingBox(page).fill("x".repeat(1000));
  await jottingBox(page).press("End");
  await jottingBox(page).pressSequentially("yz");
  await expect(jottingBox(page)).toHaveValue("x".repeat(1000));
});

test("text that matches the safety backstop shows the support card, and is saved", async ({
  page,
}) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  await page.goto("/today");
  await trigger(page).click();
  await jottingBox(page).fill("Some days I want to die.");
  await page.getByRole("button", { name: "Save" }).click();

  const saved = page.getByRole("dialog", { name: "Saved" });
  await expect(saved).toBeVisible();
  const heading = page.getByRole("heading", { name: "You don't have to carry this alone" });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.getByRole("link", { name: "Need to talk to someone?" })).toBeVisible();
  expect((await getJottings(page.request, date)).map((j) => j.text)).toEqual([
    "Some days I want to die.",
  ]);
  // The footer's Close (the dialog's own × is also called Close).
  await page.locator(".tm-jot-dialog [slot='footer'] wa-button", { hasText: "Close" }).click();
  await expect(saved).toBeHidden();
  await expect(heading).toHaveCount(0);
});

test("at the day's cap the control gives way to a quiet line", async ({ page }) => {
  await createUser(page);
  await seed(
    page,
    Array.from({ length: 50 }, (_, i) => `Jotting ${i + 1}`),
  );
  await page.goto("/today");
  await expect(
    page.getByText(
      "That's as many jottings as one day holds. Your evening reflection is still open.",
    ),
  ).toBeVisible();
  await expect(trigger(page)).toHaveCount(0);
});

test("a jotting shows on its day, the evening screen, the weekly pre-read and in search", async ({
  page,
}) => {
  await createUser(page);
  const today = await getToday(page.request);
  // A day in the newest open week that is also editable (as in review.spec.ts).
  const key = today.openReviews
    .filter((r) => r.periodType === "week")
    .map((r) => r.periodKey)
    .sort()
    .at(-1);
  if (!key) throw new Error("Expected an open weekly review");
  const detail = await getReview(page.request, key);
  const [day = today.date] = [detail.to, today.date].sort();
  const text = "Paired with Sam on the parser, felt good";
  // Noon in Amsterdam that day (the server clamps a future time to now).
  await putJotting(page.request, { text, occurredAt: Date.parse(`${day}T11:00:00Z`) });
  await putEntry(page.request, day, "morning", {
    form: "full",
    wentWell: "Morning went well.",
    status: "done",
  });

  // Day view: between the morning and the evening.
  await page.goto(`/journal/${day}`);
  const section = page.getByRole("region", { name: "Jottings" });
  await expect(section).toContainText(text);
  const morningBox = await page.locator("wa-card.tm-entry-card").first().boundingBox();
  const sectionBox = await section.boundingBox();
  const eveningBox = await page.getByRole("button", { name: "Write the evening" }).boundingBox();
  expect(morningBox && sectionBox && eveningBox).toBeTruthy();
  expect(morningBox?.y ?? 0).toBeLessThan(sectionBox?.y ?? 0);
  expect(sectionBox?.y ?? 0).toBeLessThan(eveningBox?.y ?? 0);

  // Evening write screen: read-only, open on desktop.
  await page.goto(`/write/evening/${day}`);
  const earlier = page.locator("wa-details.tm-earlier-jots");
  await expect(earlier.getByText(/^(Earlier today|That day) you jotted$/)).toBeVisible();
  await expect(earlier).toHaveAttribute("open", "");
  await expect(earlier).toContainText(text);
  await expect(earlier.getByRole("button", { name: /jotting from/ })).toHaveCount(0);

  // Weekly review pre-read: under its day.
  await page.goto(`/review/week/${key}`);
  const preRead = page.locator("wa-details.tm-preread");
  await expect(preRead.locator(".tm-preread-day", { hasText: text })).toContainText(
    "Went well: Morning went well.",
  );

  // Journal: a count on the day, and search finds it as a jotting card.
  await page.goto(`/journal?month=${day.slice(0, 7)}`);
  await expect(page.getByRole("link", { name: "1 jotting" })).toHaveAttribute(
    "href",
    `/journal/${day}`,
  );
  await page.getByRole("searchbox", { name: "Search your journal" }).fill("with Sam");
  await expect(page.getByText("One result")).toBeVisible();
  const card = page.locator(".tm-jot-card");
  await expect(card).toContainText(/^Jotting · /);
  await expect(card).toContainText(text);
  await card.click();
  await expect(page).toHaveURL(new RegExp(`/journal/${day}$`));
});
