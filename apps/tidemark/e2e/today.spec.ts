import { createUser, expect, getMe, test } from "./helpers";

test("hiding the weekly review card turns its nudge off, with Undo and a way back", async ({
  page,
}) => {
  await createUser(page);
  // Last week's review is open all of this week, so there is always one.
  await page.goto("/today");
  const reviewWeek = page.getByRole("button", { name: "Review the week" });
  await expect(reviewWeek).toBeVisible();

  const hide = page.getByRole("button", { name: "Hide weekly reviews" });
  await hide.click();
  const hidden = page.locator(".tm-done-line", { hasText: "Weekly reviews are hidden" });
  await expect(hidden).toBeVisible();
  await expect(hidden).toBeFocused();
  await expect(reviewWeek).toHaveCount(0);
  let settings = (await getMe(page.request)).settings;
  expect(settings.reviewsOnToday.week).toBe(false);
  expect(settings.reviewsOnToday.month).toBe(true);
  expect(settings.nudges.weekly.enabled).toBe(false);

  // Undo restores the card and the nudge.
  await hidden.getByRole("button", { name: "Undo" }).click();
  await expect(reviewWeek).toBeVisible();
  await expect(hidden).toHaveCount(0);
  // Focus lands on the restored card's Hide button, not the page body.
  await expect(hide).toBeFocused();
  settings = (await getMe(page.request)).settings;
  expect(settings.reviewsOnToday.week).toBe(true);
  expect(settings.nudges.weekly.enabled).toBe(true);

  // Hidden again, it stays hidden after a reload, without the Undo line.
  await hide.click();
  await expect(hidden).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(hidden).toHaveCount(0);
  await expect(reviewWeek).toHaveCount(0);

  // Settings is where it comes back.
  await page.goto("/settings#reviews");
  const reviews = page.getByRole("region", { name: "Reviews" });
  const weekly = reviews.getByRole("switch", { name: "Show the weekly review on Today" });
  await expect(weekly).not.toBeChecked();
  await expect(
    reviews.getByRole("switch", { name: "Show the monthly review on Today" }),
  ).toBeChecked();
  await weekly.click({ force: true }); // wa-switch hides its own input
  await expect(weekly).toBeChecked();
  await expect
    .poll(async () => (await getMe(page.request)).settings.reviewsOnToday.week)
    .toBe(true);
  // Turning the card back on leaves the nudge alone.
  expect((await getMe(page.request)).settings.nudges.weekly.enabled).toBe(false);

  await page.goto("/");
  await expect(reviewWeek).toBeVisible();
});

test("both kinds can be hidden, each with its own line and switch", async ({ page }) => {
  await createUser(page);
  // Last month's review stays open all of this month, so both kinds show.
  await page.goto("/today");
  const reviewWeek = page.getByRole("button", { name: "Review the week" });
  const reviewMonth = page.getByRole("button", { name: "Review the month" });
  await expect(reviewWeek).toBeVisible();
  await expect(reviewMonth).toBeVisible();

  await page.getByRole("button", { name: "Hide monthly reviews" }).click();
  const monthly = page.locator(".tm-done-line", { hasText: "Monthly reviews are hidden" });
  await expect(monthly).toBeFocused();
  await expect(reviewMonth).toHaveCount(0);
  await expect(reviewWeek).toBeVisible();

  await page.getByRole("button", { name: "Hide weekly reviews" }).click();
  const weekly = page.locator(".tm-done-line", { hasText: "Weekly reviews are hidden" });
  await expect(weekly).toBeFocused();
  await expect(monthly).toBeVisible();
  await expect(reviewWeek).toHaveCount(0);

  const { settings } = await getMe(page.request);
  expect(settings.reviewsOnToday).toEqual({ week: false, month: false });
  expect(settings.nudges.weekly.enabled).toBe(false);
  expect(settings.nudges.monthly.enabled).toBe(false);

  await monthly.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings#reviews$/);
  const reviews = page.getByRole("region", { name: "Reviews" });
  await expect(
    reviews.getByRole("switch", { name: "Show the weekly review on Today" }),
  ).not.toBeChecked();
  await expect(
    reviews.getByRole("switch", { name: "Show the monthly review on Today" }),
  ).not.toBeChecked();
});
