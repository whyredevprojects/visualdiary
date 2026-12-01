/**
 * Shared fixtures and helpers for the end-to-end suite.
 *
 * - `test` gives every test its own client IP (CF-Connecting-IP), so the
 *   per-IP auth rate limiter (20 sign-in requests a minute, enforced by the
 *   local runtime too) never trips across a whole run.
 * - Users are created through the real auth API with `page.request`, which
 *   shares the browser context's cookies: after `createUser(page)` the page
 *   is signed in. Sign-in is passwordless, so the helpers ask for a sign-in
 *   email and read its code (or link) from the dev server's in-memory
 *   mailbox (DEV_MAILBOX=1 in .dev.vars.e2e).
 */

import {
  type APIRequestContext,
  type APIResponse,
  test as base,
  expect,
  type Page,
} from "@playwright/test";
import type {
  DayDto,
  EntryDto,
  MeDto,
  ReviewDetailDto,
  SettingsDto,
  TodayDto,
} from "../src/shared/api";
import type { EntryType, Weekday } from "../src/shared/domain";
import type { SaveEntryInput, UpdateSettingsInput } from "../src/shared/schemas";

export { expect };

/** Matches playwright.config.ts (timezoneId). */
export const TIME_ZONE = "Europe/Amsterdam";
export const ALL_DAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 7];

/** A random private client IP; collisions within a minute are vanishingly rare. */
function randomIp(): string {
  const byte = () => Math.floor(Math.random() * 254) + 1;
  return `10.${byte()}.${byte()}.${byte()}`;
}

export interface TestUser {
  name: string;
  email: string;
}

export const test = base.extend<{ clientIp: string }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright fixtures take an object pattern
  clientIp: async ({}, use) => {
    await use(randomIp());
  },
  extraHTTPHeaders: async ({ clientIp }, use) => {
    await use({ "CF-Connecting-IP": clientIp });
  },
});

let userCounter = 0;

/** A fresh, never-used identity. */
export function newUser(label = "user"): TestUser {
  userCounter += 1;
  const id = `${Date.now().toString(36)}${userCounter}${Math.random().toString(36).slice(2, 6)}`;
  return { name: `E2E ${label}`, email: `e2e-${label}-${id}@example.com` };
}

/** The header a same-origin browser request would carry. */
function originHeaders(): Record<string, string> {
  return { Origin: baseURL() };
}

export function baseURL(): string {
  const url = test.info().project.use.baseURL;
  if (!url) throw new Error("baseURL is not configured");
  return url;
}

async function ok<T>(res: APIResponse, what: string): Promise<T> {
  if (!res.ok()) throw new Error(`${what} failed: ${res.status()} ${await res.text()}`);
  if (res.status() === 204) return undefined as T;
  return (await res.json()) as T;
}

/** JSON API call (`/api` + path) in the given cookie jar. */
export async function api<T>(
  request: APIRequestContext,
  method: "GET" | "PUT" | "PATCH" | "POST" | "DELETE",
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await request.fetch(`/api${path}`, {
    method,
    headers: originHeaders(),
    ...(data !== undefined ? { data } : {}),
  });
  return ok<T>(res, `${method} ${path}`);
}

/** An email as the dev mailbox returns it (the sign-in email has a link and a code). */
export interface SentEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * The newest email sent to `to` (and different from `previous`, when given),
 * from the dev server's in-memory mailbox (DEV_MAILBOX=1 in .dev.vars.e2e).
 * Emails are sent after the response, so this polls briefly.
 */
