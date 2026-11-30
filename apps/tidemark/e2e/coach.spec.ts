import type { Page } from "@playwright/test";
import type { CoachStateDto, MeDto } from "../src/shared/api";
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

/*
 * A coach paused for credit (§7.5), faked at the network layer: /api/me
 * reports a configured, switched-on coach and /api/coach/notes is answered
 * here, so nothing reaches the Worker's coach or Anthropic.
 */
async function fakeCoach(page: Page, pausedReason: CoachStateDto["pausedReason"]) {
  const posts: Record<string, unknown>[] = [];
  await page.route("**/api/me", async (route) => {
    const res = await route.fetch();
    const me = (await res.json()) as MeDto;
    await route.fulfill({
      response: res,
      json: { ...me, coach: { ...me.coach, configured: true, enabled: true, pausedReason } },
    });
  });
  await page.route("**/api/coach/notes**", async (route) => {
    if (route.request().method() === "POST") {
      posts.push(route.request().postDataJSON() as Record<string, unknown>);
      // Too thin to call the model: the slot stays quiet.
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: [] });
  });
  return posts;
}

async function finishMorning(page: Page) {
  await page.goto("/write/morning");
  await answerStep(page, "What went well yesterday?", "Got the review done.");
  await answerStep(page, "What didn't go as you'd hoped?", "Slow start.");
  await page
    .getByRole("textbox", { name: "What's one thing you'll do differently today?" })
    .fill("Write the test plan first.");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("status").first()).toHaveText("Intention set. See you this evening.");
}

test("after saving, the coach asks by itself, marked as automatic", async ({ page }) => {
  await createUser(page);
  const posts = await fakeCoach(page, null);
  await finishMorning(page);
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ trigger: "auto", target: { kind: "entry", type: "morning" } });
});

test("out of credit: no automatic note, a paused line, and Try now asks explicitly", async ({
  page,
}) => {
  await createUser(page);
  const posts = await fakeCoach(page, "no_credit");
  await finishMorning(page);
  await expect(
    page.getByText("Your Anthropic account is out of credit. Coaching is paused until you top up."),
  ).toBeVisible();
  expect(posts).toEqual([]);
  await page.getByRole("button", { name: "Try now" }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ trigger: "manual" });
});
