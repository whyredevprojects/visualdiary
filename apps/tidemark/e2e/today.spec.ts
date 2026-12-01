import { createUser, expect, getToday, test } from "./helpers";

const openKinds = async (request: Parameters<typeof getToday>[0]) =>
  (await getToday(request)).openReviews.map((r) => r.periodType);

test("skipping this week's review, with Undo, until the next week", async ({ page }) => {
  await createUser(page);
  // Last week's review is open all of this week, so there is always one.
  const before = await getToday(page.request);
  const key = before.openReviews
    .filter((r) => r.periodType === "week")
    .map((r) => r.periodKey)
    .sort()
    .at(-1);
  if (!key) throw new Error("Expected an open weekly review");

  await page.goto("/today");
  const reviewWeek = page.getByRole("button", { name: "Review the week" });
  await expect(reviewWeek).toBeVisible();

  const skip = page.getByRole("button", { name: "Skip this week's review" });
  await skip.click();
  const line = page.locator(".tm-done-line", { hasText: "Skipped this week's review" });
  await expect(line).toHaveText(
    /Skipped this week's review\. The next one shows up after next week\./,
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

test("skipping this month's review leaves the week's alone", async ({ page }) => {
  await createUser(page);
  // Last month's review stays open all of this month, so both kinds show.
  await page.goto("/today");
  const reviewWeek = page.getByRole("button", { name: "Review the week" });
  const reviewMonth = page.getByRole("button", { name: "Review the month" });
  await expect(reviewWeek).toBeVisible();
  await expect(reviewMonth).toBeVisible();

  await page.getByRole("button", { name: "Skip this month's review" }).click();
  const monthly = page.locator(".tm-done-line", { hasText: "Skipped this month's review" });
  await expect(monthly).toHaveText(
    /Skipped this month's review\. The next one shows up after next month\./,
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
  await page.getByRole("button", { name: "Skip this week's review" }).click();
  await expect(
    page.locator("wa-toast-item", { hasText: "Couldn't skip that just now." }),
  ).toBeVisible();
  await expect(reviewWeek).toBeVisible();
  await expect(page.locator(".tm-done-line", { hasText: "Skipped" })).toHaveCount(0);
});
