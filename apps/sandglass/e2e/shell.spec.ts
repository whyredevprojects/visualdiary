import {
  baseURL,
  createUser,
  expect,
  getMe,
  newUser,
  setupUser,
  signInThroughUi,
  test,
} from "./helpers";

test.describe("shell", () => {
  test("signed-out visitors are sent to sign-in and come back to the page they asked for", async ({
    page,
  }) => {
    const user = newUser("shell");
    await setupUser(page.request, { user });
    await page.context().clearCookies();
    await page.goto("/timesheet");
    await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2Ftimesheet$/);
    await signInThroughUi(page, user);
    await expect(page).toHaveURL(/\/timesheet$/);
  });

  test("signing out signs this browser out and shows the landing page", async ({ page }) => {
    const user = await createUser(page);
    await page.goto("/settings");
    await expect(page.getByText(user.email)).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(`${baseURL()}/`);
    await expect(page.getByRole("link", { name: "Start the clock" })).toBeVisible();
    expect((await page.request.get("/api/me")).status()).toBe(401);
  });

  test("old sign-in URLs and emailed links go to the central login", async ({ page }) => {
    await page.goto("/sign-in?next=%2Fstats");
    await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2Fstats$/);
    await page.goto("/sign-up");
    await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2F&mode=signup$/);
    // A link emailed before the cutover keeps its token in the fragment (to
    // the central confirm page in production; the dev form here).
    await page.goto("/auth/confirm#token=abc123");
    await expect(page).toHaveURL(/\/api\/auth\/dev-login\?next=%2F#token=abc123$/);
  });

  test("signing in elsewhere as someone else replaces what this browser showed", async ({
    page,
  }) => {
    const first = await createUser(page);
    await page.goto("/settings");
    await expect(page.getByText(first.email)).toBeVisible();
    const lastUser = () => page.evaluate(() => localStorage.getItem("accounts:last-user-id"));
    const firstId = (await getMe(page.request)).user.id;
    expect(await lastUser()).toBe(firstId);

    // Another Desk Drawer app signs this browser in as someone else (same cookie).
    await page.context().clearCookies();
    const second = await setupUser(page.request);
    await page.reload();
    await expect(page.getByText(second.email)).toBeVisible();
    await expect(page.getByText(first.email)).toHaveCount(0);
    expect(await lastUser()).toBe((await getMe(page.request)).user.id);
    expect(await lastUser()).not.toBe(firstId);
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
