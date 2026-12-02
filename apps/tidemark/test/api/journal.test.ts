import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  DayDto,
  EntryDto,
  InsightsDto,
  MeDto,
  SettingsDto,
  TodayDto,
} from "../../src/shared/api";
import { DEFAULT_ROUTINE } from "../../src/shared/domain";
import { resetNow, saveEntry, setNow, signUp } from "../helpers";

// Monday 30 November 2026, midday UTC.
const NOW = "2026-11-30T12:00:00Z";
const TODAY = "2026-11-30";

beforeEach(() => setNow(NOW));
afterEach(resetNow);

describe("settings", () => {
  it("patches partially and validates", async () => {
    const c = await signUp();
    const s = await c.json<SettingsDto>("PATCH", "/api/settings", {
      timeZone: "Europe/London",
      workingDays: [5, 1, 2, 2],
      nudges: { evening: { enabled: false, time: "18:15" } },
      quietHours: { start: "21:00", end: "06:30" },
      pausedUntil: "2026-12-07",
    });
    expect(s).toMatchObject({
      timeZone: "Europe/London",
      workingDays: [1, 2, 5],
      nudges: {
        morning: { enabled: true, time: "08:30" },
        evening: { enabled: false, time: "18:15" },
      },
      quietHours: { start: "21:00", end: "06:30" },
      pausedUntil: "2026-12-07",
    });
    const bad = await c.error("PATCH", "/api/settings", { timeZone: "Mars/Olympus" }, 400);
    expect(bad.error.fields?.timeZone).toBe("Unknown time zone");
    await c.error(
      "PATCH",
      "/api/settings",
      { nudges: { morning: { enabled: true, time: "08:10" } } },
      400,
    );
  });

  it("marks onboarding done once", async () => {
    const c = await signUp();
    const first = await c.json<SettingsDto>("POST", "/api/settings/onboarded");
    expect(first.onboardedAt).toBe(Date.parse(NOW));
    setNow("2026-12-01T12:00:00Z");
    const again = await c.json<SettingsDto>("POST", "/api/settings/onboarded");
    expect(again.onboardedAt).toBe(Date.parse(NOW));
  });

  it("keeps both of two concurrent PATCHes to different fields", async () => {
    const c = await signUp();
    await c.json<MeDto>("GET", "/api/me"); // creates the settings row
    await Promise.all([
      c.json<SettingsDto>("PATCH", "/api/settings", {
        followUpEnabled: false,
        nudges: { weekly: { enabled: false, time: "16:00" } },
      }),
      c.json<SettingsDto>("PATCH", "/api/settings", {
        pausedUntil: "2026-12-07",
        nudges: { monthly: { enabled: false, time: "16:00" } },
      }),
    ]);
    const { settings } = await c.json<MeDto>("GET", "/api/me");
    expect(settings.followUpEnabled).toBe(false);
    expect(settings.pausedUntil).toBe("2026-12-07");
    expect(settings.nudges.weekly.enabled).toBe(false);
    expect(settings.nudges.monthly.enabled).toBe(false);
  });

  it("keeps a routine change and a nudge change made concurrently", async () => {
    const c = await signUp();
    await c.json<MeDto>("GET", "/api/me");
    await Promise.all([
      c.json<SettingsDto>("PATCH", "/api/settings", { routine: { weekly: false } }),
      c.json<SettingsDto>("PATCH", "/api/settings", {
        followUpEnabled: false,
        nudges: { morning: { enabled: false, time: "09:00" } },
      }),
    ]);
    const { settings } = await c.json<MeDto>("GET", "/api/me");
    expect(settings.routine).toEqual({ ...DEFAULT_ROUTINE, weekly: false });
    expect(settings.followUpEnabled).toBe(false);
    expect(settings.nudges.morning).toEqual({ enabled: false, time: "09:00" });
  });
});

