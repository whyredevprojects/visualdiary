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

test("a reflection left out of the routine gets no nudge, and its nudge setting is kept", async ({
  page,
}) => {
  await createUser(page);
  await page.goto("/settings");
  const routine = page.getByRole("region", { name: "Your routine" });
  const nudges = page.getByRole("region", { name: "Nudges" });
  await expect(
    routine.getByText(
      "Choose which reflections are part of your routine. The others stay here for when you want them. Tidemark won't suggest them or nudge you about them.",
    ),
  ).toBeVisible();
  for (const name of [
    "Morning reflection",
    "Evening reflection",
    "Weekly review",
    "Monthly review",
  ]) {
    await expect(routine.getByRole("switch", { name })).toBeChecked();
  }
  // The routine comes before the nudges.
  const routineBox = await routine.boundingBox();
  const nudgesBox = await nudges.boundingBox();
  expect(routineBox?.y ?? 0).toBeLessThan(nudgesBox?.y ?? 0);

  const evening = routine.getByRole("switch", { name: "Evening reflection" });
  await evening.click({ force: true }); // wa-switch hides its own input
  await expect(evening).not.toBeChecked();
  await expect(routine.getByText("Only when you choose.")).toBeVisible();
  await expect(routine.getByText("Saved", { exact: true })).toBeVisible();

  // Its nudge row is switched off and disabled, but the stored nudge is untouched.
  const eveningNudge = nudges.getByRole("switch", { name: "Evening", exact: true });
  await expect(eveningNudge).toBeDisabled();
  await expect(eveningNudge).not.toBeChecked();
  await expect(nudges.getByRole("combobox", { name: "Evening time" })).toBeDisabled();
  await expect(nudges.getByText("Not part of your routine, so no nudge.")).toBeVisible();
  await expect(nudges.getByRole("switch", { name: "Morning", exact: true })).toBeEnabled();
  const me = await getMe(page.request);
  expect(me.settings.routine).toEqual({
    morning: true,
    evening: false,
    weekly: true,
    monthly: true,
  });
  expect(me.settings.nudges.evening).toEqual({ enabled: true, time: "17:30" });

  await page.reload();
  await expect(routine.getByRole("switch", { name: "Evening reflection" })).not.toBeChecked();
  await expect(nudges.getByRole("switch", { name: "Evening", exact: true })).toBeDisabled();

  // Back in the routine, the nudge is as it was.
  await routine.getByRole("switch", { name: "Evening reflection" }).click({ force: true });
  await expect(nudges.getByRole("switch", { name: "Evening", exact: true })).toBeEnabled();
  await expect(nudges.getByRole("switch", { name: "Evening", exact: true })).toBeChecked();
  await expect(routine.getByText("Only when you choose.")).toHaveCount(0);
  await expect.poll(async () => (await getMe(page.request)).settings.routine.evening).toBe(true);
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
