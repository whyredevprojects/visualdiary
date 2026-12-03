import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import type { AccountsApi } from "@workspace/accounts/service";
import { FAKE_COOKIE_NAME } from "@workspace/accounts/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MeDto } from "../../src/shared/api";
import { app } from "../../src/worker/app";
import {
  ORIGIN,
  rawFetch,
  resetNow,
  saveEntry,
  setNow,
  signInAs,
  signUp,
  TestClient,
} from "../helpers";

const PROTECTED: [string, string][] = [
  ["GET", "/api/me"],
  ["PATCH", "/api/settings"],
  ["POST", "/api/settings/onboarded"],
  ["GET", "/api/today"],
  ["GET", "/api/entries?from=2026-11-01&to=2026-11-30"],
  ["GET", "/api/entries/search?q=x"],
  ["GET", "/api/days/2026-11-30"],
  ["PUT", "/api/days/2026-11-30/morning"],
  ["DELETE", "/api/days/2026-11-30/morning"],
  ["GET", "/api/reviews?type=week"],
  ["GET", "/api/reviews/week/2026-W48"],
  ["PUT", "/api/reviews/week/2026-W48"],
  ["GET", "/api/jottings?from=2026-11-01&to=2026-11-30"],
  ["PUT", "/api/jottings/00000000-0000-4000-8000-000000000000"],
  ["PATCH", "/api/jottings/00000000-0000-4000-8000-000000000000"],
  ["DELETE", "/api/jottings/00000000-0000-4000-8000-000000000000"],
  ["GET", "/api/search?q=x"],
  ["GET", "/api/insights"],
  ["GET", "/api/push/subscriptions"],
  ["POST", "/api/push/subscriptions"],
  ["DELETE", "/api/push/subscriptions"],
  ["POST", "/api/push/test"],
  ["GET", "/api/coach"],
  ["PUT", "/api/coach/key"],
  ["DELETE", "/api/coach/key"],
  ["PATCH", "/api/coach/settings"],
  ["POST", "/api/coach/notes"],
  ["GET", "/api/coach/notes?date=2026-11-30"],
  ["DELETE", "/api/coach/notes/x"],
  ["GET", "/api/coach/notes/x/sent"],
  ["GET", "/api/coach/experiments"],
  ["POST", "/api/coach/experiments"],
  ["PATCH", "/api/coach/experiments/x"],
  ["POST", "/api/coach/experiments/x/checkins"],
  ["POST", "/api/coach/talk-to/x"],
  ["GET", "/api/coach/memory"],
  ["PATCH", "/api/coach/memory/x"],
  ["DELETE", "/api/coach/memory/x"],
  ["DELETE", "/api/coach/data"],
  ["GET", "/api/export"],
  ["DELETE", "/api/data"],
];

