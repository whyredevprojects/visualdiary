import { expect, getMe, latestEmail, newUser, signInDetails, test } from "./helpers";

test("landing → sign up → onboarding → first entry → Today", async ({ page }) => {
  const user = newUser("onboard");

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "A quiet moment at each end of the working day." }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Start reflecting" }).click();

  await expect(page).toHaveURL(/\/sign-up$/);
  await page.getByLabel("Your name").fill(user.name);
  await page.getByLabel("Email").fill(user.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(
    page.getByText(`We sent a link and a 6-digit code to ${user.email}.`, { exact: false }),
  ).toBeVisible();
  // Typing the sixth digit signs in.
  const { code } = signInDetails(await latestEmail(page.request, user.email));
  await page.getByLabel("Code").fill(code);

  // Step 1: how it works.
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByText("Step 1 of 4")).toBeAttached();
  await page.getByRole("button", { name: "Next" }).click();

  // Step 2: your day. Add the weekend (so today is a working day whatever the
  // date), move the morning to 9:00 and the evening to 18:00.
  await expect(page.getByRole("heading", { name: "Your day" })).toBeVisible();
  // wa-checkbox draws its own box over the native input, hence `force`.
  await page.getByRole("checkbox", { name: "Saturday" }).click({ force: true });
  await page.getByRole("checkbox", { name: "Sunday" }).click({ force: true });
  // Each wa-select keeps its options in the page even while closed (and
  // during its close animation), so pick options from the select that is open.
  const timeSelect = (name: string) =>
    page.locator("wa-select").filter({ has: page.getByRole("combobox", { name }) });
  await page.getByRole("combobox", { name: "Morning reflection" }).click();
  await timeSelect("Morning reflection").getByRole("option", { name: "9:00", exact: true }).click();
  await page.getByRole("combobox", { name: "Evening reflection" }).click();
  await timeSelect("Evening reflection")
    .getByRole("option", { name: "18:00", exact: true })
    .click();
  // The device's zone is detected (playwright.config.ts sets it).
  await expect(page.getByText("Europe / Amsterdam")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();

  // Step 3: nudges. Skipped: nothing asks for notification permission.
  await expect(page.getByRole("heading", { name: "Nudges" })).toBeVisible();
  await page.getByRole("button", { name: "Skip for now" }).click();

  // Step 4: AI coach. Maybe later.
  await expect(page.getByRole("heading", { name: "AI coach (optional)" })).toBeVisible();
  await page.getByRole("button", { name: "Maybe later" }).click();

  // Straight into the first entry (morning or evening by time of day).
  await expect(page).toHaveURL(/\/write\/(morning|evening)$/);
  const me = await getMe(page.request);
  expect(me.user.email).toBe(user.email);
  expect(me.settings.onboardedAt).not.toBeNull();
  expect(me.settings.timeZone).toBe("Europe/Amsterdam");
  expect(me.settings.workingDays).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(me.settings.nudges.morning.time).toBe("09:00");
  expect(me.settings.nudges.evening.time).toBe("18:00");

  await page.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByText("Your first reflection takes about two minutes.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});
