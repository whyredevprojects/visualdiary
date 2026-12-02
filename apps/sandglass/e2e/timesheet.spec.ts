import { addDays, diffDays, zonedTimeToUtc } from "@workspace/dates";
import { DEFAULT_PAY_PERIOD, payPeriodContaining, workDateOf } from "../src/shared/domain";
import { api, createUser, expect, TIME_ZONE, test } from "./helpers";

/** A weekday (Mon–Thu) a week or more ago, so it has rolled over and is never "today". */
function pastWeekday(): string {
  let d = addDays(workDateOf(Date.now(), TIME_ZONE), -7);
  while (![1, 2, 3, 4].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) d = addDays(d, -1);
  return d;
}

const at = (date: string, time: string) => zonedTimeToUtc(date, time, TIME_ZONE);

test.describe("timesheet", () => {
  test("shows the period's decimal hours, copies them one per line, and blanks leave", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await createUser(page);
    const worked = pastWeekday();
    const leave = addDays(worked, -1);
    await api(page.request, "POST", `/days/${worked}/segments`, {
      start: at(worked, "09:00"),
      end: at(worked, "17:30"),
    });
    await api(page.request, "PUT", `/days/${leave}/override`, { type: "pto" });
    const period = payPeriodContaining(worked, DEFAULT_PAY_PERIOD);

    await page.goto(`/timesheet/${period.start}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const row = page.locator(`tr[data-date="${worked}"]`);
    await expect(row.locator(".sg-timesheet-cell")).toHaveText("8.50");
    if (leave >= period.start) {
      await expect(page.locator(`tr[data-date="${leave}"]`)).toContainText("PTO");
    }

    await page.getByRole("button", { name: "Copy hours" }).click();
    const text = await page.evaluate<string>("navigator.clipboard.readText()");
    const lines = text.split("\n");
    expect(lines).toHaveLength(diffDays(period.start, period.end) + 1);
    expect(lines[diffDays(period.start, worked)]).toBe("8.50");
    if (leave >= period.start) expect(lines[diffDays(period.start, leave)]).toBe("");

    // The format is remembered: H:MM.
    await page.getByText("Format and rounding").click();
    await page.getByRole("radio", { name: "8:45" }).click();
    await expect(row.locator(".sg-timesheet-cell")).toHaveText("8:30");
    await page.reload();
    await expect(page.locator(`tr[data-date="${worked}"] .sg-timesheet-cell`)).toHaveText("8:30");
  });

  test("a submitted period warns before a day in it changes", async ({ page }) => {
    await createUser(page);
    const worked = pastWeekday();
    await api(page.request, "POST", `/days/${worked}/segments`, {
      start: at(worked, "09:00"),
      end: at(worked, "17:00"),
    });
    const period = payPeriodContaining(worked, DEFAULT_PAY_PERIOD);
    await page.goto(`/timesheet/${period.start}`);
    await page.getByRole("button", { name: "Mark as submitted" }).click();
    await expect(page.getByTestId("submitted-stamp")).toBeVisible();

    await page.goto(`/history/${worked}`);
    await page.getByRole("button", { name: "Set day type" }).click();
    const dayType = page
      .locator("wa-dialog[open]")
      .filter({ has: page.getByRole("heading", { name: "Set day type" }) });
    await dayType.getByRole("radio", { name: "Sick" }).click();
    await dayType.getByRole("button", { name: "Save" }).click();
    await expect(dayType.getByText("marked as submitted")).toBeVisible();
    await dayType.getByRole("button", { name: "Change it anyway" }).click();
    await expect(dayType).toBeHidden();
    await expect(page.getByText("Credits 9:00 for the balance")).toBeVisible();
  });
});