describe("authentication", () => {
  beforeEach(() => setNow("2026-11-30T12:00:00Z"));
  afterEach(resetNow);

  it.each(PROTECTED)("%s %s needs a session", async (method, path) => {
    const res = await new TestClient().request(method, path, method === "GET" ? undefined : {});
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthorized" } });
  });

  it("signs in through the accounts service and loads /me with defaults", async () => {
    const client = await signUp("Ann");
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.user).toMatchObject({ name: "Ann", email: client.email.toLowerCase() });
    expect(me.settings).toEqual({
      timeZone: "UTC",
      workingDays: [1, 2, 3, 4, 5],
      nudges: {
        morning: { enabled: true, time: "08:30" },
        evening: { enabled: true, time: "17:30" },
        weekly: { enabled: true, time: "16:00" },
        monthly: { enabled: true, time: "16:00" },
      },
      routine: { morning: true, evening: true, weekly: true, monthly: true },
      followUpEnabled: true,
      quietHours: { start: "20:00", end: "07:00" },
      pausedUntil: null,
      autoPaused: false,
      onboardedAt: null,
    });
    expect(me.coach).toMatchObject({
      configured: false,
      enabled: false,
      tier: "thorough",
      touchpoints: { morning: true, evening: true, weekly: true, monthly: true },
      usage: { month: "2026-11", calls: 0, estimatedCents: 0, ceilingCents: 300 },
    });
  });

  it("blocks cross-origin and cross-site writes, sibling apps included", async () => {
    const client = await signUp();
    const cookie = [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const attempts: Record<string, string>[] = [
      { Origin: "https://evil.example" },
      // Another app on the shared domain: SameSite=Lax still sends the cookie.
      { Origin: "https://sandglass.deskdrawer.work", "Sec-Fetch-Site": "same-site" },
      { "Sec-Fetch-Site": "cross-site" },
    ];
    for (const headers of attempts) {
      for (const [method, path] of [
        ["PATCH", "/api/settings"],
        ["POST", "/api/auth/sign-out"],
        ["POST", "/api/auth/update-user"],
      ] as const) {
        const res = await rawFetch(path, {
          method,
          headers: { ...headers, Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Mallory" }),
        });
        expect({ method, path, status: res.status }).toEqual({ method, path, status: 403 });
      }
    }
    // Still signed in, still named as before.
    expect((await client.json<MeDto>("GET", "/api/me")).user.name).not.toBe("Mallory");
  });

  it("serves security headers on API responses", async () => {
    const res = await rawFetch("/api/config");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(ORIGIN).toBe("https://tidemark.test");
  });
});

describe("authorization isolation", () => {
  beforeEach(() => setNow("2026-11-30T12:00:00Z"));
  afterEach(resetNow);

  it("never shows or changes another user's data", async () => {
    const alice = await signUp("Alice");
    const bob = await signUp("Bob");
    await saveEntry(alice, "2026-11-30", "evening", { wentWell: "Alice secret plan" });
    await alice.json("PUT", "/api/reviews/week/2026-W48", {
      answers: ["Alice week", "", "", ""],
      status: "done",
    });

    const day = await bob.json<{ evening: unknown }>("GET", "/api/days/2026-11-30");
    expect(day.evening).toBeNull();
    expect(await bob.json("GET", "/api/entries/search?q=secret")).toEqual([]);
    expect(await bob.json("GET", "/api/entries?from=2026-11-01&to=2026-11-30")).toEqual([]);
    expect(await bob.json("GET", "/api/reviews?type=week")).toEqual([]);
    const review = await bob.json<{ review: unknown }>("GET", "/api/reviews/week/2026-W48");
    expect(review.review).toBeNull();
    // Bob deleting "his" evening for that day is a 404, and Alice's stays.
    expect((await bob.request("DELETE", "/api/days/2026-11-30/evening")).status).toBe(404);
    const aliceDay = await alice.json<{ evening: { wentWell: string } }>(
      "GET",
      "/api/days/2026-11-30",
    );
    expect(aliceDay.evening.wentWell).toBe("Alice secret plan");
    // Bob's data delete leaves Alice alone.
    expect((await bob.request("DELETE", "/api/data")).status).toBe(204);
    expect(await alice.json<unknown[]>("GET", "/api/entries/search?q=secret")).toHaveLength(1);
  });
});

describe("one account across products", () => {
  it("uses the account the accounts service knows, as the same user", async () => {
    // An account first used in another app of the suite.
    const email = `shared-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const elsewhere = await signInAs(new TestClient(), email, "From Diary");

    const client = new TestClient();
    await signInAs(client, email, "Someone Else");
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.user).toEqual(elsewhere);
    expect(me.user.name).toBe("From Diary");
  });

  it("serves none of the old sign-in endpoints itself", async () => {
    for (const [method, path] of [
      ["POST", "/api/auth/sign-up/email"],
      ["POST", "/api/auth/sign-in/email"],
      ["POST", "/api/auth/sign-in/magic-link"],
      ["POST", "/api/auth/sign-in/email-otp"],
      ["POST", "/api/auth/confirm-link"],
      ["GET", "/api/auth/get-session"],
      ["GET", "/api/auth/magic-link/verify?token=x"],
      ["GET", "/api/auth/dev-mailbox?to=x@example.com"],
    ] as const) {
      const res = await new TestClient().request(
        method,
        path,
        method === "POST"
          ? { email: "x@example.com", password: "correct horse battery" }
          : undefined,
      );
      expect({ path, status: res.status }).toEqual({ path, status: 404 });
    }
  });
});

/** Runs a request against the app with ACCOUNTS swapped for `service`. */
async function withService(service: Partial<AccountsApi>, request: Request): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await app.fetch(request, { ...env, ACCOUNTS: service as AccountsApi }, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

describe("central login", () => {
  it("answers /api/auth/session with the user, or null", async () => {
    expect(await new TestClient().json("GET", "/api/auth/session")).toEqual({ user: null });
    const client = await signUp("Sam");
    const { user } = await client.json<{ user: MeDto["user"] }>("GET", "/api/auth/session");
    expect(user).toMatchObject({ name: "Sam", email: client.email });
  });

  it("sends Sign in to the central login page, back to this origin and a safe path", async () => {
    const real = { kind: async () => "accounts" as const };
    const login = (query: string) =>
      withService(real, new Request(`${ORIGIN}/api/auth/login${query}`));

    let res = await login("?next=%2Fjournal%3Fq%3D1");
    expect(res.status).toBe(302);
    let target = new URL(res.headers.get("Location") ?? "");
    expect(`${target.origin}${target.pathname}`).toBe("https://accounts.test/login");
    expect(target.searchParams.get("return_to")).toBe(`${ORIGIN}/journal?q=1`);
    expect(target.searchParams.has("mode")).toBe(false);

    res = await login("?next=%2Fwelcome&mode=signup");
    target = new URL(res.headers.get("Location") ?? "");
    expect(target.searchParams.get("return_to")).toBe(`${ORIGIN}/welcome`);
    expect(target.searchParams.get("mode")).toBe("signup");

    // Anywhere off this app, or a Host header naming another, comes back to "/".
    for (const next of ["https://evil.example/x", "//evil.example", "/\\evil.example"]) {
      res = await withService(
        real,
        new Request(`${ORIGIN}/api/auth/login?next=${encodeURIComponent(next)}`, {
          headers: { Host: "evil.example" },
        }),
      );
      target = new URL(res.headers.get("Location") ?? "");
      expect(target.searchParams.get("return_to")).toBe(`${ORIGIN}/`);
    }
  });

  it("forwards old emailed links to the central confirm page", async () => {
    const res = await withService(
      { kind: async () => "accounts" as const },
      new Request(`${ORIGIN}/api/auth/confirm`),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://accounts.test/auth/confirm");
  });

  it("uses the dev sign-in form while the fake is bound", async () => {
    const res = await rawFetch("/api/auth/login?next=%2Fjournal");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/api/auth/dev-login?next=%2Fjournal");

    // The page overrides the app's Referrer-Policy: no-referrer, under which
    // browsers would post the form with `Origin: null`.
    const page = await rawFetch("/api/auth/dev-login?next=%2Fjournal");
    expect(await page.text()).toContain('<meta name="referrer" content="same-origin">');

    const email = `dev-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const form = await rawFetch("/api/auth/dev-login", {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: new URLSearchParams({ email, name: "Dev Person", next: "/journal" }),
    });
    expect(form.status).toBe(303);
    expect(form.headers.get("Location")).toBe("/journal");
    const [cookie = ""] = form.headers.getSetCookie();
    expect(cookie.startsWith(`${FAKE_COOKIE_NAME}=`)).toBe(true);

    const me = await rawFetch("/api/me", { headers: { Cookie: cookie.split(";")[0] ?? "" } });
    expect(((await me.json()) as MeDto).user).toMatchObject({ email, name: "Dev Person" });
  });

  it("hides the dev sign-in form from the real service", async () => {
    const res = await withService(
      { kind: async () => "accounts" as const },
      new Request(`${ORIGIN}/api/auth/dev-login`),
    );
    expect(res.status).toBe(404);
  });

  it("relays a renewed session cookie", async () => {
    const client = new TestClient();
    await signInAs(client, `renew-${crypto.randomUUID().slice(0, 8)}@example.com`, "Rae", {
      renew: true,
    });
    for (const path of ["/api/me", "/api/auth/session", "/api/today"]) {
      const res = await client.request("GET", path);
      expect(res.status).toBe(200);
      const [cookie = ""] = res.headers.getSetCookie();
      expect({ path, renewed: cookie.startsWith(`${FAKE_COOKIE_NAME}=`) }).toEqual({
        path,
        renewed: true,
      });
    }
  });

  it("signs out suite-wide and relays the expiring cookie", async () => {
    const client = await signUp();
    const other = new TestClient();
    for (const [name, value] of client.cookies) other.cookies.set(name, value);

    const res = await client.request("POST", "/api/auth/sign-out");
    expect(res.status).toBe(200);
    const expiring = res.headers.getSetCookie().find((c) => c.startsWith(`${FAKE_COOKIE_NAME}=`));
    expect(expiring).toMatch(/Max-Age=0/);
    expect((await client.request("GET", "/api/me")).status).toBe(401);
    // The session itself is gone, not just this client's cookie.
    expect((await other.request("GET", "/api/me")).status).toBe(401);
  });

  it("renames the account", async () => {
    const client = await signUp("Old Name");
    const { user } = await client.json<{ user: MeDto["user"] }>("POST", "/api/auth/update-user", {
      name: "  New Name  ",
    });
    expect(user.name).toBe("New Name");
    expect((await client.json<MeDto>("GET", "/api/me")).user.name).toBe("New Name");
    await client.error("POST", "/api/auth/update-user", { name: " " }, 400);
    await new TestClient().error("POST", "/api/auth/update-user", { name: "Anyone" }, 401);
  });

  it("answers 503, not signed out, when the accounts service fails", async () => {
    const broken = {
      kind: async () => "accounts" as const,
      getSession: async () => {
        throw new Error("Worker not found");
      },
    };
    const res = await withService(broken, new Request(`${ORIGIN}/api/me`));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "accounts_unavailable" } });
  });
});

