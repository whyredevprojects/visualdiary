import { compartments, expect, STUB_USER, signInAsStub, test } from "./helpers";

const TOOLS = [
  ["Planning Poker", "https://poker.deskdrawer.work/"],
  ["Tidemark", "https://tidemark.deskdrawer.work/"],
  ["Sandglass", "https://sandglass.deskdrawer.work/"],
  ["Sprint Diary", "https://sprintdiary.deskdrawer.work/"],
] as const;

test.describe("home, signed out", () => {
  test("pitches the tools and links each compartment to its tool", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle("Desk Drawer");
    await expect(
      page.getByRole("heading", { level: 1, name: "Small tools for the working day." }),
    ).toBeVisible();
    const links = compartments(page);
    await expect(links).toHaveCount(TOOLS.length);
    for (const [index, [name, href]] of TOOLS.entries()) {
      const link = links.nth(index);
      await expect(link).toHaveAccessibleName(new RegExp(`^${name}\\. `));
      await expect(link).toHaveAttribute("href", href.replace(/\/$/, ""));
    }
    await expect(page.getByText("Room for more")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "One key" })).toBeVisible();
  });

  test("sign-in goes through /login to the accounts Worker, returning home", async ({
    page,
    baseURL,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
      "href",
      "/login",
    );
    const res = await page.request.get("/login", { maxRedirects: 0 });
    expect(res.status()).toBe(302);
    const location = new URL(res.headers().location ?? "");
    expect(`${location.origin}${location.pathname}`).toBe("http://localhost:5176/login");
    expect(location.searchParams.get("return_to")).toBe(`${baseURL}/`);
  });

  test("the appearance toggle switches scheme and remembers it", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    const html = page.locator("html");
    await expect(html).toHaveClass(/wa-light/);
    await page.getByRole("radio", { name: "Dark" }).click();
    await expect(html).toHaveClass(/wa-dark/);
    await page.reload();
    await expect(html).toHaveClass(/wa-dark/);
    await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
    await page.getByRole("radio", { name: "System" }).click();
    await expect(html).toHaveClass(/wa-light/);
  });

  test("About, Privacy and the 404 page", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole("heading", { level: 1, name: "About Desk Drawer" })).toBeVisible();
    await page.getByRole("link", { name: "Privacy" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();

    const res = await page.goto("/no-such-drawer");
    expect(res?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Nothing in this compartment" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Back to the drawer" }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("home, signed in (stub viewer)", () => {
  test("shows your drawer with the account menu, and signs out", async ({
    page,
    context,
    baseURL,
  }) => {
    await signInAsStub(context, baseURL ?? "");
    await page.goto("/");
    await expect(page).toHaveTitle("Your drawer · Desk Drawer");
    await expect(page.getByRole("heading", { level: 1, name: "Your drawer" })).toBeVisible();
    await expect(page.getByText(`Signed in as ${STUB_USER.email}`)).toBeVisible();
    await expect(compartments(page)).toHaveCount(TOOLS.length);
    await expect(page.getByRole("heading", { name: "One key" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: /Account menu/ }).click();
    const account = page.getByRole("menuitem", { name: "Account" });
    await expect(account).toBeVisible();
    await page.getByRole("menuitemcheckbox", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/wa-dark/);

    await page.getByRole("button", { name: /Account menu/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Small tools for the working day." }),
    ).toBeVisible();
    expect(await context.cookies()).not.toContainEqual(
      expect.objectContaining({ name: "dd_stub_viewer" }),
    );
  });
});
