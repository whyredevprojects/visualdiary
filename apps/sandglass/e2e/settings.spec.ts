import { api, createUser, expect, getMe, test } from "./helpers";

test.describe("settings", () => {
  test("shows every group and saves a change at once", async ({ page }) => {
    await createUser(page);
    await page.goto("/settings");
    for (const name of [
      "Schedule",
      "Timesheet period",
      "Allowances",
      "Reminders",
      "Display",
      "Account",
    ]) {
      await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    }
    await page.getByRole("radio", { name: "Hours and minutes (8:45)" }).click();
    await expect(page.getByText("Saved")).toBeVisible();
    expect((await getMe(page.request)).settings.display.hoursFormat).toBe("hm");

    await page.getByRole("switch", { name: "Still out?" }).click({ force: true });
    await expect
      .poll(async () => (await getMe(page.request)).settings.reminders.still_out)
      .toBe(true);
  });

  test("adds an allowance; Lunch can't be removed", async ({ page }) => {
    await createUser(page);
    await page.goto("/settings#allowances");
    await expect(page.getByRole("button", { name: "Remove Lunch" })).toHaveCount(0);
    await page.getByRole("button", { name: "Add an allowance" }).click();
    const dialog = page
      .locator("wa-dialog[open]")
      .filter({ has: page.getByRole("heading", { name: "New allowance" }) });
    await dialog.getByLabel("Name").fill("Coffee");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Coffee", { exact: true })).toBeVisible();
    const me = await getMe(page.request);
    expect(me.allowances.map((a) => a.name)).toEqual(["Lunch", "Coffee"]);
    await page.getByRole("button", { name: "Remove Coffee" }).click();
    await expect(page.getByText("Coffee", { exact: true })).toHaveCount(0);
  });

  test("offers the device's zone instead of changing it silently", async ({ page }) => {
    await createUser(page, { settings: { timeZone: "America/New_York" } });
    await page.goto("/now");
    const offer = page.getByText(/This device is in Europe\/Amsterdam/);
    await expect(offer).toBeVisible();
    expect((await getMe(page.request)).settings.timeZone).toBe("America/New_York");
    await page.getByRole("button", { name: "Keep America/New York" }).click();
    await expect(offer).toBeHidden();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(offer).toHaveCount(0);
  });

  test("delete my data needs typing delete, then starts over", async ({ page }) => {
    await createUser(page);
    await api(page.request, "PATCH", "/settings", { display: { hoursFormat: "hm" } });
    await page.goto("/settings#account");
    await page.getByRole("button", { name: "Delete my data" }).click();
    const dialog = page
      .locator("wa-dialog[open]")
      .filter({ has: page.getByRole("heading", { name: "Delete all Sandglass data?" }) });
    const confirm = dialog.getByRole("button", { name: "Delete everything" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Type "delete" to confirm').fill("delete");
    await confirm.click();
    await expect(page).toHaveURL(/\/welcome$/);
    const me = await getMe(page.request);
    expect(me.settings.onboardedAt).toBeNull();
    expect(me.settings.display.hoursFormat).toBe("decimal");
  });
});
