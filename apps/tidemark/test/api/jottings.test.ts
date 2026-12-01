import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  DayDto,
  InsightsDto,
  JottingDto,
  JottingSavedDto,
  ReviewDetailDto,
  SearchResultDto,
  TodayDto,
} from "../../src/shared/api";
import type { CreateJottingInput } from "../../src/shared/schemas";
import { jottingRuntime } from "../../src/worker/routes/jottings";
import { resetNow, saveEntry, setNow, signUp, type TestClient, userIdOf } from "../helpers";

// Monday 30 November 2026, midday UTC.
const NOW = "2026-11-30T12:00:00Z";
const TODAY = "2026-11-30";
const t = (iso: string) => Date.parse(iso);

beforeEach(() => setNow(NOW));
afterEach(resetNow);

function put(
  c: TestClient,
  input: CreateJottingInput,
  id: string = crypto.randomUUID(),
  status = 201,
): Promise<JottingSavedDto> {
  return c.json<JottingSavedDto>("PUT", `/api/jottings/${id}`, input, status);
}

const list = (c: TestClient, from = TODAY, to = TODAY) =>
  c.json<JottingDto[]>("GET", `/api/jottings?from=${from}&to=${to}`);

/** Inserts rows straight into D1 (skipping the API's clamp and cap). */
async function seed(
  userId: string,
  rows: { date: string; localTime?: string; occurredAt?: number; text?: string }[],
): Promise<string[]> {
  const ids: string[] = [];
  const stmts = rows.map((r, i) => {
    const id = crypto.randomUUID();
    ids.push(id);
    const at = r.occurredAt ?? t(`${r.date}T09:00:00Z`) + i * 60_000;
    return env.DB.prepare(
      "insert into jottings (id, user_id, date, local_time, occurred_at, text, private, created_at, updated_at) values (?, ?, ?, ?, ?, ?, 0, ?, ?)",
    ).bind(id, userId, r.date, r.localTime ?? "09:00", at, r.text ?? `Seeded ${i}`, at, at);
  });
  await env.DB.batch(stmts);
  return ids;
}

