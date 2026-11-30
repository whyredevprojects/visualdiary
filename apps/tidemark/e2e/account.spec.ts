import {
  api,
  baseURL,
  createUser,
  expect,
  getDay,
  getMe,
  getToday,
  newUser,
  putEntry,
  setupUser,
  signInThroughUi,
  test,
} from "./helpers";

test("sign out, then sign in again", async ({ page }) => {
  const user = await createUser(page);
  await page.goto("/settings");
  await expect(page.getByText(user.email)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  // Signed out: a signed-in page sends you to sign-in and back afterwards.
  await page.goto("/journal");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fjournal$/);
  await signInThroughUi(page, { email: user.email, password: "not-the-password" });
  await expect(
    page.getByText("That email and password don't match. Try again, or use a sign-in link."),
  ).toBeVisible();

  await signInThroughUi(page, user);
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByRole("heading", { name: "Journal" })).toBeVisible();
});

test("signing up with an existing email keeps the original account", async ({
  page,
  playwright,
  clientIp,
}) => {
  // The account already exists (say, from Sprint Diary), in another browser.
  const original = newUser("shared");
  const elsewhere = await playwright.request.newContext({
    baseURL: baseURL(),
    extraHTTPHeaders: { "CF-Connecting-IP": clientIp },
  });
  await setupUser(elsewhere, { user: original });
  const { user: account } = await getMe(elsewhere);
  await elsewhere.dispose();

  // Signing up again with a different password looks like it worked (sign-up
  // never reveals who has an account), but the follow-up sign-in can't use
  // the new password: the original account is unchanged.
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Someone Else");
  await page.getByLabel("Email").fill(original.email);
  await page.getByLabel("Password", { exact: true }).fill("a-different-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(
    page.getByText(
      "Couldn't sign you in. If you already have an account with this email, sign in instead or reset your password.",
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up$/);

  await page.getByRole("link", { name: "Sign in" }).click();
  await signInThroughUi(page, original);
  await expect(page).toHaveURL(/\/today$/);
  const me = await getMe(page.request);
  expect(me.user).toEqual(account);
  expect(me.user.name).toBe(original.name);
});

test("another user can't see your days", async ({ page, playwright, clientIp }) => {
  const owner = await playwright.request.newContext({
    baseURL: baseURL(),
    extraHTTPHeaders: { "CF-Connecting-IP": clientIp },
  });
  await setupUser(owner);
  const { date } = await getToday(owner);
  await putEntry(owner, date, "evening", { wentWell: "Owner's private line.", status: "done" });
  expect((await getDay(owner, date)).evening?.wentWell).toBe("Owner's private line.");
  await owner.dispose();

  await createUser(page);
  const day = await getDay(page.request, date);
  expect(day.morning).toBeNull();
  expect(day.evening).toBeNull();
  expect(await api(page.request, "GET", `/entries?from=${date}&to=${date}`)).toEqual([]);
  expect(await api(page.request, "GET", "/entries/search?q=private")).toEqual([]);

  await page.goto(`/journal/${date}`);
  await expect(page.getByText("Nothing written yet.")).toBeVisible();
  await expect(page.getByText("Owner's private line.")).toHaveCount(0);

  // And without any session, the API refuses outright.
  await page.context().clearCookies();
  const res = await page.request.get(`/api/days/${date}`);
  expect(res.status()).toBe(401);
});