describe("settings: routine", () => {
  it("starts with every reflection point in the routine", async () => {
    const c = await signUp();
    const { settings } = await c.json<MeDto>("GET", "/api/me");
    expect(settings.routine).toEqual({
      morning: true,
      evening: true,
      weekly: true,
      monthly: true,
    });
  });

  it("defaults to the full routine for a row stored before the columns existed", async () => {
    const c = await signUp();
    const { user } = await c.json<MeDto>("GET", "/api/me");
    // Re-create the row naming only the pre-0005 columns, as an old row would be.
    await env.DB.prepare("delete from settings where user_id = ?").bind(user.id).run();
    await env.DB.prepare(
      `insert into settings (user_id, time_zone, working_days, morning_enabled, morning_time,
        evening_enabled, evening_time, weekly_enabled, weekly_time, monthly_enabled, monthly_time,
        follow_up_enabled, quiet_start, quiet_end, auto_paused, created_at, updated_at)
       values (?, 'UTC', '[1,2,3,4,5]', 1, '08:30', 1, '17:30', 1, '16:00', 1, '16:00',
        1, '20:00', '07:00', 0, 0, 0)`,
    )
      .bind(user.id)
      .run();
    const { settings } = await c.json<MeDto>("GET", "/api/me");
    expect(settings.routine).toEqual(DEFAULT_ROUTINE);
  });

  it("changes only the points a PATCH names, and never the nudges", async () => {
    const c = await signUp();
    const before = (await c.json<MeDto>("GET", "/api/me")).settings;
    const s = await c.json<SettingsDto>("PATCH", "/api/settings", {
      routine: { evening: false },
    });
    expect(s.routine).toEqual({ morning: true, evening: false, weekly: true, monthly: true });
    expect(s.nudges).toEqual(before.nudges);
    const two = await c.json<SettingsDto>("PATCH", "/api/settings", {
      routine: { morning: false, monthly: false },
    });
    expect(two.routine).toEqual({ morning: false, evening: false, weekly: true, monthly: false });
    expect(two.nudges).toEqual(before.nudges);
    // Back into the routine; the stored nudge was never touched.
    const back = await c.json<SettingsDto>("PATCH", "/api/settings", {
      routine: { evening: true },
    });
    expect(back.routine.evening).toBe(true);
    expect(back.nudges.evening).toEqual(before.nudges.evening);
    // Nudge changes leave the routine alone, too.
    const nudged = await c.json<SettingsDto>("PATCH", "/api/settings", {
      nudges: { weekly: { enabled: false, time: "15:00" } },
    });
    expect(nudged.routine).toEqual(back.routine);
    expect((await c.json<MeDto>("GET", "/api/me")).settings.routine).toEqual(back.routine);
  });

  it("rejects non-boolean routine values", async () => {
    const c = await signUp();
    await c.error("PATCH", "/api/settings", { routine: { morning: "no" } }, 400);
    await c.error("PATCH", "/api/settings", { routine: { evening: 0 } }, 400);
    await c.error("PATCH", "/api/settings", { routine: { weekly: null } }, 400);
    await c.error("PATCH", "/api/settings", { routine: false }, 400);
    const { settings } = await c.json<MeDto>("GET", "/api/me");
    expect(settings.routine).toEqual(DEFAULT_ROUTINE);
  });

  it("includes the routine in the export", async () => {
    const c = await signUp();
    await c.json("PATCH", "/api/settings", { routine: { weekly: false } });
    const res = await c.request("GET", "/api/export?format=json");
    const body = (await res.json()) as { settings: SettingsDto };
    expect(body.settings.routine).toEqual({ ...DEFAULT_ROUTINE, weekly: false });
  });
});

