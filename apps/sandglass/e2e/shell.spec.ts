import { createUser, expect, newUser, setupUser, signInThroughUi, test } from "./helpers";

test.describe("shell", () => {
  test("signed-out visitors are sent to sign-in and come back to the page they asked for", async ({
    page,
  }) => {
    const user = newUser("shell");
    await setupUser(page.request, { user });
    await page.context().clearCookies();
    await page.goto("/timesheet");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Ftimesheet/);
    await signInThroughUi(page, user);
    await expect(page).toHaveURL(/\/timesheet$/);
  });

  test("the tab bar reaches every tab and the avatar opens Settings", async ({ page }) => {
    await createUser(page);
    await page.goto("/now");
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const [tab, path] of [
      ["Timesheet", "/timesheet"],
      ["History", "/history"],
      ["Stats", "/stats"],
      ["Now", "/now"],
    ] as const) {
      await nav.getByRole("link", { name: tab }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
    }
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
  });

  test("new accounts start at onboarding", async ({ page }) => {
    await createUser(page, { onboarded: false });
    await page.goto("/now");
    await expect(page).toHaveURL(/\/welcome$/);
  });
});
