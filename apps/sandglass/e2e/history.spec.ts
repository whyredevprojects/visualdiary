import { addDays } from "@workspace/dates";
import { workDateOf } from "../src/shared/domain";
import { createUser, expect, getDay, TIME_ZONE, test } from "./helpers";

test.describe("history and the day view", () => {
  test("adds a missed day by hand, edits it, and finds it in the month", async ({ page }) => {
    await createUser(page);
    const today = workDateOf(Date.now(), TIME_ZONE);
    let date = addDays(today, -2);
    while (![1, 2, 3, 4].includes(new Date(`${date}T12:00:00Z`).getUTCDay())) {
      date = addDays(date, -1);
    }

    await page.goto(`/history?month=${date.slice(0, 7)}`);
    await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
    await page.locator(`.sg-timesheet-calendar a[href="/history/${date}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/history/${date}$`));

    await page.getByRole("button", { name: "Add work" }).click();
    const add = page
      .locator("wa-dialog[open]")
      .filter({ has: page.getByRole("heading", { name: "Add work" }) });
    await add.getByLabel("From").fill("09:00");
    await add.getByLabel("Until").fill("17:45");
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add).toBeHidden();
    await expect(page.getByText("added by hand")).toBeVisible();

    // Overlaps are refused with the reason.
    await page.getByRole("button", { name: "Add work" }).click();
    await add.getByLabel("From").fill("12:00");
    await add.getByLabel("Until").fill("13:00");
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByText("That overlaps another stretch of the day.")).toBeVisible();
    await add.getByRole("button", { name: "Cancel" }).click();

    // Edit it: the hand-entered row stays marked.
    await page.getByRole("button", { name: /09:00 – 17:45/ }).click();
    const edit = page
      .locator("wa-dialog[open]")
      .filter({ has: page.getByRole("heading", { name: "Edit work" }) });
    await edit.getByLabel("Until").fill("18:00");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(edit).toBeHidden();
    const day = await getDay(page.request, date);
    expect(day.manual).toBe(true);
    expect(day.totals.workedMs).toBe(9 * 3_600_000);

    await page.goto(`/history?month=${date.slice(0, 7)}`);
    await page.getByRole("radio", { name: "Edited" }).click();
    await expect(page.locator(".sg-timesheet-list-item")).toHaveCount(1);
    await expect(page.locator(".sg-timesheet-list-item")).toContainText("9.00");
  });
});
