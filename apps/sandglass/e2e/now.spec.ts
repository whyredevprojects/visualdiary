import type { WorkDayDto } from "../src/shared/api/common";
import type { NowDto } from "../src/shared/api/now";
import { api, createUser, everyDayFrom, expect, hourNow, test } from "./helpers";

/**
 * Nine hours every day from this hour, so the tests read the same on any
 * weekday and the day's scheduled end is always ahead.
 */
const EVERY_DAY = everyDayFrom(0, 540);

async function today(page: import("@playwright/test").Page): Promise<WorkDayDto> {
  const now = await api<NowDto>(page.request, "GET", "/now");
  const day = now.week.find((d) => d.date === now.today);
  if (!day) throw new Error("today missing");
  return day;
}

test.describe("now", () => {
  test("clock in shows the hours in hand, and Undo takes it back", async ({ page }) => {
    await createUser(page, { settings: EVERY_DAY });
    await page.goto("/now");
    const hero = page.getByRole("region", { name: "Today's hours" });
    await expect(hero).toContainText("all yours");
    await page.getByRole("button", { name: "Clock in" }).click();
    await expect(hero).toContainText("On it since");
    await expect(hero).toHaveAttribute("data-state", "working");
    await expect(page).toHaveTitle(/in hand · Sandglass$/);
    await expect.poll(async () => (await today(page)).segments.length).toBe(1);

    await page.getByRole("button", { name: "Undo" }).last().click();
    await expect(page.getByRole("button", { name: "Clock in" })).toBeVisible();
    await expect.poll(async () => (await today(page)).segments.length).toBe(0);
  });

  test("step out opens the tag sheet after the clock stops; back and done", async ({ page }) => {
    await createUser(page, { settings: EVERY_DAY });
    await page.goto("/now");
    await page.getByRole("button", { name: "Clock in" }).click();
    await expect(page.getByRole("button", { name: "Step out" })).toBeVisible();
    await page.getByRole("button", { name: "Step out" }).click();

    const sheet = page.locator("wa-drawer[open]").filter({ hasText: "Why did you step out?" });
    await expect(sheet.getByRole("radiogroup", { name: "Reason" })).toBeVisible();
    // The clock already stopped behind the sheet.
    await expect(page.getByRole("region", { name: "Today's hours" })).toHaveAttribute(
      "data-state",
      "away",
    );
    await sheet.getByRole("radio", { name: "Errand" }).click();
    await sheet.getByLabel("Why?").fill("post office");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("wa-drawer[open]")).toHaveCount(0);
    await expect
      .poll(async () => (await today(page)).absences[0]?.note ?? null)
      .toBe("post office");

    await page.getByRole("button", { name: "Back to work" }).click();
    await expect(page.getByRole("button", { name: "Done for today" })).toBeVisible();
    await page.getByRole("button", { name: "Done for today" }).click();

    // Leaving with hours still in hand asks once, optionally, why.
    const early = page.locator("wa-drawer[open]").filter({ hasText: "Leaving early?" });
    await expect(early.getByRole("radiogroup", { name: "Reason" })).toBeVisible();
    await early.getByRole("radio", { name: "Appointment" }).click();
    await early.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("wa-drawer[open]")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Today's hours" })).toContainText(
      "Wrapped for today",
    );
    const day = await today(page);
    expect(day.closedAt).not.toBeNull();
    expect(day.shortfallTagId).not.toBeNull();

    // A quiet Back to work after Done.
    await expect(page.getByRole("button", { name: "Back to work" })).toBeVisible();
  });

  test("a deep link in a browser tab asks first, then performs its action once", async ({
    page,
  }) => {
    await createUser(page, { settings: EVERY_DAY });
    await page.goto("/now?do=clock_in");
    await expect(page).toHaveURL(/\/now$/);
    // Any site can link here, so outside the installed app it needs a tap.
    await expect(page.locator("wa-toast-item").getByText("Clock in now?")).toBeVisible();
    expect((await today(page)).segments).toHaveLength(0);
    await page.getByRole("button", { name: "Yes" }).click();
    await expect(page.getByRole("region", { name: "Today's hours" })).toContainText("On it since");
    await expect.poll(async () => (await today(page)).segments.length).toBe(1);
    await page.reload();
    await expect(page.getByRole("button", { name: "Step out" })).toBeVisible();
    expect((await today(page)).segments).toHaveLength(1);
  });

  test("punches made offline sync when the connection is back", async ({ page, context }) => {
    await createUser(page, { settings: EVERY_DAY });
    await page.goto("/now");
    await expect(page.getByRole("button", { name: "Clock in" })).toBeVisible();
    await context.setOffline(true);
    await page.getByRole("button", { name: "Clock in" }).click();
    await expect(page.getByRole("region", { name: "Today's hours" })).toContainText("On it since");
    await expect(page.locator(".sg-now-sync")).toContainText("will sync");
    await context.setOffline(false);
    await expect.poll(async () => (await today(page)).segments.length).toBe(1);
    await expect(page.locator(".sg-now-sync")).toBeHidden();
  });

  test("done with time left after the scheduled end skips the sheet and says what was left", async ({
    page,
  }) => {
    // A one-hour day that started two hours ago has ended; the work day starts at 04:00.
    test.skip((hourNow() - 4 + 24) % 24 < 2, "no ended day this early in the work day");
    await createUser(page, { settings: everyDayFrom(2, 60) });
    await page.goto("/now");
    await page.getByRole("button", { name: "Clock in" }).click();
    await expect.poll(async () => (await today(page)).segments.length).toBe(1);
    await page.getByRole("button", { name: "Done for today" }).click();

    await expect(
      page
        .locator("wa-toast-item")
        .getByText(
          /Done for today at .+ · 1:00 left\. (Better luck tomorrow\.|Some days run short\.|Fresh start tomorrow\.)/,
        ),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Today's hours" })).toContainText(
      "Wrapped for today",
    );
    await expect(page.locator("wa-drawer[open]")).toHaveCount(0);
    await expect.poll(async () => (await today(page)).closedAt).not.toBeNull();
  });
});
