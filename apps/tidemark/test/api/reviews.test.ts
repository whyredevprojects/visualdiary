import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReviewDetailDto, ReviewDto, ReviewSummaryDto, TodayDto } from "../../src/shared/api";
import { ORIGIN, rawFetch, resetNow, saveEntry, setNow, signUp } from "../helpers";

const answers = (first: string): [string, string, string, string] => [first, "", "", ""];

beforeEach(() => setNow("2026-11-30T12:00:00Z")); // Monday
afterEach(resetNow);

describe("reviews", () => {
  it("writes a weekly review in its window and reads it back with the pre-read", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-23", "morning", { doDifferently: "Close Slack" });
    await saveEntry(c, "2026-11-23", "evening", { feel: 4, intentionOutcome: "held" });
    await saveEntry(c, "2026-11-24", "evening", { feel: 2 });

    const saved = await c.json<ReviewDto>("PUT", "/api/reviews/week/2026-W48", {
      answers: ["Shipped it", "Slack", "Mornings work", "Ask for review early"],
      status: "done",
    });
    expect(saved).toMatchObject({
      periodType: "week",
      periodKey: "2026-W48",
      status: "done",
      private: false,
    });

    const detail = await c.json<ReviewDetailDto>("GET", "/api/reviews/week/2026-W48");
    expect(detail).toMatchObject({
      label: "23–29 Nov 2026",
      from: "2026-11-23",
      to: "2026-11-29",
      window: { state: "open", opensAt: Date.parse("2026-11-27T12:00:00Z") },
      prevKey: "2026-W47",
      nextKey: "2026-W49",
    });
    expect(detail.review?.answers[0]).toBe("Shipped it");
    expect(detail.preRead.entries.map((e) => `${e.date}:${e.type}`)).toEqual([
      "2026-11-23:evening",
      "2026-11-23:morning",
      "2026-11-24:evening",
    ]);
    expect(detail.preRead.daysReflected).toBe(2);
    expect(detail.preRead.intentions).toEqual([
      { date: "2026-11-23", text: "Close Slack", outcome: "held" },
    ]);
    expect(detail.preRead.feel).toEqual([
      { date: "2026-11-23", feel: 4 },
      { date: "2026-11-24", feel: 2 },
    ]);
  });

  it("refuses writes before the window opens and after it closes", async () => {
    const c = await signUp();
    const early = await c.error(
      "PUT",
      "/api/reviews/week/2026-W49",
      { answers: answers("x"), status: "draft" },
      403,
    );
    expect(early.error).toMatchObject({
      code: "read_only",
      message: "This review opens Friday at noon.",
    });
    // W45 (2–8 Nov) closed at the end of 22 Nov.
    const late = await c.error(
      "PUT",
      "/api/reviews/week/2026-W45",
      { answers: answers("x"), status: "draft" },
      403,
    );
    expect(late.error.code).toBe("read_only");
    const d = await c.json<ReviewDetailDto>("GET", "/api/reviews/week/2026-W49");
    expect(d.window.state).toBe("not_open");
    expect(d.nextKey).toBeNull();
    // W46 (9–15 Nov) is open until the end of 29 Nov: closed now.
    expect((await c.json<ReviewDetailDto>("GET", "/api/reviews/week/2026-W46")).window.state).toBe(
      "closed",
    );
  });

  it("opens the month on its last working day at noon", async () => {
    const c = await signUp();
    setNow("2026-11-30T11:59:00Z");
    await c.error(
      "PUT",
      "/api/reviews/month/2026-11",
      { answers: answers("x"), status: "draft" },
      403,
    );
    setNow("2026-11-30T12:00:00Z");
    const saved = await c.json<ReviewDto>("PUT", "/api/reviews/month/2026-11", {
      answers: answers("Glad"),
      status: "draft",
    });
    expect(saved.status).toBe("draft");
    // October stays writable until the end of November.
    await c.json("PUT", "/api/reviews/month/2026-10", { answers: answers("Oct"), status: "done" });
    setNow("2026-12-01T04:00:00Z");
    await c.error(
      "PUT",
      "/api/reviews/month/2026-10",
      { answers: answers("Oct"), status: "done" },
      403,
    );
  });

  it("includes the month's weekly reviews in its pre-read", async () => {
    const c = await signUp();
    await c.json("PUT", "/api/reviews/week/2026-W48", {
      answers: answers("Week 48"),
      status: "done",
    });
    const d = await c.json<ReviewDetailDto>("GET", "/api/reviews/month/2026-11");
    expect(d.label).toBe("November 2026");
    expect(d.preRead.weeklyReviews.map((r) => r.periodKey)).toEqual(["2026-W48"]);
    expect(d.window.state).toBe("open");
  });

  it("needs one answer to be done, and validates keys and lengths", async () => {
    const c = await signUp();
    await c.error(
      "PUT",
      "/api/reviews/week/2026-W48",
      { answers: ["", " ", "", ""], status: "done" },
      400,
    );
    await c.json("PUT", "/api/reviews/week/2026-W48", {
      answers: ["", "", "", ""],
      status: "draft",
    });
    await c.error(
      "PUT",
      "/api/reviews/week/2026-W48",
      { answers: [`${"x".repeat(2001)}`, "", "", ""], status: "draft" },
      400,
    );
    await c.error("GET", "/api/reviews/week/2026-11", undefined, 400);
    await c.error("GET", "/api/reviews/month/2026-W48", undefined, 400);
    await c.error("GET", "/api/reviews/year/2026", undefined, 400);
    await c.error("GET", "/api/reviews/week/2025-W53", undefined, 400);
  });

  it("lists summaries newest first", async () => {
    const c = await signUp();
    await c.json("PUT", "/api/reviews/week/2026-W47", {
      answers: ["", "Line one\nline two", "", ""],
      status: "done",
    });
    await c.json("PUT", "/api/reviews/week/2026-W48", {
      answers: answers("Latest"),
      status: "draft",
    });
    const list = await c.json<ReviewSummaryDto[]>("GET", "/api/reviews?type=week");
    expect(list.map((r) => [r.periodKey, r.firstLine, r.status])).toEqual([
      ["2026-W48", "Latest", "draft"],
      ["2026-W47", "Line one", "done"],
    ]);
    expect(list[0]?.label).toBe("23–29 Nov 2026");
    expect(await c.json("GET", "/api/reviews?type=month")).toEqual([]);
    await c.error("GET", "/api/reviews", undefined, 400);
  });
});