describe("entries: saving", () => {
  it("creates and updates by date and type, keeping createdAt", async () => {
    const c = await signUp();
    const a = await saveEntry(c, TODAY, "evening", { status: "draft", wentWell: "a" });
    expect(a).toMatchObject({
      date: TODAY,
      type: "evening",
      status: "draft",
      completedAt: null,
      form: null,
    });
    setNow("2026-11-30T13:00:00Z");
    const b = await saveEntry(c, TODAY, "evening", {
      wentWell: "b",
      feel: 4,
      intentionOutcome: "partly",
    });
    expect(b.id).toBe(a.id);
    expect(b.createdAt).toBe(a.createdAt);
    expect(b.updatedAt).toBe(Date.parse("2026-11-30T13:00:00Z"));
    expect(b).toMatchObject({
      status: "done",
      feel: 4,
      intentionOutcome: "partly",
      completedAt: b.updatedAt,
    });
  });

  it("lets drafts be empty but needs one answer to mark done", async () => {
    const c = await signUp();
    await saveEntry(c, TODAY, "morning", { wentWell: "", status: "draft" });
    const err = await c.error(
      "PUT",
      `/api/days/${TODAY}/morning`,
      { wentWell: "  ", status: "done" },
      400,
    );
    expect(err.error.message).toMatch(/at least one answer/);
  });

  it("enforces field limits and type-specific fields", async () => {
    const c = await signUp();
    await c.error(
      "PUT",
      `/api/days/${TODAY}/evening`,
      { doDifferently: "x".repeat(201), status: "draft" },
      400,
    );
    await c.error(
      "PUT",
      `/api/days/${TODAY}/evening`,
      { wentWell: "x".repeat(1001), status: "draft" },
      400,
    );
    const m = await c.error(
      "PUT",
      `/api/days/${TODAY}/morning`,
      { wentWell: "x", feel: 3, status: "done" },
      400,
    );
    expect(m.error.fields).toHaveProperty("feel");
    await c.error(
      "PUT",
      `/api/days/${TODAY}/evening`,
      { wentWell: "x", form: "short", status: "done" },
      400,
    );
    await c.error(
      "PUT",
      `/api/days/${TODAY}/evening`,
      { wentWell: "x", feel: 6, status: "done" },
      400,
    );
    await c.error("PUT", `/api/days/${TODAY}/lunch`, { wentWell: "x", status: "done" }, 400);
    await c.error("PUT", "/api/days/2026-02-30/evening", { wentWell: "x", status: "done" }, 400);
  });

  it("allows today and 7 days back, and nothing else", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-23", "evening");
    const old = await c.error(
      "PUT",
      "/api/days/2026-11-22/evening",
      { wentWell: "x", status: "done" },
      403,
    );
    expect(old.error).toMatchObject({ code: "read_only" });
    const future = await c.error(
      "PUT",
      "/api/days/2026-12-01/morning",
      { wentWell: "x", status: "done" },
      403,
    );
    expect(future.error.code).toBe("read_only");
    const day = await c.json<DayDto>("GET", "/api/days/2026-11-22");
    expect(day.editable).toBe(false);
    expect((await c.json<DayDto>("GET", "/api/days/2026-11-23")).editable).toBe(true);
  });

  it("applies the 04:00 rollover in the user's zone", async () => {
    const c = await signUp();
    await c.json("PATCH", "/api/settings", { timeZone: "America/New_York" });
    // 06:00Z is 01:00 in New York: still Sunday the 29th.
    setNow("2026-11-30T06:00:00Z");
    const today = await c.json<TodayDto>("GET", "/api/today");
    expect(today.date).toBe("2026-11-29");
    await c.error("PUT", `/api/days/${TODAY}/morning`, { wentWell: "x", status: "done" }, 403);
  });

  it("flags entries written after their day as backfilled, permanently", async () => {
    const c = await signUp();
    const late = await saveEntry(c, "2026-11-27", "evening");
    expect(late.backfilled).toBe(true);
    const now = await saveEntry(c, TODAY, "evening");
    expect(now.backfilled).toBe(false);
    setNow("2026-12-01T12:00:00Z");
    expect((await saveEntry(c, TODAY, "evening", { wentWell: "edit" })).backfilled).toBe(false);
  });

  it("picks the morning form from the last working day's evening", async () => {
    const c = await signUp();
    expect((await saveEntry(c, TODAY, "morning")).form).toBe("full");
    await saveEntry(c, "2026-11-27", "evening", { doDifferently: "Review Sam's PR first" });
    await c.request("DELETE", `/api/days/${TODAY}/morning`);
    expect((await saveEntry(c, TODAY, "morning", { doDifferently: "x" })).form).toBe("short");
    expect((await saveEntry(c, TODAY, "morning", { form: "full" })).form).toBe("full");
  });

  it("deletes within the window", async () => {
    const c = await signUp();
    await saveEntry(c, TODAY, "morning");
    expect((await c.request("DELETE", `/api/days/${TODAY}/morning`)).status).toBe(204);
    expect((await c.request("DELETE", `/api/days/${TODAY}/morning`)).status).toBe(404);
  });
});