export async function latestEmail(
  request: APIRequestContext,
  to: string,
  previous?: SentEmail,
): Promise<SentEmail> {
  let email: SentEmail | undefined;
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/auth/dev-mailbox?to=${encodeURIComponent(to)}`);
        if (!res.ok()) return false;
        email = (await res.json()) as SentEmail;
        return email.text !== previous?.text;
      },
      { message: `an email to ${to}` },
    )
    .toBe(true);
  if (!email) throw new Error(`No email to ${to}`);
  return email;
}

/** The sign-in link and code in a sign-in email. */
export function signInDetails(email: SentEmail): { link: string; code: string } {
  const link = /Link: (\S+)/.exec(email.text)?.[1];
  const code = /Code: (\d{6})/.exec(email.text)?.[1];
  if (!link || !code) throw new Error(`Not a sign-in email: ${email.text}`);
  return { link, code };
}

/** Asks for a sign-in email, as the sign-in and sign-up pages do. */
export async function requestSignInEmail(
  request: APIRequestContext,
  user: Pick<TestUser, "email"> & { name?: string },
): Promise<SentEmail> {
  // Read the mailbox first, so a stale email from earlier isn't mistaken for this one.
  const before = await request.get(`/api/auth/dev-mailbox?to=${encodeURIComponent(user.email)}`);
  const previous = before.ok() ? ((await before.json()) as SentEmail) : undefined;
  await ok(
    await request.post("/api/auth/sign-in/magic-link", {
      headers: originHeaders(),
      data: { email: user.email, name: user.name, callbackURL: "/today" },
    }),
    "request sign-in email",
  );
  return latestEmail(request, user.email, previous);
}

/**
 * Signs `request`'s cookie jar in by emailed code, creating the account
 * (named `user.name`) the first time.
 */
export async function signIn(
  request: APIRequestContext,
  user: Pick<TestUser, "email"> & { name?: string },
): Promise<void> {
  const { code } = signInDetails(await requestSignInEmail(request, user));
  await ok(
    await request.post("/api/auth/sign-in/email-otp", {
      headers: originHeaders(),
      data: { email: user.email, otp: code, name: user.name },
    }),
    "sign in with code",
  );
}

export interface SetupOptions {
  /** Defaults to every day, so "yesterday" is always the last working day. */
  workingDays?: Weekday[];
  settings?: UpdateSettingsInput;
  onboarded?: boolean;
}

/**
 * Creates a user in `request`'s cookie jar with explicit settings (the test
 * time zone, working days) and onboarding done, and returns the user.
 */
export async function setupUser(
  request: APIRequestContext,
  options: SetupOptions & { user?: TestUser } = {},
): Promise<TestUser> {
  const user = options.user ?? newUser();
  await signIn(request, user);
  await api<SettingsDto>(request, "PATCH", "/settings", {
    timeZone: TIME_ZONE,
    workingDays: options.workingDays ?? ALL_DAYS,
    ...options.settings,
  });
  if (options.onboarded !== false) await api(request, "POST", "/settings/onboarded");
  return user;
}

/** Signs the page's context in as a new, onboarded user. */
export function createUser(page: Page, options: SetupOptions = {}): Promise<TestUser> {
  return setupUser(page.request, options);
}

export const getToday = (request: APIRequestContext) => api<TodayDto>(request, "GET", "/today");
export const getMe = (request: APIRequestContext) => api<MeDto>(request, "GET", "/me");
export const getDay = (request: APIRequestContext, date: string) =>
  api<DayDto>(request, "GET", `/days/${date}`);

export function putEntry(
  request: APIRequestContext,
  date: string,
  type: EntryType,
  input: Partial<SaveEntryInput> & Pick<SaveEntryInput, "status">,
): Promise<EntryDto> {
  return api<EntryDto>(request, "PUT", `/days/${date}/${type}`, input);
}

export const getReview = (request: APIRequestContext, key: string) =>
  api<ReviewDetailDto>(request, "GET", `/reviews/week/${key}`);

/** YYYY-MM-DD arithmetic on calendar dates (no time zones involved). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday of a YYYY-MM-DD date: Monday 1 … Sunday 7. */
export function isoWeekday(date: string): Weekday {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (day === 0 ? 7 : day) as Weekday;
}

/* ── UI helpers ─────────────────────────────────────────────────────── */

/** The answer field of the current write step (wa-textarea, labelled by its prompt). */
export function answerField(page: Page, prompt: string) {
  return page.getByRole("textbox", { name: prompt });
}

/** Fills the answer for `prompt`, then presses Next. */
export async function answerStep(page: Page, prompt: string, text: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: prompt })).toBeVisible();
  await answerField(page, prompt).fill(text);
  await page.getByRole("button", { name: "Next" }).click();
}

/** The quiet autosave status line under the write and review forms. */
export function saveStatus(page: Page) {
  return page.locator(".tm-status");
}

/**
 * On the sign-in page: asks for a sign-in email and waits for the code step.
 * Returns the email that arrived.
 */
export async function requestCodeThroughUi(
  page: Page,
  user: Pick<TestUser, "email">,
): Promise<SentEmail> {
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const before = await page.request.get(
    `/api/auth/dev-mailbox?to=${encodeURIComponent(user.email)}`,
  );
  const previous = before.ok() ? ((await before.json()) as SentEmail) : undefined;
  await page.getByLabel("Email").fill(user.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("We sent a link and a 6-digit code to")).toBeVisible();
  return latestEmail(page.request, user.email, previous);
}

/** Signs in on the sign-in page by typing the emailed code. */
export async function signInThroughUi(page: Page, user: Pick<TestUser, "email">): Promise<void> {
  const email = await requestCodeThroughUi(page, user);
  // Six digits sign in without pressing the button.
  await page.getByLabel("Code").fill(signInDetails(email).code);
}

/* ── Jottings ───────────────────────────────────────────────────────── */

type JottingDto = import("../src/shared/api").JottingDto;
type JottingSavedDto = import("../src/shared/api").JottingSavedDto;
type CreateJottingInput = import("../src/shared/schemas").CreateJottingInput;

/** Creates a jotting through the API (a fresh client id unless one is given). */
export function putJotting(
  request: APIRequestContext,
  input: CreateJottingInput & { id?: string },
): Promise<JottingSavedDto> {
  const { id = crypto.randomUUID(), ...body } = input;
  return api<JottingSavedDto>(request, "PUT", `/jottings/${id}`, body);
}

export const getJottings = (request: APIRequestContext, from: string, to = from) =>
  api<JottingDto[]>(request, "GET", `/jottings?from=${from}&to=${to}`);