describe("skipping a review", () => {
  const open = async (c: Awaited<ReturnType<typeof signUp>>) =>
    (await c.json<TodayDto>("GET", "/api/today")).openReviews.map(
      (r) => `${r.periodType}:${r.periodKey}`,
    );

  it("leaves the period (and older open ones of its kind) out of Today until undone", async () => {
    const c = await signUp();
    // Monday 30 Nov: W48 and W47 are open, November opens at noon, October is open.
    expect(await open(c)).toEqual([
      "week:2026-W48",
      "week:2026-W47",
      "month:2026-11",
      "month:2026-10",
    ]);

    const res = await c.request("PUT", "/api/reviews/week/2026-W48/skip");
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    // Idempotent.
    expect((await c.request("PUT", "/api/reviews/week/2026-W48/skip")).status).toBe(204);
    // Until the next week: W47 isn't surfaced in its place; months are untouched.
    expect(await open(c)).toEqual(["month:2026-11", "month:2026-10"]);

    // Undo, also idempotent.
    expect((await c.request("DELETE", "/api/reviews/week/2026-W48/skip")).status).toBe(204);
    expect((await c.request("DELETE", "/api/reviews/week/2026-W48/skip")).status).toBe(204);
    expect(await open(c)).toEqual([
      "week:2026-W48",
      "week:2026-W47",
      "month:2026-11",
      "month:2026-10",
    ]);
  });

  it("skips an older week without touching the newer one", async () => {
    const c = await signUp();
    expect((await c.request("PUT", "/api/reviews/week/2026-W47/skip")).status).toBe(204);
    expect(await open(c)).toEqual(["week:2026-W48", "month:2026-11", "month:2026-10"]);
  });

  it("keeps an older skip when a newer one is undone", async () => {
    const c = await signUp();
    await c.request("PUT", "/api/reviews/week/2026-W47/skip");
    await c.request("PUT", "/api/reviews/week/2026-W48/skip");
    expect(await open(c)).toEqual(["month:2026-11", "month:2026-10"]);
    expect((await c.request("DELETE", "/api/reviews/week/2026-W48/skip")).status).toBe(204);
    expect(await open(c)).toEqual(["week:2026-W48", "month:2026-11", "month:2026-10"]);
  });

  it("skips a month on its own", async () => {
    const c = await signUp();
    expect((await c.request("PUT", "/api/reviews/month/2026-11/skip")).status).toBe(204);
    expect(await open(c)).toEqual(["week:2026-W48", "week:2026-W47"]);
  });

  it("doesn't touch the review, which can still be written and read", async () => {
    const c = await signUp();
    await c.json("PUT", "/api/reviews/week/2026-W48", {
      answers: answers("Started"),
      status: "draft",
    });
    await c.request("PUT", "/api/reviews/week/2026-W48/skip");
    const detail = await c.json<ReviewDetailDto>("GET", "/api/reviews/week/2026-W48");
    expect(detail.window.state).toBe("open");
    expect(detail.review?.answers[0]).toBe("Started");
    const done = await c.json<ReviewDto>("PUT", "/api/reviews/week/2026-W48", {
      answers: answers("Wrote it anyway"),
      status: "done",
    });
    expect(done.status).toBe("done");
    const list = await c.json<ReviewSummaryDto[]>("GET", "/api/reviews?type=week");
    expect(list.map((r) => r.periodKey)).toEqual(["2026-W48"]);
    expect(await open(c)).toEqual(["month:2026-11", "month:2026-10"]);
  });

  it("shows the next week's review as normal", async () => {
    const c = await signUp();
    await c.request("PUT", "/api/reviews/week/2026-W48/skip");
    // Friday 4 Dec, after noon: W49 opens; W48 stays skipped.
    setNow("2026-12-04T13:00:00Z");
    expect(await open(c)).toEqual(["week:2026-W49", "month:2026-11"]);
  });

  it("is per user", async () => {
    const a = await signUp();
    const b = await signUp();
    await a.request("PUT", "/api/reviews/week/2026-W48/skip");
    expect((await open(b))[0]).toBe("week:2026-W48");
    // B's undo doesn't touch A's skip.
    expect((await b.request("DELETE", "/api/reviews/week/2026-W48/skip")).status).toBe(204);
    expect(await open(a)).toEqual(["month:2026-11", "month:2026-10"]);
  });

  it("only skips an open period with a valid key, and needs a session", async () => {
    const c = await signUp();
    await c.error("PUT", "/api/reviews/week/2026-11/skip", undefined, 400);
    await c.error("PUT", "/api/reviews/month/2026-W48/skip", undefined, 400);
    await c.error("PUT", "/api/reviews/year/2026/skip", undefined, 400);
    await c.error("DELETE", "/api/reviews/week/2026-W99/skip", undefined, 400);
    // Not open yet (W49 opens Friday), or closed (W46 closed on Sunday).
    await c.error("PUT", "/api/reviews/week/2026-W49/skip", undefined, 403);
    await c.error("PUT", "/api/reviews/week/2026-W46/skip", undefined, 403);
    await c.error("PUT", "/api/reviews/week/2026-W48/nope", undefined, 404);
    const anon = await rawFetch("/api/reviews/week/2026-W48/skip", {
      method: "PUT",
      headers: { Origin: ORIGIN },
    });
    expect(anon.status).toBe(401);
  });
});
