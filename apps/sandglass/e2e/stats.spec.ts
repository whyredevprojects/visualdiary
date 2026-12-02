import { addDays, localDate, weekStartOf, zonedTimeToUtc } from "@workspace/dates";
import type { TagDto } from "../src/shared/api";
import { api, createUser, expect, TIME_ZONE, test } from "./helpers";

/** Monday of last week in the test zone, so every seeded day has rolled over. */
function lastMonday(): string {
  return addDays(weekStartOf(localDate(Date.now(), TIME_ZONE), 1), -7);
}

const at = (date: string, time: string) => zonedTimeToUtc(date, time, TIME_ZONE);

test.describe("stats", () => {
  test("shows a past week's tiles, hours per day and lost time by tag", async ({ page }) => {
    const mon = lastMonday();
    const tue = addDays(mon, 1);
    await createUser(page, { settings: { trackingSince: mon } });
    const tags = await api<TagDto[]>(page.request, "GET", "/tags");
    const errand = tags.find((t) => t.name === "Errand");
    await api(page.request, "POST", `/days/${mon}/segments`, {
      start: at(mon, "09:00"),
      end: at(mon, "18:30"),
    });
    for (const [from, to] of [
      ["09:00", "12:00"],
      ["13:00", "16:00"],
    ] as const) {
      await api(page.request, "POST", `/days/${tue}/segments`, {
        start: at(tue, from),
        end: at(tue, to),
      });
    }
    await api(page.request, "POST", `/days/${tue}/absences`, {
      start: at(tue, "12:00"),
      end: at(tue, "13:00"),
      tagId: errand?.id ?? null,
    });

    await page.goto(`/stats?range=week&key=${mon}`);
    await expect(page.getByText("Week", { exact: true }).first()).toBeVisible();
    // Mon 9:30 + Tue 6:00 = 15.50 h credited; Wed–Fri were missed, so the
    // whole 40-hour week counts.
    const credited = page.locator(".sg-stats-tile").filter({ hasText: "Credited" });
    await expect(credited).toContainText("15.50");
    await expect(credited).toContainText("of 40.00 h · 24:30 behind");
    await expect(
      page.locator(".sg-stats-tile").filter({ hasText: "Days on target" }),
    ).toContainText("of 5 working days");

    const hours = page.getByRole("group", { name: /Hours per day/ });
    await hours.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".sg-stats-readout").first()).toContainText(
      "9.50 h of 9.00 h · +0:30 over",
    );

    const lost = page.locator(".sg-stats-card").filter({ hasText: "Lost time by tag" });
    await expect(lost).toContainText("Errand");
    await expect(lost).toContainText("1.00 h");
    await expect(lost).toContainText("1 time · avg 1:00");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(new RegExp(`key=${addDays(mon, 7)}`));
    await page.getByRole("radio", { name: "Month" }).click();
    await expect(page).toHaveURL(/range=month/);
    await expect(page.locator(".sg-stats-card").filter({ hasText: "Hours per day" })).toBeVisible();
    await page.getByRole("radio", { name: "All time" }).click();
    await expect(page.locator(".sg-stats-card").filter({ hasText: "Records" })).toContainText(
      "Longest day",
    );
  });
});
