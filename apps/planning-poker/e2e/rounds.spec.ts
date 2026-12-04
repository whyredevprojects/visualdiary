// Rounds with several people in one quick room: every round is closed by the server, once, and a
// reload never closes one (CLAUDE.md, "The server closes every round").
import { type Browser, expect, type Page, test } from "@playwright/test";
import { card, join as joinRoom, roomCode } from "./helpers";

let errors: string[];

test.beforeEach(() => {
  errors = [];
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

/** Clicks Reveal Votes if it is there, without waiting. */
const clickReveal = (): void => {
  const button = Array.from(
    document.querySelectorAll<HTMLElement>("app-action-bar wa-button"),
  ).find((b) => b.textContent?.includes("Reveal Votes"));
  button?.click();
};

const join = (browser: Browser, code: string, name: string): Promise<Page> =>
  joinRoom(browser, code, name, errors);

test("two people pressing Reveal together record the round once", async ({ browser }) => {
  const code = roomCode();
  const ann = await join(browser, code, "Ann");
  const bob = await join(browser, code, "Bob");
  await expect(ann.getByText("Waiting for votes… (0/2)")).toBeVisible();

  await card(ann, "3").click();
  await card(bob, "8").click();
  await expect(ann.getByText("All votes in!")).toBeVisible();
  await expect(bob.getByText("All votes in!")).toBeVisible();
  // Both at once: a click that lands after the other reveal finds the button gone (no retry)
  await Promise.all([ann, bob].map((page) => page.evaluate(clickReveal)));

  for (const page of [ann, bob]) {
    await expect(page.locator("app-action-bar")).toContainText("Avg: 5.5");
    await expect(page.locator("app-voting-history")).toContainText("Avg: 5.5");
  }
  // Give a second entry time to show up, if one were written
  await ann.waitForTimeout(500);
  await expect(ann.locator("app-voting-history")).toContainText("Avg: 5.5");
  const entries = await ann.locator("app-voting-history").getByText("Avg: 5.5").count();
  expect(entries).toBe(1);
  // The revealer gets the average the server froze
  expect(await ann.evaluate(() => navigator.clipboard.readText())).toBe("5.5");
});

test("someone who hasn't answered reloading doesn't close the round", async ({ browser }) => {
  const code = roomCode();
  const ann = await join(browser, code, "Ann");
  const bob = await join(browser, code, "Bob");
  const pick = ann.getByRole("radio", { name: "Smaller / Planning Combo", exact: true });
  await pick.click();
  await expect(bob.getByText("Is it smaller than a 5?")).toBeVisible();

  // The first stage has 2 options; the next one ("Smaller than a 5?") has 4
  const options = (page: Page) => page.locator("app-ballot wa-radio");
  await options(ann).filter({ hasText: "<5" }).click();
  await bob.reload();
  await expect(bob.getByRole("button", { name: "Reveal Votes" })).toBeEnabled();
  // Still the first stage, for both: Bob gets to answer it
  await expect(ann.getByText("Waiting for votes… (1/2)")).toBeVisible();
  await expect(options(ann)).toHaveCount(2);
  await expect(options(bob)).toHaveCount(2);

  await options(bob).filter({ hasText: "<5" }).click();
  // Everyone said "<5": the room moves on to the next stage
  await expect(options(ann)).toHaveCount(4);
  await expect(options(bob)).toHaveCount(4);
});

test("Reveal on the first stage of a chain shows that stage, as it is", async ({ browser }) => {
  const ann = await join(browser, roomCode(), "Ann");
  await ann.getByRole("radio", { name: "Smaller / Planning Combo", exact: true }).click();
  await expect(ann.getByText("Is it smaller than a 5?")).toBeVisible();
  await ann.getByRole("button", { name: "Reveal Votes" }).click();
  await expect(ann.getByRole("button", { name: "New Round" })).toBeVisible();
  // Not the next stage (4 options): the first one, revealed
  await expect(ann.locator("app-ballot wa-radio")).toHaveCount(2);
});
