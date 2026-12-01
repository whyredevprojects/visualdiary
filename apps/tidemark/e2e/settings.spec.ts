import { readFile } from "node:fs/promises";
import {
  api,
  createUser,
  expect,
  getMe,
  getToday,
  putEntry,
  signInThroughUi,
  test,
} from "./helpers";

test("changing a nudge time saves and persists", async ({ page }) => {
  await createUser(page);
  await page.goto("/settings");
  const nudges = page.getByRole("region", { name: "Nudges" });

  const evening = nudges.getByRole("combobox", { name: "Evening time" });
  await expect(evening).toBeVisible();
  await evening.click();
  await page.getByRole("option", { name: "18:15", exact: true }).click();
  await expect(nudges.getByText("Saved", { exact: true })).toBeVisible();
  expect((await getMe(page.request)).settings.nudges.evening).toEqual({
    enabled: true,
    time: "18:15",
  });

  // Turning the weekly nudge off disables its time picker.
  const weekly = nudges.getByRole("switch", { name: "Weekly review" });
  await expect(weekly).toBeChecked();
  await weekly.click({ force: true }); // wa-switch hides its own input
  await expect(weekly).not.toBeChecked();
  await expect(nudges.getByRole("combobox", { name: "Weekly review time" })).toBeDisabled();
  await expect
    .poll(async () => (await getMe(page.request)).settings.nudges.weekly.enabled)
    .toBe(false);

  await page.reload();
  await expect(nudges.getByRole("combobox", { name: "Evening time" })).toHaveValue("18:15");
  await expect(nudges.getByRole("switch", { name: "Weekly review" })).not.toBeChecked();
});

test("export JSON contains the entry", async ({ page }) => {
  const user = await createUser(page);
  const { date } = await getToday(page.request);
  await putEntry(page.request, date, "evening", {
    wentWell: "Wrote the migration guide.",
    feel: 5,
    status: "done",
  });

  await page.goto("/settings");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export JSON" }).click();
  const file = await (await download).path();
  const data = JSON.parse(await readFile(file, "utf8")) as {
    format: string;
    account: { email: string };
    entries: { date: string; type: string; wentWell: string; feel: number | null }[];
  };
  expect(data.format).toBe("tidemark-export");
  expect(data.account.email).toBe(user.email);
  expect(data.entries).toEqual([
    expect.objectContaining({
      date,
      type: "evening",
      wentWell: "Wrote the migration guide.",
      feel: 5,
    }),
  ]);
});

test("delete all data clears the journal, and the account still signs in", async ({ page }) => {
  const user = await createUser(page);
  const { date } = await getToday(page.request);
  await putEntry(page.request, date, "evening", {
    wentWell: "Something worth deleting.",
    status: "done",
  });

  await page.goto("/settings");
  await page.getByRole("button", { name: "Delete all Tidemark data" }).click();
  // The dialog's content is slotted into wa-dialog, so it isn't inside the
  // shadow <dialog> element: look for it on the page.
  await expect(page.getByRole("dialog", { name: "Delete all Tidemark data?" })).toBeVisible();
  await expect(
    page.getByText(
      "This removes every Tidemark entry, jotting and review, permanently. Your account stays.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Delete everything" }).click();
  // The toast; Web Awesome briefly mirrors its text into a live region too.
  await expect(
    page.locator("wa-toast-item", { hasText: "All Tidemark data deleted." }),
  ).toBeVisible();

  expect(await api(page.request, "GET", `/entries?from=${date}&to=${date}`)).toEqual([]);
  expect(await api(page.request, "GET", `/entries/search?q=deleting`)).toEqual([]);
  // Settings are Tidemark data too, so the next visit starts at onboarding.
  await expect(page).toHaveURL(/\/welcome$/);
  expect((await getMe(page.request)).settings.onboardedAt).toBeNull();

  // The shared account itself is untouched.
  await page.context().clearCookies();
  await page.goto("/sign-in");
  await signInThroughUi(page, user);
  await expect(page).toHaveURL(/\/welcome$/);
  expect((await getMe(page.request)).user.email).toBe(user.email);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: "Maybe later" }).click();
  await page.goto("/journal");
  await expect(page.getByText("Nothing here yet. Your entries will gather here.")).toBeVisible();
});