describe("GET requests from other sites change nothing", () => {
  beforeEach(() => setNow("2026-11-30T12:00:00Z"));
  afterEach(resetNow);

  /** A GET carrying the session cookie, as a sibling app's page would send it. */
  function siblingGet(client: TestClient, path: string): Promise<Response> {
    const cookie = [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    return rawFetch(path, { headers: { Cookie: cookie, "Sec-Fetch-Site": "same-site" } });
  }

  const settingsRows = async (id: string) =>
    (
      await env.DB.prepare("select count(*) as n from settings where user_id = ?")
        .bind(id)
        .first<{ n: number }>()
    )?.n;

  it("doesn't create settings for a user who never opened Tidemark", async () => {
    const client = new TestClient();
    const user = await signInAs(client, `fresh-${crypto.randomUUID().slice(0, 8)}@example.com`);
    for (const path of ["/api/me", "/api/today", "/api/days/2026-11-30", "/api/insights"]) {
      expect((await siblingGet(client, path)).status).toBe(200);
    }
    expect(await settingsRows(user.id)).toBe(0);
    // Tidemark's own pages do create them.
    await client.json<MeDto>("GET", "/api/me");
    expect(await settingsRows(user.id)).toBe(1);
  });

  it("doesn't count as activity or lift an automatic pause", async () => {
    const client = await signUp();
    const { user } = await client.json<MeDto>("GET", "/api/me");
    await env.DB.prepare(
      "update settings set auto_paused = 1, last_active_at = 1 where user_id = ?",
    )
      .bind(user.id)
      .run();
    for (const path of ["/api/me", "/api/today"]) {
      const res = await siblingGet(client, path);
      expect(res.status).toBe(200);
    }
    const row = await env.DB.prepare(
      "select auto_paused as paused, last_active_at as active from settings where user_id = ?",
    )
      .bind(user.id)
      .first<{ paused: number; active: number }>();
    expect(row).toEqual({ paused: 1, active: 1 });
    // Opening Tidemark itself does.
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.settings.autoPaused).toBe(false);
  });
});
