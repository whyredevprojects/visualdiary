import { expect, test } from "@playwright/test";
import { address, catchArrival, mail, requestEmail, requireWorker, TIDEMARK } from "./real";

/**
 * The real Worker: sign-in emails land in the dev mailbox (DEV_MAILBOX=1 in
 * .dev.vars.e2e). Skips itself when the Worker can't answer.
 */
requireWorker();

test("code: email, code, back to the deep link", async ({ page, request }) => {
  const arrived = await catchArrival(page);
  const email = address();
  await requestEmail(page, email);
  const { code } = await mail(request, email);
  await page.getByLabel("6-digit code").fill("000000" === code ? "111111" : "000000");
  await expect(page.getByText("That code didn't match.", { exact: false })).toBeVisible();
  await page.getByLabel("6-digit code").fill(code);
  // New accounts are named from the address by the Worker, so the handoff's
  // name question never comes up here.
  await expect(page.getByText("Returning you to")).toContainText("Tidemark");
  await expect.poll(arrived).toBe(TIDEMARK);
});

test("link opened in another browser lands in the same app", async ({ page, browser, request }) => {
  const email = address();
  await requestEmail(page, email);
  const { link } = await mail(request, email);

  const other = await browser.newContext();
  const phone = await other.newPage();
  const arrived = await catchArrival(phone);
  await phone.goto(link);
  await expect(phone.getByRole("heading", { name: "Sign in to Desk Drawer" })).toBeVisible();
  await phone.getByRole("button", { name: "Sign in" }).click();
  await expect.poll(arrived).toBe(TIDEMARK);

  // The first tab notices nothing (different browser), but the link is spent.
  await phone.goto(link);
  await phone.getByRole("button", { name: "Sign in" }).click();
  await expect(phone.getByRole("heading", { name: "This link can't be used" })).toBeVisible();
  await other.close();
});

test("the account page signs out", async ({ page, request }) => {
  const email = address();
  await requestEmail(page, email);
  const arrived = await catchArrival(page);
  await page.getByLabel("6-digit code").fill((await mail(request, email)).code);
  await expect.poll(arrived).toBe(TIDEMARK);
  await page.goto("/account");
  await expect(page.getByText(email).first()).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You're signed out" })).toBeVisible();
  await page.goto("/account");
  await expect(page.getByText("Your session ended.")).toBeVisible();
});
