// What several people in one quick room see: participants, history edits, a kind's form and
// countdown, a poll's layout, the free timer and confetti (QA regressions).
import { type Browser, expect, type Page, test } from "@playwright/test";
import { card, type JoinOptions, join as joinRoom, roomCode } from "./helpers";

let errors: string[];

test.beforeEach(() => {
  errors = [];
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const join = (browser: Browser, code: string, name: string, options?: JoinOptions) =>
  joinRoom(browser, code, name, errors, options);

const participants = (page: Page) => page.locator("app-participants-list .participant");
const status = (page: Page) => page.locator("app-action-bar .status-text");
const stories = (page: Page) => page.locator("app-voting-history .story-name");

async function playRound(pages: Page[], story: string): Promise<void> {
  const [first] = pages;
  if (!first) return;
  await first.locator("app-room-view wa-input input").first().fill(story);
  for (const page of pages) await card(page, "3").click();
  await expect(first.getByText("All votes in!")).toBeVisible();
  await first.getByRole("button", { name: "Reveal Votes" }).click();
  await expect(first.getByRole("button", { name: "New Round" })).toBeVisible();
  await first.getByRole("button", { name: "New Round" }).click();
  await expect(first.getByRole("button", { name: "Reveal Votes" })).toBeVisible();
}

async function startRename(page: Page, index: number, story: string): Promise<void> {
  const entry = page.locator("app-voting-history wa-card").nth(index);
  await entry.hover();
  await entry.locator('wa-icon[name="pencil"]').click();
  await page.locator(".story-name-input input").fill(story);
}

test("two people with the same name are two participants", async ({ browser }) => {
  const code = roomCode();
  const alice = await join(browser, code, "Alice");
  const alice2 = await join(browser, code, "Alice");
  const carol = await join(browser, code, "Carol");
  for (const page of [alice, alice2, carol]) await expect(participants(page)).toHaveCount(3);

  await card(alice, "3").click();
  await card(carol, "3").click();
  for (const page of [alice, alice2, carol]) {
    await expect(status(page)).toHaveText("Waiting for votes… (2/3)");
    await expect(page.locator("app-session-header .player-count")).toHaveText("3");
  }
  await card(alice2, "89").click();
  await expect(alice.getByText("All votes in!")).toBeVisible();
  await alice.getByRole("button", { name: "Reveal Votes" }).click();
  // Every client shows both Alices' votes, and the average of the three
  for (const page of [alice, alice2, carol]) {
    await expect(page.locator("app-action-bar")).toContainText("Avg: 31.7");
    const shown = await page.locator("app-participants-list .vote").allInnerTexts();
    expect(shown.map((v) => v.trim()).sort()).toEqual(["3", "3", "89"]);
  }
});

test("renaming one history entry at once leaves one entry; delete removes the card clicked", async ({
  browser,
}) => {
  const code = roomCode();
  const ann = await join(browser, code, "Ann");
  const bob = await join(browser, code, "Bob");
  await playRound([ann, bob], "S1");
  await playRound([ann, bob], "S2");
  await expect(stories(bob)).toHaveText(["S2", "S1"]);

  await startRename(ann, 0, "Renamed by Ann");
  await startRename(bob, 0, "Renamed by Bob");
  await Promise.all([ann.keyboard.press("Enter"), bob.keyboard.press("Enter")]);
  await ann.waitForTimeout(1000);
  for (const page of [ann, bob]) {
    await expect(stories(page)).toHaveCount(2);
    await expect(stories(page).nth(1)).toHaveText("S1");
  }
  const renamed = await stories(ann).first().textContent();
  expect(["Renamed by Ann", "Renamed by Bob"]).toContain(renamed);
  await expect(stories(bob).first()).toHaveText(renamed ?? "");

  // Bob deletes the second card: that one goes
  const second = bob.locator("app-voting-history wa-card").nth(1);
  await second.hover();
  await second.locator('wa-icon[name="trash"]').click();
  for (const page of [ann, bob]) await expect(stories(page)).toHaveText([renamed ?? ""]);
});

test("a confidence check: the form locks while the countdown runs; names stay readable", async ({
  browser,
}) => {
  const code = roomCode();
  const viewport = { width: 1280, height: 900 };
  const ann = await join(browser, code, "Alice Johnson", { context: { viewport } });
  const bob = await join(browser, code, "Bob", { context: { viewport } });
  await ann.getByRole("radio", { name: "Confidence check", exact: true }).click();
  const item = (page: Page) => page.locator('app-kind-settings wa-input[label="Item name"]');
  await item(ann).locator("input").fill("Checkout");
  await expect(bob.getByText("Confident about Checkout?")).toBeVisible();
  await bob.getByTestId("start-kind-timer").click();

  for (const page of [ann, bob]) await expect(item(page)).toHaveAttribute("disabled", "");
  await ann.locator("app-ballot wa-radio").nth(1).click();
  await bob.getByRole("button", { name: "Reveal Votes" }).click();
  for (const page of [ann, bob]) {
    await expect(page.getByRole("button", { name: "New Round" })).toBeVisible();
    await expect(page.getByText("Voting starts once this is filled in")).toHaveCount(0);
  }

  // With the answers showing, every name is shown whole, at desktop and narrower widths
  for (const width of [1280, 900]) {
    await ann.setViewportSize({ width, height: 900 });
    const names = participants(ann).locator(".name");
    await expect(names).toHaveText(["Alice Johnson", "Bob"]);
    const clipped = await names.evaluateAll((els) =>
      els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
    );
    expect(clipped).toEqual([]);
  }
});

test("a poll: Reveal waits for its form, and a long question wraps", async ({ browser }) => {
  const ann = await join(browser, roomCode(), "Ann", {
    context: { viewport: { width: 1000, height: 800 } },
  });
  await ann.getByRole("radio", { name: "Poll", exact: true }).click();
  const reveal = ann.getByRole("button", { name: "Reveal Votes" });
  await expect(reveal).toBeDisabled();

  const question = `Should we adopt https://example.com/${"very/long/unbroken/path/".repeat(12)}`;
  await ann.locator('app-kind-settings wa-input[label="Question"] input').fill(question);
  await ann.locator('app-kind-settings wa-input[placeholder="Option 1"] input').fill("Yes");
  await expect(reveal).toBeDisabled();
  await ann.locator('app-kind-settings wa-input[placeholder="Option 2"] input').fill("No");
  await expect(ann.locator("app-ballot wa-radio")).toHaveCount(2);
  await expect(reveal).toBeEnabled();

  const overflow = await ann.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("confetti celebrates a reveal seen live, not a room loaded already revealed", async ({
  browser,
}) => {
  const code = roomCode();
  const ann = await join(browser, code, "Ann");
  const bob = await join(browser, code, "Bob");
  await card(ann, "5").click();
  await card(bob, "5").click();
  await expect(ann.getByText("All votes in!")).toBeVisible();
  await ann.getByRole("button", { name: "Reveal Votes" }).click();
  await expect(bob.locator("canvas")).not.toHaveCount(0);

  await bob.reload();
  await expect(bob.getByRole("button", { name: "New Round" })).toBeVisible();
  await bob.waitForTimeout(1000);
  await expect(bob.locator("canvas")).toHaveCount(0);
});

test("the free timer runs on the server's clock", async ({ browser }) => {
  const code = roomCode();
  const ann = await join(browser, code, "Ann");
  // Bob's clock is 2 minutes fast
  const bob = await join(browser, code, "Bob", { clockSkewMs: 120_000 });
  await bob.getByRole("button", { name: "Observe" }).click();
  await bob.getByRole("button", { name: "Show Timer" }).click();
  await bob.locator("app-timer").getByRole("button", { name: "Start" }).click();
  for (const page of [ann, bob]) {
    await expect(page.locator("app-timer .timer-display")).toHaveText(/^(1:00|0:5\d)$/);
  }
});