describe("today and day views", () => {
  it("shows first-run state, then the derived intention", async () => {
    const c = await signUp();
    const empty = await c.json<TodayDto>("GET", "/api/today");
    expect(empty).toMatchObject({
      date: TODAY,
      isWorkingDay: true,
      lastWorkingDate: "2026-11-27",
      lastWorkingDayLabel: "Friday",
      intention: null,
      morning: null,
      evening: null,
      lastEvening: null,
      firstRun: true,
    });

    await saveEntry(c, "2026-11-27", "evening", { doDifferently: "Review Sam's PR first" });
    const t1 = await c.json<TodayDto>("GET", "/api/today");
    expect(t1.firstRun).toBe(false);
    expect(t1.intention).toEqual({
      text: "Review Sam's PR first",
      source: "previous_evening",
      fromDate: "2026-11-27",
    });
    expect(t1.lastEvening?.doDifferently).toBe("Review Sam's PR first");

    await saveEntry(c, TODAY, "morning", { doDifferently: "Close Slack after lunch" });
    const t2 = await c.json<TodayDto>("GET", "/api/today");
    expect(t2.intention).toEqual({
      text: "Close Slack after lunch",
      source: "morning",
      fromDate: TODAY,
    });
    expect(t2.morning?.doDifferently).toBe("Close Slack after lunch");
  });

  it("lists open review windows", async () => {
    const c = await signUp();
    const today = await c.json<TodayDto>("GET", "/api/today");
    // Monday 30 Nov: last week (W48) and the one before (W47) are open; W49 opens Friday;
    // November opens today at noon (it's the last working day); October is still open.
    expect(today.openReviews).toEqual([
      { periodType: "week", periodKey: "2026-W48", status: "missing" },
      { periodType: "week", periodKey: "2026-W47", status: "missing" },
      { periodType: "month", periodKey: "2026-11", status: "missing" },
      { periodType: "month", periodKey: "2026-10", status: "missing" },
    ]);
  });

  it("marks weekends as non-working and labels yesterday", async () => {
    const c = await signUp();
    setNow("2026-12-01T12:00:00Z");
    expect((await c.json<TodayDto>("GET", "/api/today")).lastWorkingDayLabel).toBe("yesterday");
    setNow("2026-12-05T12:00:00Z");
    expect((await c.json<TodayDto>("GET", "/api/today")).isWorkingDay).toBe(false);
  });

  it("clears an automatic pause when the app is opened", async () => {
    const c = await signUp();
    const { env } = await import("cloudflare:workers");
    const me = await c.json<MeDto>("GET", "/api/me");
    expect(me.settings.autoPaused).toBe(false);
    await env.DB.prepare("update settings set auto_paused = 1").run();
    await c.json("GET", "/api/today");
    expect((await c.json<MeDto>("GET", "/api/me")).settings.autoPaused).toBe(false);
    // Lifting the pause restarts the going-quiet count; an ordinary visit doesn't.
    const reset = await env.DB.prepare("select quiet_reset_at from settings where user_id = ?")
      .bind(me.user.id)
      .first<{ quiet_reset_at: number | null }>();
    expect(reset?.quiet_reset_at).toBe(Date.parse(NOW));
  });

  it("rejects years outside 1900–2999 with 400, not 500", async () => {
    const c = await signUp();
    for (const date of ["0100-01-01", "0999-06-15", "1899-12-31", "3000-01-01"]) {
      const err = await c.error("GET", `/api/days/${date}`, undefined, 400);
      expect(err.error.code).toBe("bad_request");
      await c.error("PUT", `/api/days/${date}/evening`, { wentWell: "x", status: "draft" }, 400);
      await c.error("GET", `/api/entries?from=${date}&to=2026-11-30`, undefined, 400);
    }
    await c.error("GET", "/api/reviews/week/0999-W10", undefined, 400);
    await c.error("GET", "/api/reviews/month/0500-01", undefined, 400);
    await c.error(
      "POST",
      "/api/coach/notes",
      { target: { kind: "entry", date: "0999-01-01", type: "evening" } },
      400,
    );
    expect((await c.request("GET", "/api/days/1900-01-01")).status).toBe(200);
  });
});