describe("creating jottings", () => {
  it("creates with the date and clock fixed at save, and replays idempotently", async () => {
    const c = await signUp();
    const id = crypto.randomUUID();
    const first = await put(c, { text: "  Standup ran long, feeling flat  " }, id);
    expect(first.safetyBackstop).toBe(false);
    expect(first.jotting).toMatchObject({
      id,
      date: TODAY,
      localTime: "12:00",
      occurredAt: t(NOW),
      text: "Standup ran long, feeling flat",
      private: false,
      createdAt: t(NOW),
      updatedAt: t(NOW),
    });
    expect(first.jotting).not.toHaveProperty("userId");

    // A replay (offline retry) returns the stored row unchanged, even with a different body.
    const again = await put(c, { text: "Something else", private: true }, id, 200);
    expect(again.jotting).toEqual(first.jotting);
    expect(await list(c)).toEqual([first.jotting]);
  });

  it("validates the id and the text", async () => {
    const c = await signUp();
    await c.error("PUT", "/api/jottings/not-a-uuid", { text: "Hi" }, 400);
    const empty = await c.error("PUT", `/api/jottings/${crypto.randomUUID()}`, { text: "" }, 400);
    expect(empty.error.fields?.text).toBe("Write a few words first");
    await c.error("PUT", `/api/jottings/${crypto.randomUUID()}`, { text: "   \n " }, 400);
    await c.error("PUT", `/api/jottings/${crypto.randomUUID()}`, { text: "x".repeat(1001) }, 400);
    await c.error("PUT", `/api/jottings/${crypto.randomUUID()}`, {}, 400);
    await c.error(
      "PUT",
      `/api/jottings/${crypto.randomUUID()}`,
      { text: "Hi", occurredAt: -5 },
      400,
    );
    const max = await put(c, { text: "x".repeat(1000) });
    expect(max.jotting.text).toHaveLength(1000);
  });

  it("clamps the device clock: anything ahead is now, far back is the window's start", async () => {
    const c = await signUp();
    const ahead = await put(c, { text: "ahead", occurredAt: t(NOW) + 60 * 60_000 });
    expect(ahead.jotting.occurredAt).toBe(t(NOW));
    const skew = await put(c, { text: "skew", occurredAt: t(NOW) + 4 * 60_000 });
    expect(skew.jotting).toMatchObject({ occurredAt: t(NOW), localTime: "12:00" });
    const old = await put(c, { text: "old", occurredAt: t(NOW) - 10 * 86_400_000 });
    expect(old.jotting).toMatchObject({
      date: "2026-11-23",
      localTime: "04:00",
      occurredAt: t("2026-11-23T04:00:00Z"),
    });
    const earlier = await put(c, { text: "earlier", occurredAt: t("2026-11-28T18:30:00Z") });
    expect(earlier.jotting).toMatchObject({ date: "2026-11-28", localTime: "18:30" });
    const omitted = await put(c, { text: "omitted" });
    expect(omitted.jotting.occurredAt).toBe(t(NOW));
  });

  it("places a 03:30 jotting on the previous journal day, in the settings zone", async () => {
    const c = await signUp();
    await c.json("PATCH", "/api/settings", { timeZone: "Europe/Amsterdam" });
    const { jotting } = await put(c, {
      text: "can't sleep",
      occurredAt: t("2026-11-30T02:30:00Z"),
    });
    expect(jotting).toMatchObject({ date: "2026-11-29", localTime: "03:30" });
  });

  it("never lets a fast device clock push a jotting past 04:00 into tomorrow", async () => {
    setNow("2026-12-01T02:58:00Z"); // 03:58 in Amsterdam: still the 30th
    const c = await signUp();
    await c.json("PATCH", "/api/settings", { timeZone: "Europe/Amsterdam" });
    const { jotting } = await put(c, { text: "late", occurredAt: t("2026-12-01T03:02:00Z") });
    expect(jotting).toMatchObject({ date: "2026-11-30", localTime: "03:58" });
  });

  it("clamps an old stamp to 04:00 local on the oldest editable day, outside UTC", async () => {
    const c = await signUp();
    await c.json("PATCH", "/api/settings", { timeZone: "Europe/Amsterdam" });
    const { jotting } = await put(c, { text: "old", occurredAt: t(NOW) - 10 * 86_400_000 });
    // 04:00 in Amsterdam (UTC+1 in November) is 03:00Z.
    expect(jotting).toMatchObject({
      date: "2026-11-23",
      localTime: "04:00",
      occurredAt: t("2026-11-23T03:00:00Z"),
    });
  });

  it("loses a race to a replay of the same id gracefully: the stored row, 200", async () => {
    const c = await signUp();
    const id = crypto.randomUUID();
    // Another request (a sync replay) inserts the row after this one's checks.
    jottingRuntime.beforeInsert = async (racing) => {
      await env.DB.prepare(
        "insert into jottings (id, user_id, date, local_time, occurred_at, text, private, created_at, updated_at) values (?, ?, ?, '11:00', ?, 'the other one', 0, ?, ?)",
      )
        .bind(racing, await userIdOf(c), TODAY, t(NOW) - 3_600_000, t(NOW), t(NOW))
        .run();
    };
    try {
      const res = await put(c, { text: "this one" }, id, 200);
      expect(res.jotting).toMatchObject({ id, text: "the other one", localTime: "11:00" });
      // …and someone else's racing row is still refused, never returned.
      const other = await signUp();
      const otherId = crypto.randomUUID();
      jottingRuntime.beforeInsert = async (racing) => {
        await env.DB.prepare(
          "insert into jottings (id, user_id, date, local_time, occurred_at, text, private, created_at, updated_at) values (?, ?, ?, '11:00', 0, 'not yours', 0, 0, 0)",
        )
          .bind(racing, await userIdOf(c), TODAY)
          .run();
      };
      const taken = await other.error("PUT", `/api/jottings/${otherId}`, { text: "x" }, 409);
      expect(taken.error.code).toBe("jotting_id_taken");
    } finally {
      jottingRuntime.beforeInsert = async () => undefined;
    }
    expect(await list(c)).toHaveLength(2);
  });

  it("caps a day at 50, but still answers replays at the cap", async () => {
    const c = await signUp();
    const userId = await userIdOf(c);
    const ids = await seed(
      userId,
      Array.from({ length: 50 }, () => ({ date: TODAY })),
    );
    const capped = await c.error(
      "PUT",
      `/api/jottings/${crypto.randomUUID()}`,
      { text: "one more" },
      409,
    );
    expect(capped.error.code).toBe("jotting_daily_cap");
    const replay = await put(c, { text: "replay" }, ids[0], 200);
    expect(replay.jotting.text).toBe("Seeded 0");
    // Another day still has room.
    await put(c, { text: "yesterday", occurredAt: t("2026-11-29T18:00:00Z") });
  });

  it("flags text that matches the safety backstop, without calling anything", async () => {
    const c = await signUp();
    const flagged = await put(c, { text: "Some days I want to die." });
    expect(flagged.safetyBackstop).toBe(true);
    const fine = await put(c, { text: "This deploy is killing me" });
    expect(fine.safetyBackstop).toBe(false);
    // A replay reports the flag too.
    expect((await put(c, { text: "x" }, flagged.jotting.id, 200)).safetyBackstop).toBe(true);
  });
});

