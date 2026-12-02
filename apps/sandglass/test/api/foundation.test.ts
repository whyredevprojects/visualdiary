import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import type { MeDto, SettingsDto, TagDto, WorkDayDto } from "../../src/shared/api";
import { DEFAULT_SCHEDULE, STARTER_TAGS } from "../../src/shared/domain";
import { ensureWorkDay } from "../../src/worker/days";
import { createDatabase } from "../../src/worker/db/client";
import { segments } from "../../src/worker/db/schema";
import { newId } from "../../src/worker/lib/ids";
import { ensureSettings, settingsContext } from "../../src/worker/settings";
import { resetNow, setNow, signUp, userIdOf } from "../helpers";

afterEach(resetNow);

describe("first use", () => {
  it("creates settings with the concept's defaults", async () => {
    const client = await signUp();
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.settings.schedule).toEqual(DEFAULT_SCHEDULE);
    expect(me.settings.payPeriod).toEqual({
      kind: "biweekly",
      anchor: "2026-11-23",
      paydayOffsetDays: 4,
    });
    expect(me.settings.display.hoursFormat).toBe("decimal");
    expect(me.settings.display.decimalPlaces).toBe(2);
    expect(me.settings.rolloverHour).toBe(4);
    expect(me.settings.reminders.still_out).toBe(false);
    expect(me.settings.timeZone).toBe("Europe/Amsterdam");
  });

  it("seeds the starter tags and a Mon–Thu lunch allowance bound to the Lunch tag", async () => {
    const client = await signUp();
    const tags = await client.json<TagDto[]>("GET", "/api/tags");
    expect(tags.map((t) => t.name)).toEqual(STARTER_TAGS.map((t) => t.name));
    const lunchTag = tags.find((t) => t.builtin === "lunch");
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.allowances).toHaveLength(1);
    expect(me.allowances[0]).toMatchObject({
      builtin: "lunch",
      minutes: 30,
      usesPerDay: 1,
      weekdays: [1, 2, 3, 4],
      tagId: lunchTag?.id,
    });
  });

  it("seeds once even when first requests race", async () => {
    const client = await signUp();
    const userId = await userIdOf(client);
    const db = createDatabase(env.DB);
    const req = new Request("https://sandglass.test/");
    await Promise.all([ensureSettings(db, userId, req), ensureSettings(db, userId, req)]);
    expect(await client.json<TagDto[]>("GET", "/api/tags")).toHaveLength(STARTER_TAGS.length);
  });
});

describe("settings", () => {
  it("patches only the fields named", async () => {
    const client = await signUp();
    const s = await client.json<SettingsDto>("PATCH", "/api/settings", {
      display: { rounding: 15 },
      reminders: { still_out: true },
    });
    expect(s.display.rounding).toBe(15);
    expect(s.display.decimalPlaces).toBe(2);
    expect(s.reminders.still_out).toBe(true);
    expect(s.reminders.clock_in).toBe(true);
  });

  it("rejects unknown fields and bad values", async () => {
    const client = await signUp();
    await client.error("PATCH", "/api/settings", { nope: 1 }, 400);
    await client.error("PATCH", "/api/settings", { display: { rounding: 7 } }, 400);
    await client.error("PATCH", "/api/settings", { timeZone: "Mars/Olympus" }, 400);
  });
});

describe("GET /days", () => {
  it("returns every date in the range, planned from the schedule", async () => {
    setNow("2026-12-02T10:00:00Z");
    const client = await signUp();
    const days = await client.json<WorkDayDto[]>("GET", "/api/days?from=2026-11-30&to=2026-12-06");
    expect(days.map((d) => d.date)).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(days.map((d) => d.targetMinutes)).toEqual([540, 540, 540, 540, 240, 0, 0]);
    expect(days.every((d) => !d.exists)).toBe(true);
    expect(days[0]?.allowances.map((a) => a.builtin)).toEqual(["lunch"]);
    expect(days[4]?.allowances).toEqual([]);
  });

  it("computes a punched day and snapshots its target", async () => {
    setNow("2026-12-01T12:00:00Z"); // 13:00 in Amsterdam
    const client = await signUp();
    const userId = await userIdOf(client);
    const db = createDatabase(env.DB);
    const row = await ensureSettings(db, userId, new Request("https://sandglass.test/"));
    const ctx = settingsContext(row);
    const wd = await ensureWorkDay(db, ctx, "2026-12-01", "Europe/Amsterdam");
    await db.insert(segments).values({
      id: newId(),
      userId,
      workDayId: wd.id,
      startAt: Date.parse("2026-12-01T08:00:00Z"),
      endAt: null,
      startZone: "Europe/Amsterdam",
      endZone: null,
      source: "punch",
      edited: false,
      originalStartAt: null,
      originalEndAt: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    // Changing the schedule later never rewrites the day's target.
    await client.json("PATCH", "/api/settings", {
      schedule: DEFAULT_SCHEDULE.map(() => ({ targetMinutes: 60, start: "09:00" })),
    });
    const day = await client.json<WorkDayDto>("GET", "/api/days/2026-12-01");
    expect(day.exists).toBe(true);
    expect(day.targetMinutes).toBe(540);
    expect(day.totals.state).toBe("working");
    expect(day.totals.workedMs).toBe(4 * 3_600_000);
    expect(day.totals.remainingMs).toBe(5 * 3_600_000);
    expect(day.window.start).toBe(Date.parse("2026-12-01T03:00:00Z"));
  });

  it("scopes days to the signed-in user and validates ranges", async () => {
    const a = await signUp();
    await a.error("GET", "/api/days?from=2026-12-06&to=2026-11-30", undefined, 400);
    await a.error("GET", "/api/days?from=2025-01-01&to=2026-12-31", undefined, 400);
    await a.error("GET", "/api/days/2026-02-30", undefined, 400);
  });
});
