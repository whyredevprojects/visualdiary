import {
  addDays,
  answerField,
  answerStep,
  createUser,
  expect,
  getDay,
  getMe,
  getToday,
  isoWeekday,
  putEntry,
  saveStatus,
  test,
} from "./helpers";

test("evening entry: every step, intention chip and stone, then Journal and day view", async ({
  page,
}) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  // This morning's intention, so the evening asks how it went.
  await putEntry(page.request, date, "morning", {
    form: "full",
    doDifferently: "Ask Sam about the release plan.",
    status: "done",
  });

  await page.goto("/write/evening");
  await answerStep(page, "What went well today?", "Paired with Ana on the importer.");
  await answerStep(page, "What didn't go as you'd hoped?", "The planning meeting overran.");
  await answerStep(
    page,
    "What will you do differently tomorrow?",
    "Start with the hardest task before email.",
  );

  await expect(page.getByRole("heading", { name: /This morning you set:/ })).toContainText(
    "Ask Sam about the release plan.",
  );
  await page.getByRole("radio", { name: "Held to it" }).click();
  await expect(page.getByRole("radio", { name: "Held to it" })).toBeChecked();
  await page.getByRole("button", { name: "Next" }).click();

  await expect(page.getByRole("heading", { name: "How did today feel?" })).toBeVisible();
  await page.getByRole("radio", { name: "4 of 5" }).click();
  await expect(page.getByRole("radio", { name: "4 of 5" })).toBeChecked();
  await page.getByRole("button", { name: "Done" }).click();

  // Completion: one calm line (the Sunday variant mentions the open review).
  await expect(page.getByRole("status")).toHaveText(
    /^(That's today\. Rest well\.|That's the week's last entry\. The review is open when you want it\.)$/,
  );
  const saved = (await getDay(page.request, date)).evening;
  expect(saved).toMatchObject({
    status: "done",
    wentWell: "Paired with Ana on the importer.",
    didntGo: "The planning meeting overran.",
    doDifferently: "Start with the hardest task before email.",
    intentionOutcome: "held",
    feel: 4,
    backfilled: false,
  });

  await page.getByRole("main").getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/today$/);
  // Both entries done. Every day is a working day for this user, so Sunday is
  // the week's last one; only then does Today mention the open review.
  const allDone = page.locator(".tm-all-done");
  await expect(allDone).toHaveText(
    isoWeekday(date) === 7
      ? "That's the week's last entry. The review is open when you want it."
      : "That's today. Rest well.",
  );

  await page.getByRole("link", { name: "Journal" }).click();
  await expect(page).toHaveURL(/\/journal$/);
  const timeline = page.getByRole("region", { name: "Entries this month" });
  await expect(timeline.getByText("Paired with Ana on the importer.")).toBeVisible();
  await expect(timeline.getByText("Start with the hardest task before email.")).toBeVisible();
  // The calendar marks the day as reflected, with the stone.
  await expect(page.getByRole("button", { name: /reflected, felt 4 of 5, today$/ })).toBeVisible();

  await page.goto(`/journal/${date}`);
  await expect(page.getByText("The planning meeting overran.")).toBeVisible();
  await expect(page.getByText("Held to it")).toBeVisible();
  await expect(page.getByRole("img", { name: "How the day felt: 4 of 5" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(2);
});

test("morning short form picks up last night's answer", async ({ page }) => {
  await createUser(page);
  const today = await getToday(page.request);
  const yesterday = addDays(today.date, -1);
  expect(today.lastWorkingDate).toBe(yesterday);
  // Backfilled through the API: written today for yesterday.
  await putEntry(page.request, yesterday, "evening", {
    wentWell: "Closed the flaky-build ticket.",
    doDifferently: "Reply to Dana first.",
    status: "done",
  });

  await page.goto("/write/morning");
  await expect(page.getByText("Last night you wrote")).toBeVisible();
  await expect(page.getByText("Closed the flaky-build ticket.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Last night you wanted to: Reply to Dana first. Still true for today?",
  );
  await expect(answerField(page, "Today's intention")).toHaveValue("Reply to Dana first.");
  await page.getByRole("button", { name: "Yes, that's today's intention" }).click();

  await expect(page.getByRole("status")).toHaveText("Intention set. See you this evening.");
  expect((await getDay(page.request, today.date)).morning).toMatchObject({
    form: "short",
    doDifferently: "Reply to Dana first.",
    status: "done",
  });

  await page.getByRole("main").getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("Today's intention", { exact: true })).toBeVisible();
  await expect(page.locator(".tm-intention-text")).toHaveText("Reply to Dana first.");
  await expect(page.getByText("Intention set. See you this evening.")).toBeVisible();

  // Yesterday's evening was created after its day ended.
  await page.goto(`/journal/${yesterday}`);
  await expect(page.getByText("Written later")).toBeVisible();
});

test("a draft autosaves to the server and survives a reload", async ({ page }) => {
  await createUser(page);
  const { date } = await getToday(page.request);

  await page.goto("/write/evening");
  await answerField(page, "What went well today?").fill("A draft that should survive.");
  await expect(saveStatus(page)).toHaveText("Saved");
  expect((await getDay(page.request, date)).evening).toMatchObject({
    status: "draft",
    wentWell: "A draft that should survive.",
  });

  // Without the device copy, so the text must come from the server.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(answerField(page, "What went well today?")).toHaveValue(
    "A draft that should survive.",
  );

  await page.goto("/today");
  await expect(page.getByText("Pick up where you left off.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
});

test("writing offline is kept on the device and syncs when back online", async ({
  page,
  context,
}) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  const { user } = await getMe(page.request);

  await page.goto("/write/evening");
  const field = answerField(page, "What went well today?");
  await expect(field).toBeVisible();

  await context.setOffline(true);
  await field.fill("Written on the train with no signal.");
  await expect(saveStatus(page)).toHaveText(
    "Saved on this device. It will sync when you're back online.",
  );
  const kept = await page.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.startsWith("tm-draft:")),
  );
  // Kept under the account that wrote it (local-drafts.ts).
  expect(kept).toEqual([`tm-draft:u:${encodeURIComponent(user.id)}:entry:${date}:evening`]);

  await context.setOffline(false);
  await expect(saveStatus(page)).toHaveText("Saved");
  await expect
    .poll(async () => (await getDay(page.request, date)).evening?.wentWell ?? null)
    .toBe("Written on the train with no signal.");
  await expect
    .poll(() =>
      page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("tm-draft:"))),
    )
    .toEqual([]);
});