describe("editing and deleting", () => {
  it("patches text and private, within the editing window", async () => {
    const c = await signUp();
    const { jotting } = await put(c, { text: "first" });
    setNow("2026-11-30T13:00:00Z");
    const edited = await c.json<JottingSavedDto>("PATCH", `/api/jottings/${jotting.id}`, {
      text: "  second  ",
    });
    expect(edited.jotting).toMatchObject({
      text: "second",
      private: false,
      localTime: "12:00",
      occurredAt: t(NOW),
      updatedAt: t("2026-11-30T13:00:00Z"),
    });
    const hidden = await c.json<JottingSavedDto>("PATCH", `/api/jottings/${jotting.id}`, {
      private: true,
    });
    expect(hidden.jotting).toMatchObject({ text: "second", private: true });
    const flagged = await c.json<JottingSavedDto>("PATCH", `/api/jottings/${jotting.id}`, {
      text: "I want to die",
    });
    expect(flagged.safetyBackstop).toBe(true);

    await c.error("PATCH", `/api/jottings/${jotting.id}`, {}, 400);
    await c.error("PATCH", `/api/jottings/${jotting.id}`, { text: " " }, 400);
    await c.error("PATCH", `/api/jottings/${crypto.randomUUID()}`, { text: "x" }, 404);
    await c.error("PATCH", "/api/jottings/nope", { text: "x" }, 400);
  });

  it("keeps old jottings as written, but lets them be deleted", async () => {
    const c = await signUp();
    const { jotting } = await put(c, { text: "old news" });
    setNow("2026-12-07T12:00:00Z");
    // Seven days back is still editable.
    await c.json("PATCH", `/api/jottings/${jotting.id}`, { text: "still editable" });
    setNow("2026-12-08T12:00:00Z");
    const tooOld = await c.error("PATCH", `/api/jottings/${jotting.id}`, { private: true }, 403);
    expect(tooOld.error.code).toBe("jotting_too_old");
    expect((await c.request("DELETE", `/api/jottings/${jotting.id}`)).status).toBe(204);
    expect(await list(c, "2026-11-30", "2026-12-08")).toEqual([]);
    expect((await c.request("DELETE", `/api/jottings/${jotting.id}`)).status).toBe(404);
  });
});

describe("isolation", () => {
  it("never lets one user read, take over, change or delete another's jottings", async () => {
    const alice = await signUp("Alice");
    const bob = await signUp("Bob");
    const { jotting } = await put(alice, { text: "Alice's thought" });

    const taken = await bob.error("PUT", `/api/jottings/${jotting.id}`, { text: "Bob's" }, 409);
    expect(taken.error.code).toBe("jotting_id_taken");
    await bob.error("PATCH", `/api/jottings/${jotting.id}`, { text: "Bob's" }, 404);
    expect((await bob.request("DELETE", `/api/jottings/${jotting.id}`)).status).toBe(404);

    expect(await list(bob)).toEqual([]);
    expect((await bob.json<TodayDto>("GET", "/api/today")).jottings).toEqual([]);
    expect((await bob.json<DayDto>("GET", `/api/days/${TODAY}`)).jottings).toEqual([]);
    expect(await list(alice)).toEqual([jotting]);
  });
});

