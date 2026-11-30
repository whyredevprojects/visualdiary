import { createUser, expect, getReview, getToday, putEntry, test } from "./helpers";

const PROMPTS = [
  "What went well this week?",
  "What was hard, or didn't go as you'd hoped?",
  "What pattern do you notice?",
  "What will you do differently next week?",
] as const;

const ANSWERS = [
  "Shipped the export before Thursday.",
  "Too many context switches on Tuesday.",
  "Mornings without meetings go best.",
  "Block two mornings for deep work.",
] as const;

test("weekly review: pre-read of the week, four answers, saved", async ({ page }) => {
  await createUser(page);
  const today = await getToday(page.request);
  // Last week's review is open all of this week (until 14 days after it
  // ends), so whatever today's date there is an open week: take the newest.
  const key = today.openReviews
    .filter((r) => r.periodType === "week")
    .map((r) => r.periodKey)
    .sort()
    .at(-1);
  if (!key) throw new Error("Expected an open weekly review");
  const detail = await getReview(page.request, key);
  expect(detail.window.state).toBe("open");
  // The week's last day still within the 7-day edit window (or today).
  const day = detail.to < today.date ? detail.to : today.date;
  await putEntry(page.request, day, "evening", {
    wentWell: "Demoed the importer to the team.",
    didntGo: "Lost the afternoon to a flaky test.",
    doDifferently: "Pair on flaky tests early.",
    feel: 3,
    status: "done",
  });

  await page.goto(`/review/week/${key}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Week \d+ · /);
  // The pre-read (open on desktop): the week's entries and stones.
  const preRead = page.locator("wa-details.tm-preread");
  await expect(preRead).toHaveAttribute("open", "");
  await expect(preRead.getByText("1 day reflected")).toBeVisible();
  await expect(preRead.getByText("Went well: Demoed the importer to the team.")).toBeVisible();
  await expect(preRead.getByText("Didn't go: Lost the afternoon to a flaky test.")).toBeVisible();
  await expect(preRead.getByRole("img", { name: /: 3 of 5$/ })).toBeVisible();

  for (const [i, prompt] of PROMPTS.entries()) {
    await page.getByRole("textbox", { name: prompt }).fill(ANSWERS[i] ?? "");
  }
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("Week noted. Monday starts fresh.")).toBeVisible();
  // No coach yet: the one gentle pointer to Settings after a weekly review.
  await expect(page.getByText("Want a second perspective?")).toBeVisible();

  const saved = (await getReview(page.request, key)).review;
  expect(saved).toMatchObject({ status: "done", answers: [...ANSWERS] });

  // Reopened, it reads back the answers with an Edit control.
  await page.reload();
  const read = page.getByRole("region", { name: "Your review" });
  for (const answer of ANSWERS) await expect(read.getByText(answer)).toBeVisible();
  await expect(read.getByRole("button", { name: "Edit" })).toBeVisible();

  await page.goto("/journal?view=weeks");
  await expect(page.getByText(ANSWERS[0])).toBeVisible();
});
