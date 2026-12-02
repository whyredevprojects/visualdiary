import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MeDto } from "../../src/shared/api";
import {
  ORIGIN,
  rawFetch,
  resetNow,
  saveEntry,
  setNow,
  signInWithCode,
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

  it("signs up with the shared account system and loads /me with defaults", async () => {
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

  it("blocks cross-origin writes", async () => {
    const client = await signUp();
    const cookie = (await client.request("GET", "/api/me")).ok;
    expect(cookie).toBe(true);
    const res = await rawFetch("/api/settings", {
      method: "PATCH",
      headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(403);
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
  it("signs a Sprint Diary user into Tidemark by code, as the same account", async () => {
    // An account created in Sprint Diary: a row in the shared identity DB.
    const id = `sd-${crypto.randomUUID()}`;
    const email = `shared-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const now = Date.now();
    await env.ACCOUNTS_DB.prepare(
      "insert into users (id, name, email, email_verified, created_at, updated_at) values (?, 'From Diary', ?, 1, ?, ?)",
    )
      .bind(id, email, now, now)
      .run();

    const client = new TestClient();
    await signInWithCode(client, email, "Someone Else");
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.user).toMatchObject({ id, email, name: "From Diary" });
  });

  it("has no password endpoints", async () => {
    for (const path of ["/api/auth/sign-up/email", "/api/auth/sign-in/email"]) {
      const res = await new TestClient().request("POST", path, {
        email: "x@example.com",
        password: "correct horse battery",
      });
      expect(res.status).toBe(404);
    }
  });
});