describe("reading jottings", () => {
  it("lists them on Today and the day, in time order, without counting as reflected", async () => {
    const c = await signUp();
    const late = await put(c, { text: "late", occurredAt: t("2026-11-30T11:30:00Z") });
    const early = await put(c, { text: "early", occurredAt: t("2026-11-30T08:15:00Z") });
    const yesterday = await put(c, { text: "yesterday", occurredAt: t("2026-11-29T20:00:00Z") });

    const today = await c.json<TodayDto>("GET", "/api/today");
    expect(today.jottings.map((j) => j.text)).toEqual(["early", "late"]);
    expect(today.firstRun).toBe(true);
    const day = await c.json<DayDto>("GET", `/api/days/${TODAY}`);
    expect(day.jottings).toEqual([early.jotting, late.jotting]);
    expect(day.morning).toBeNull();
    expect((await c.json<DayDto>("GET", "/api/days/2026-11-29")).jottings).toEqual([
      yesterday.jotting,
    ]);
    const insights = await c.json<InsightsDto>("GET", "/api/insights");
    expect(insights.totalEntries).toBe(0);
    expect(insights.rhythm.some((d) => d.reflected)).toBe(false);

    expect((await list(c, "2026-11-29", TODAY)).map((j) => j.text)).toEqual([
      "yesterday",
      "early",
      "late",
    ]);
  });

  it("validates the range like /entries", async () => {
    const c = await signUp();
    await c.error("GET", "/api/jottings?from=2026-11-25&to=2026-11-24", undefined, 400);
    await c.error("GET", "/api/jottings?from=2025-01-01&to=2026-11-30", undefined, 400);
    await c.error("GET", "/api/jottings?from=2026-11-01", undefined, 400);
    await c.error("GET", "/api/jottings?from=2026-02-30&to=2026-03-01", undefined, 400);
  });

  it("adds the week's jottings to the weekly pre-read, and none to the monthly one", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-26", "evening");
    const inWeek = await put(c, { text: "in week", occurredAt: t("2026-11-27T10:00:00Z") });
    await put(c, { text: "next week", occurredAt: t("2026-11-30T09:00:00Z") });

    const week = await c.json<ReviewDetailDto>("GET", "/api/reviews/week/2026-W48");
    expect(week.preRead.jottings).toEqual([inWeek.jotting]);
    // A jotting doesn't make a reflected day.
    expect(week.preRead.daysReflected).toBe(1);
    const month = await c.json<ReviewDetailDto>("GET", "/api/reviews/month/2026-11");
    expect(month.preRead.jottings).toEqual([]);
  });
});

