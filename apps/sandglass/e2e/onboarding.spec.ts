import { createUser, expect, getMe, test } from "./helpers";

test.describe("onboarding", () => {
  test("three steps save the schedule and pay period, then land on Now", async ({ page }) => {
    await createUser(page, { onboarded: false });
    await page.goto("/now");
    await expect(page).toHaveURL(/\/welcome$/);

    // 1. Schedule: prefilled Mon–Thu 9:00, Fri 4:00; make Friday 5:00.
    await expect(page.getByRole("heading", { name: "Your working week" })).toBeVisible();
    await expect(page.getByText("Week total 40:00")).toBeVisible();
    const friday = page.getByRole("combobox", { name: "Friday target" });
    await friday.click();
    await page.getByRole("option", { name: "5:00", exact: true }).click();
    await expect(page.getByText("Week total 41:00")).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();

    // 2. Pay period: asked, not guessed.
    await expect(page.getByRole("heading", { name: "Your timesheet period" })).toBeVisible();
    await expect(page.getByText(/This period: .*, due Thu/)).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();

    // 3. Reminders: the permission prompt only follows a tap.
    await expect(page.getByRole("heading", { name: "Reminders" })).toBeVisible();
    await page.getByRole("button", { name: "Start" }).click();

    await expect(page).toHaveURL(/\/now$/);
    const me = await getMe(page.request);
    expect(me.settings.onboardedAt).not.toBeNull();
    expect(me.settings.schedule[4]?.targetMinutes).toBe(300);
  });

  test("skipping keeps the defaults", async ({ page }) => {
    await createUser(page, { onboarded: false });
    await page.goto("/welcome");
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Skip for now" }).click();
    await expect(page).toHaveURL(/\/now$/);
    const me = await getMe(page.request);
    expect(me.settings.schedule[0]?.targetMinutes).toBe(540);
  });
});
