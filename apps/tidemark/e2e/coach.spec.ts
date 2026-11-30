import {
  answerStep,
  baseURL,
  createUser,
  expect,
  getMe,
  getToday,
  putEntry,
  test,
} from "./helpers";

/*
 * The coach is off until the user adds their own Anthropic key. Nothing here
 * talks to Anthropic: the invalid key is rejected by its format check first.
 */

test("with no key, no coach UI on Today, the completion screen or the day view", async ({
  page,
}) => {
  await createUser(page);
  const { date } = await getToday(page.request);
  expect((await getMe(page.request)).coach.configured).toBe(false);

  await page.goto("/today");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Coach · AI")).toHaveCount(0);

  await page.goto("/write/morning");
  await answerStep(page, "What went well yesterday?", "Got the review done.");
  await answerStep(page, "What didn't go as you'd hoped?", "Slow start.");
  await expect(
    page.getByRole("heading", { name: "What's one thing you'll do differently today?" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "What's one thing you'll do differently today?" })
    .fill("Write the test plan first.");
  // No privacy switch either: there is no coach to keep the entry from.
  await expect(page.getByRole("switch", { name: "Keep this entry from the coach" })).toHaveCount(0);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("status")).toHaveText("Intention set. See you this evening.");
  await expect(page.getByText("Coach · AI")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ask the coach for a thought" })).toHaveCount(0);

  await putEntry(page.request, date, "evening", { wentWell: "Fine day.", status: "done" });
  await page.goto(`/journal/${date}`);
  await expect(page.getByText("Fine day.")).toBeVisible();
  await expect(page.getByText("Coach · AI")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ask the coach for a thought" })).toHaveCount(0);
});

test("an obviously invalid key shows the inline error and isn't saved", async ({ page }) => {
  await createUser(page);
  const coachCalls: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/coach")) coachCalls.push(`${req.method()} ${req.url()}`);
  });

  await page.goto("/settings#coach");
  const coach = page.getByRole("region", { name: "AI coach" });
  await coach.getByLabel("Anthropic API key").fill("not-a-real-key");
  await coach.getByRole("button", { name: "Save key" }).click();
  await expect(coach.getByText("That doesn't look like an Anthropic API key")).toBeVisible();

  // Rejected in the browser before any request (to us or to Anthropic).
  expect(coachCalls.filter((c) => c.startsWith("PUT") || c.startsWith("POST"))).toEqual([]);
  expect((await getMe(page.request)).coach.configured).toBe(false);

  // The server applies the same format check before it would ever call
  // Anthropic to verify a key.
  const res = await page.request.put("/api/coach/key", {
    headers: { Origin: baseURL() },
    data: { apiKey: "sk-ant-short" },
  });
  expect(res.status()).toBe(400);
  expect(await res.json()).toMatchObject({
    error: { fields: { apiKey: "That doesn't look like an Anthropic API key" } },
  });
  expect((await getMe(page.request)).coach.configured).toBe(false);

  await page.reload();
  await expect(page.getByRole("button", { name: "Save key" })).toBeVisible();
});
