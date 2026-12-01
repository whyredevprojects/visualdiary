import type { Page } from "@playwright/test";
import type { TodayDto } from "../src/shared/api";
import type { PeriodType } from "../src/shared/domain";
import { reviewOpenDate, reviewWindow, shiftPeriod } from "../src/shared/periods";
import { ALL_DAYS, createUser, expect, getToday, TIME_ZONE, test } from "./helpers";

const openKinds = async (request: Parameters<typeof getToday>[0]) =>
  (await getToday(request)).openReviews.map((r) => r.periodType);

/** The period Today's card shows for a kind: the newest open one not done. */
function shownKey(today: TodayDto, type: PeriodType): string {
  const key = today.openReviews.find(
    (r) => r.periodType === type && r.status !== "done",
  )?.periodKey;
  if (!key) throw new Error(`Expected an open ${type} review`);
  return key;
}

/** "Friday 4 December" (with the year when it isn't this year). */
function longDate(iso: string, today: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(iso.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}),
    timeZone: "UTC",
  })
    .format(new Date(`${iso}T00:00:00Z`))
    .replace(",", "");
}

/**
 * What the skipped line says about the next period, worked out from the
 * clock (the test user's zone and every day working), so the assertion
 * holds whatever day the suite runs.
 */
function nextSentence(type: PeriodType, key: string, today: string): string {
  const next = shiftPeriod(type, key, 1);
  if (reviewWindow(type, next, TIME_ZONE, ALL_DAYS, Date.now()).state !== "not_open") {
    return "The next one is already open.";
  }
  const opens = reviewOpenDate(type, next, ALL_DAYS);
  if (opens <= today) return "The next one opens today at noon.";
  return `The next one opens ${longDate(opens, today)}.`;
}

const card = (page: Page, review: "Review the week" | "Review the month") =>
  page.locator("wa-card", { has: page.getByRole("button", { name: review }) });

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("skipping a week's review, with Undo, until the next week", async ({ page }) => {
  await createUser(page);
  // Last week's review is open all of this week, so there is always one.
  const before = await getToday(page.request);
  const key = shownKey(before, "week");

  await page.goto("/today");
  const reviewWeek = page.getByRole("button", { name: "Review the week" });
  await expect(reviewWeek).toBeVisible();
  // The card's own period, which may be last week's, names the button.
  const title = (await card(page, "Review the week").getByRole("heading").textContent()) ?? "";
  expect(title).toMatch(/^Week \d+ · /);

  const skip = page.getByRole("button", { name: `Skip the review of ${title}` });
  await skip.click();
  const line = page.locator(".tm-done-line", { hasText: `Skipped the review of ${title}` });
  await expect(line).toHaveText(
    new RegExp(
      `Skipped the review of ${escapeRe(title)}\\. ${escapeRe(nextSentence("week", key, before.date))}`,
    ),
  );
  await expect(line).toBeFocused();
  await expect(reviewWeek).toHaveCount(0);
  expect(await openKinds(page.request)).not.toContain("week");

  // Undo brings the card back, with focus on its Skip button.
  await line.getByRole("button", { name: "Undo" }).click();
  await expect(reviewWeek).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(skip).toBeFocused();
  expect(await openKinds(page.request)).toContain("week");

  // Skipped again, it stays skipped after a reload, without the Undo line.
  await skip.click();
  await expect(line).toBeFocused();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review the month" })).toBeVisible();
  await expect(line).toHaveCount(0);
  await expect(reviewWeek).toHaveCount(0);

  // The review itself is still there to write.
  await page.goto(`/review/week/${key}`);
  await expect(page.getByRole("heading", { name: "What went well this week?" })).toBeVisible();
});

test("skipping a month's review leaves the week's alone", async ({ page }) => {
  await createUser(page);
  // Last month's review stays open all of this month, so both kinds show.
  const before = await getToday(page.request);
  const key = shownKey(before, "month");
  await page.goto("/today");
  const reviewWeek = page.getByRole("button", { name: "Review the week" });
  const reviewMonth = page.getByRole("button", { name: "Review the month" });
  await expect(reviewWeek).toBeVisible();
  await expect(reviewMonth).toBeVisible();
  const title = (await card(page, "Review the month").getByRole("heading").textContent()) ?? "";
  expect(title).toMatch(/^[A-Z][a-z]+ \d{4}$/);

  await page.getByRole("button", { name: `Skip the review of ${title}` }).click();
  const monthly = page.locator(".tm-done-line", { hasText: `Skipped the review of ${title}` });
  await expect(monthly).toHaveText(
    new RegExp(
      `Skipped the review of ${escapeRe(title)}\\. ${escapeRe(nextSentence("month", key, before.date))}`,
    ),
  );
  await expect(monthly).toBeFocused();
  await expect(reviewMonth).toHaveCount(0);
  await expect(reviewWeek).toBeVisible();
  expect(await openKinds(page.request)).toEqual(expect.not.arrayContaining(["month"]));
  expect(await openKinds(page.request)).toContain("week");

  await page.reload();
  await expect(reviewWeek).toBeVisible();
  await expect(reviewMonth).toHaveCount(0);
  await expect(monthly).toHaveCount(0);
});

test("a skip that fails to save keeps the card", async ({ page }) => {
  await createUser(page);
  await page.route("**/api/reviews/*/*/skip", (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  await page.goto("/today");
  const reviewWeek = page.getByRole("button", { name: "Review the week" });
  await expect(reviewWeek).toBeVisible();
  await card(page, "Review the week")
    .getByRole("button", { name: /^Skip the review of / })
    .click();
  await expect(
    page.locator("wa-toast-item", { hasText: "Couldn't skip that just now." }),
  ).toBeVisible();
  await expect(reviewWeek).toBeVisible();
  await expect(page.locator(".tm-done-line", { hasText: "Skipped" })).toHaveCount(0);
});
