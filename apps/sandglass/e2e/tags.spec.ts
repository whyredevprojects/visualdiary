import type { TagDto } from "../src/shared/api";
import { api, createUser, expect, test } from "./helpers";

test.describe("tags", () => {
  test("create, rename, archive and merge; Lunch stays", async ({ page }) => {
    await createUser(page);
    await page.goto("/tags");
    await expect(page.getByRole("heading", { name: "Tags" })).toBeVisible();

    // Create
    await page.getByRole("button", { name: "New tag" }).click();
    const dialog = page.locator(`wa-dialog[open][label="New tag"]`);
    await dialog.getByRole("textbox", { name: "Name" }).fill("Gym");
    await dialog.getByRole("radio", { name: "dumbbell" }).click();
    await dialog.getByRole("button", { name: "Create tag" }).click();
    await expect(dialog).toBeHidden();
    const active = page.getByRole("list", { name: "Active tags" });
    await expect(active.locator('[data-tag="Gym"]')).toBeVisible();

    // A duplicate name is refused in the form.
    await page.getByRole("button", { name: "New tag" }).click();
    await dialog.getByRole("textbox", { name: "Name" }).fill("errand");
    await dialog.getByRole("button", { name: "Create tag" }).click();
    await expect(dialog).toContainText("There's already a tag called Errand");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // Lunch can be renamed but offers no archive or merge.
    await active.locator('[data-tag="Lunch"]').getByRole("button", { name: /Edit/ }).click();
    const lunch = page.locator(`wa-dialog[open][label="Edit Lunch"]`);
    await expect(lunch.getByRole("button", { name: "Archive" })).toHaveCount(0);
    await lunch.getByRole("textbox", { name: "Name" }).fill("Midday");
    await lunch.getByRole("button", { name: "Save" }).click();
    await expect(active.locator('[data-tag="Midday"]')).toBeVisible();

    // Archive Gym: it moves to the archived section.
    await active.locator('[data-tag="Gym"]').getByRole("button", { name: /Edit/ }).click();
    await page
      .locator(`wa-dialog[open][label="Edit Gym"]`)
      .getByRole("button", { name: "Archive" })
      .click();
    await expect(active.locator('[data-tag="Gym"]')).toHaveCount(0);
    await expect(page.getByText("Archived (1)")).toBeVisible();

    // Merge Other into Personal.
    await active.locator('[data-tag="Other"]').getByRole("button", { name: /Edit/ }).click();
    await page
      .locator(`wa-dialog[open][label="Edit Other"]`)
      .getByRole("button", { name: /Merge/ })
      .click();
    const merge = page.locator(`wa-dialog[open][label="Merge Other"]`);
    await merge.getByRole("combobox", { name: "Merge into" }).click();
    await page.getByRole("option", { name: "Personal" }).click();
    await merge.getByRole("button", { name: "Merge", exact: true }).click();
    await expect(merge).toBeHidden();
    await expect(active.locator('[data-tag="Other"]')).toHaveCount(0);
    const tags = await api<TagDto[]>(page.request, "GET", "/tags");
    expect(tags.map((t) => t.name)).toEqual(
      expect.arrayContaining(["Midday", "Errand", "Gym", "Personal"]),
    );
    expect(tags.map((t) => t.name)).not.toContain("Other");
  });

  test("reorders with the move buttons", async ({ page }) => {
    await createUser(page);
    await page.goto("/tags");
    const active = page.getByRole("list", { name: "Active tags" });
    await expect(active.locator("[data-tag]").first()).toHaveAttribute("data-tag", "Lunch");
    await page.getByRole("button", { name: "Move Errand up" }).click();
    await expect(active.locator("[data-tag]").first()).toHaveAttribute("data-tag", "Errand");
    const tags = await api<TagDto[]>(page.request, "GET", "/tags");
    expect(tags[0]?.name).toBe("Errand");
  });
});