describe("listing and search", () => {
  it("lists a date range and validates it", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-24", "morning");
    await saveEntry(c, "2026-11-24", "evening");
    await saveEntry(c, TODAY, "evening");
    const list = await c.json<EntryDto[]>("GET", "/api/entries?from=2026-11-24&to=2026-11-25");
    expect(list.map((e) => `${e.date}:${e.type}`)).toEqual([
      "2026-11-24:evening",
      "2026-11-24:morning",
    ]);
    await c.error("GET", "/api/entries?from=2026-11-25&to=2026-11-24", undefined, 400);
    await c.error("GET", "/api/entries?from=2025-01-01&to=2026-11-30", undefined, 400);
    await c.error("GET", "/api/entries?from=2026-11-01", undefined, 400);
  });

  it("searches all text fields, case-insensitively, newest first, with literal wildcards", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-24", "evening", { wentWell: "Paired with Dana" });
    await saveEntry(c, "2026-11-25", "evening", { wentWell: "", didntGo: "dana was out" });
    await saveEntry(c, "2026-11-26", "evening", { wentWell: "Hit 50% coverage" });
    await saveEntry(c, "2026-11-27", "evening", {
      wentWell: "Hit 501 tests",
      doDifferently: "a_b",
    });
    const dana = await c.json<EntryDto[]>("GET", "/api/entries/search?q=DANA");
    expect(dana.map((e) => e.date)).toEqual(["2026-11-25", "2026-11-24"]);
    const pct = await c.json<EntryDto[]>(
      "GET",
      `/api/entries/search?q=${encodeURIComponent("50%")}`,
    );
    expect(pct.map((e) => e.date)).toEqual(["2026-11-26"]);
    const under = await c.json<EntryDto[]>("GET", "/api/entries/search?q=a_b");
    expect(under.map((e) => e.date)).toEqual(["2026-11-27"]);
    await c.error("GET", "/api/entries/search?q=%20", undefined, 400);
    await c.error("GET", `/api/entries/search?q=${"x".repeat(101)}`, undefined, 400);
  });
});

describe("insights", () => {
  it("returns the three cards' data", async () => {
    const c = await signUp();
    await saveEntry(c, "2026-11-24", "morning", { doDifferently: "Focus hour" });
    await saveEntry(c, "2026-11-24", "evening", { feel: 4, intentionOutcome: "held" });
    await saveEntry(c, "2026-11-25", "evening", { feel: 2, status: "draft" });
    const res = await c.json<InsightsDto>("GET", "/api/insights");
    expect(res.totalEntries).toBe(2);
    expect(res.rhythm).toHaveLength(78);
    expect(res.rhythm.find((d) => d.date === "2026-11-24")?.reflected).toBe(true);
    expect(res.rhythm.find((d) => d.date === "2026-11-25")?.reflected).toBe(false);
    expect(res.feelByWeek.at(-2)).toEqual({ weekKey: "2026-W48", average: 4 });
    expect(res.intentions).toEqual({ held: 1, partly: 0, not: 0, unanswered: 0 });
  });
});
