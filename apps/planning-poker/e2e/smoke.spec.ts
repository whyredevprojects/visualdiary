// Smoke test of the room, for point voting and for every plugin kind in plugins/: whatever a
// kind declares, the room around it (header, participants, action bar) must stay in place and
// a round must be playable to the end. The kinds are read from their manifests, so a new
// plugin kind is covered without touching this file.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import type { KindDef, SettingField } from "../src/app/shared/kind";

const pluginsDir = join(import.meta.dirname, "../plugins");
const kinds = readdirSync(pluginsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(
    (entry) =>
      JSON.parse(readFileSync(join(pluginsDir, entry.name, "kind.json"), "utf8")) as KindDef,
  );

const roomCode = () =>
  Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(Math.random() * 24)]).join(
    "",
  );

let errors: string[];

/** Opens a fresh quick room as "Ann" and waits until it is connected. */
async function openRoom(page: Page): Promise<void> {
  errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    // Chromium's complaint about a dependency's `unload` listener is not ours to fix
    if (msg.type() === "error" && !msg.text().includes("unload is not allowed")) {
      errors.push(msg.text());
    }
  });
  await page.addInitScript(() => localStorage.setItem("pp-name", "Ann"));
  await page.goto(`/room/${roomCode()}`);
  await expect(page.getByRole("radio", { name: "Point voting" })).toBeEnabled();
}

/** The parts of the room no kind may displace. */
async function expectRoomIntact(page: Page): Promise<void> {
  await expect(page.locator("app-session-header")).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "Room mode" })).toBeVisible();
  await expect(page.locator('wa-input[placeholder="Story name (optional)"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "Participants" })).toBeVisible();
  await expect(page.locator("app-participants-list .participant")).toHaveCount(1);
  await expect(page.locator("app-action-bar wa-card")).toBeVisible();
  // Nothing may make the page scroll sideways
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function fillIn(page: Page, field: SettingField): Promise<void> {
  const form = page.locator("app-kind-settings");
  if (field.type === "list") {
    for (let i = 0; i < field.min; i++) {
      // The placeholder sits on the component and on the input inside it: take the input
      await form.locator(`input[placeholder="${field.label} ${i + 1}"]`).fill(`Choice ${i + 1}`);
    }
  } else if (field.type !== "checkbox" && !field.optional) {
    await form.getByLabel(field.label, { exact: true }).fill("Sample");
  }
}

/** The ballot's controls, whichever widget the kind uses. */
const ballotOptions = (page: Page, kind: Pick<KindDef, "ballot">): Locator =>
  page.locator(kind.ballot === "cards" ? "app-ballot wa-button.poker-card" : "app-ballot wa-radio");

test.afterEach(() => {
  expect(errors).toEqual([]);
});

test("point voting: a round from vote to new round", async ({ page }) => {
  await openRoom(page);
  await expectRoomIntact(page);
  await expect(ballotOptions(page, { ballot: "cards" })).toHaveCount(12);
  // Plugin kinds stay out of sight until the room asks for them
  await expect(page.getByRole("radio")).toHaveCount(2);

  await page.locator("app-ballot").getByRole("button", { name: "5", exact: true }).click();
  await expect(page.getByText("All votes in!")).toBeVisible();
  await page.getByRole("button", { name: "Reveal Votes" }).click();
  await expect(page.locator("app-action-bar")).toContainText("Avg: 5");
  await expect(page.locator("app-voting-history")).toContainText("Avg: 5");
  await expectRoomIntact(page);

  await page.getByRole("button", { name: "New Round" }).click();
  await expect(page.getByText("Waiting for votes… (0/1)")).toBeVisible();
});

for (const kind of kinds) {
  test(`Labs: ${kind.title} (${kind.id})`, async ({ page }) => {
    await openRoom(page);
    await page.getByRole("button", { name: "Labs", exact: true }).click();
    const pick = page.getByRole("radio", { name: kind.title });
    await expect(pick).toContainText("Labs");
    await pick.click();
    await expect(pick).toHaveAttribute("aria-checked", "true");
    await expectRoomIntact(page);

    for (const field of kind.settings ?? []) await fillIn(page, field);
    const options = ballotOptions(page, kind);
    await expect(options).not.toHaveCount(0);
    if (Array.isArray(kind.options)) await expect(options).toHaveCount(kind.options.length);
    await options.first().click();

    if (kind.closeWhen) {
      // Everyone (one person) has answered: the server closes the round by itself
      const moved = kind.next
        ? page.locator("app-ballot")
        : page.getByRole("button", { name: "New Round" });
      await expect(moved).toBeVisible();
      await expect(pick).toHaveAttribute("aria-checked", "true");
    } else {
      await expect(page.getByText("All votes in!")).toBeVisible();
      await page.getByRole("button", { name: "Reveal Votes" }).click();
      await expect(page.getByRole("button", { name: "New Round" })).toBeVisible();
      if (kind.record !== false) {
        await expect(page.locator("app-voting-history")).toContainText(kind.title);
      }
    }
    await expectRoomIntact(page);

    // Back to point voting: the room is as it was
    await page.getByRole("radio", { name: "Point voting" }).click();
    await expect(ballotOptions(page, { ballot: "cards" })).toHaveCount(12);
    await expectRoomIntact(page);

    // And on a phone, with the kind's round in the history
    await page.setViewportSize({ width: 390, height: 844 });
    await expectRoomIntact(page);
  });
}