describe("search (/api/search)", () => {
  const search = (c: TestClient, q: string) =>
    c.json<SearchResultDto[]>("GET", `/api/search?q=${encodeURIComponent(q)}`);
  const label = (r: SearchResultDto) =>
    r.kind === "entry"
      ? `${r.entry.date}:${r.entry.type}`
      : `${r.jotting.date}@${r.jotting.localTime}`;

  it("finds entries and jottings, newest first, evening then jottings then morning", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-27", "morning", { wentWell: "Dana paired with me" });
    await saveEntry(c, "2026-11-27", "evening", { wentWell: "Dana again" });
    await put(c, { text: "lunch with dana", occurredAt: t("2026-11-27T12:00:00Z") });
    await put(c, { text: "dana's demo", occurredAt: t("2026-11-27T15:30:00Z") });
    await put(c, { text: "Dana today", occurredAt: t("2026-11-30T09:00:00Z") });
    await saveEntry(c, "2026-11-26", "evening", { wentWell: "Nothing about her" });

    const results = await search(c, "dana");
    expect(results.map(label)).toEqual([
      "2026-11-30@09:00",
      "2026-11-27:evening",
      "2026-11-27@15:30",
      "2026-11-27@12:00",
      "2026-11-27:morning",
    ]);
    const first = results[0];
    expect(first?.kind).toBe("jotting");
    if (first?.kind === "jotting") expect(first.jotting.text).toBe("Dana today");
    // The old endpoint keeps its shape: entries only.
    const old = await c.json<{ type: string }[]>("GET", "/api/entries/search?q=dana");
    expect(old.map((e) => e.type)).toEqual(["morning", "evening"]);
  });

  it("matches wildcards literally, stays within the user, and validates the query", async () => {
    const alice = await signUp("Alice");
    const bob = await signUp("Bob");
    await put(alice, { text: "Hit 50% of the plan" });
    await put(alice, { text: "Hit 500 lines" });
    await put(bob, { text: "Bob hit 50% too" });
    expect((await search(alice, "50%")).map(label)).toEqual(["2026-11-30@12:00"]);
    expect(await search(bob, "plan")).toEqual([]);
    await alice.error("GET", "/api/search?q=", undefined, 400);
    await alice.error("GET", "/api/search?q=%20%20", undefined, 400);
    await alice.error("GET", `/api/search?q=${"x".repeat(101)}`, undefined, 400);
  });

  it("returns at most 50 results", async () => {
    const c = await signUp();
    const userId = await userIdOf(c);
    await seed(
      userId,
      Array.from({ length: 30 }, () => ({ date: "2026-11-29", text: "needle" })),
    );
    for (const date of ["2026-11-24", "2026-11-25", "2026-11-26"]) {
      await saveEntry(c, date, "evening", { wentWell: "needle" });
    }
    await seed(
      userId,
      Array.from({ length: 30 }, () => ({ date: "2026-11-28", text: "needle" })),
    );
    const results = await search(c, "needle");
    expect(results).toHaveLength(50);
    // Newest first: the 29th's 30, then 20 of the 28th's; no entries make the cut.
    expect(results.every((r) => r.kind === "jotting")).toBe(true);
  });

  it("cuts at 50 in day order when one date has both entries and jottings", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-29", "morning", { wentWell: "needle in the morning" });
    await saveEntry(c, "2026-11-29", "evening", { wentWell: "needle in the evening" });
    await seed(
      await userIdOf(c),
      Array.from({ length: 49 }, (_, i) => ({ date: "2026-11-29", text: `needle ${i}` })),
    );
    await saveEntry(c, "2026-11-28", "evening", { wentWell: "needle the day before" });
    const results = await search(c, "needle");
    expect(results).toHaveLength(50);
    // The evening, then the 49 jottings latest first; the morning and the 28th fall off.
    expect(label(results[0] as SearchResultDto)).toBe("2026-11-29:evening");
    const texts = results
      .slice(1)
      .map((r) => (r.kind === "jotting" ? r.jotting.text : `entry:${r.entry.type}`));
    expect(texts).toEqual(Array.from({ length: 49 }, (_, i) => `needle ${48 - i}`));
  });
});

describe("forgetting what the coach drew from (§7.2)", () => {
  async function memory(userId: string, kind: "weekly" | "monthly", key: string) {
    await env.DB.prepare(
      "insert into memories (id, user_id, kind, period_key, text, stale, edited_by_user, headline, updated_at) values (?, ?, ?, ?, 'memory', 0, 0, null, 0)",
    )
      .bind(crypto.randomUUID(), userId, kind, key)
      .run();
  }
  const staleness = async (userId: string) =>
    Object.fromEntries(
      (
        await env.DB.prepare("select period_key, stale from memories where user_id = ?")
          .bind(userId)
          .all<{ period_key: string; stale: number }>()
      ).results.map((r) => [r.period_key, r.stale === 1]),
    );

  it("a deleted jotting stales every month its week overlaps", async () => {
    setNow("2026-12-03T12:00:00Z");
    const c = await signUp();
    const userId = await userIdOf(c);
    // 2026-12-02 is in W49 (30 Nov – 6 Dec), so November's synthesis read it too.
    const { jotting } = await put(c, { text: "Wednesday", occurredAt: t("2026-12-02T10:00:00Z") });
    for (const [kind, key] of [
      ["weekly", "2026-W49"],
      ["monthly", "2026-11"],
      ["monthly", "2026-12"],
      ["monthly", "2026-10"],
    ] as const) {
      await memory(userId, kind, key);
    }
    expect((await c.request("DELETE", `/api/jottings/${jotting.id}`)).status).toBe(204);
    expect(await staleness(userId)).toEqual({
      "2026-W49": true,
      "2026-11": true,
      "2026-12": true,
      "2026-10": false,
    });
  });

  it("so does a deleted entry", async () => {
    setNow("2026-12-03T12:00:00Z");
    const c = await signUp();
    const userId = await userIdOf(c);
    await saveEntry(c, "2026-12-02", "evening");
    await memory(userId, "monthly", "2026-11");
    await memory(userId, "weekly", "2026-W48");
    expect((await c.request("DELETE", "/api/days/2026-12-02/evening")).status).toBe(204);
    expect(await staleness(userId)).toEqual({ "2026-11": true, "2026-W48": false });
  });
});
