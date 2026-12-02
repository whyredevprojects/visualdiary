import { afterEach, describe, expect, it } from "vitest";
import type { MeDto, TagDto } from "../../src/shared/api";
import type { StatsDto } from "../../src/shared/api/stats";
import { resetNow, setNow, signUp, userIdOf } from "../helpers";
import { addDay, setTrackingSince } from "./stats-fixtures";

afterEach(resetNow);

const H = (h: number, m = 0) => (h * 60 + m) * 60_000;

/** Wed 2 Dec 2026 12:00 Amsterdam; tracking since Mon 30 Nov; Mon and Tue are worked. */
async function seeded() {
  setNow("2026-12-02T11:00:00Z");
  const client = await signUp();
  const userId = await userIdOf(client);
  await setTrackingSince(userId, "2026-11-30");
  const me = await client.json<MeDto>("GET", "/api/me");
  const tags = await client.json<TagDto[]>("GET", "/api/tags");
  const tag = (name: string) => tags.find((t) => t.name === name)?.id ?? "";
  const lunchAllowanceId = me.allowances[0]?.id ?? "";
  await addDay(userId, "2026-11-30", {
    segments: [
      ["09:00", "12:30"],
      ["13:00", "18:30"],
    ],
    absences: [{ from: "12:30", to: "13:00", tagId: tag("Lunch"), lunchAllowanceId }],
    closedAt: "18:30",
  });
  await addDay(userId, "2026-12-01", {
    segments: [
      ["09:00", "12:00"],
      ["12:45", "14:00"],
      ["14:40", "16:00"],
    ],
    absences: [
      { from: "12:00", to: "12:45", tagId: tag("Lunch"), lunchAllowanceId },
      { from: "14:00", to: "14:40", tagId: tag("Errand") },
    ],
    closedAt: "16:00",
    shortfallTagId: tag("Appointment"),
  });
  await addDay(userId, "2026-12-02", { segments: [["09:00", null]] });
  return { client, userId, tag };
}

describe("GET /stats", () => {
  it("summarises the current week from closed days", async () => {
    const { client, tag } = await seeded();
    const s = await client.json<StatsDto>("GET", "/api/stats?range=week");
    expect(s).toMatchObject({
      range: "week",
      key: "2026-11-30",
      from: "2026-11-30",
      to: "2026-12-06",
      today: "2026-12-02",
      isCurrent: true,
      nextKey: null,
      prevKey: null,
      granularity: "day",
    });
    // Mon 9:00 + 0:30 over; Tue 3:00 + 1:15 + 1:20 + 0:30 lunch = 6:05.
    expect(s.summary).toMatchObject({
      creditedMs: H(15, 35),
      targetMs: H(18),
      balanceMs: -H(2, 25),
      overtimeMs: H(0, 30),
      lostMs: H(0, 55),
      shortfallMs: H(2, 55),
      workingDays: 2,
      daysOnTarget: 1,
      rangeTargetMs: H(40),
      todayOpen: true,
    });
    expect(s.buckets).toHaveLength(7);
    expect(s.buckets[2]).toMatchObject({ status: "open", creditedMs: H(3) });
    expect(s.lostByTag.map((t) => [t.tagId, t.lostMs, t.count, t.shortfallMs])).toEqual([
      [tag("Errand"), H(0, 40), 1, 0],
      [tag("Lunch"), H(0, 15), 1, 0],
      [tag("Appointment"), 0, 0, H(2, 55)],
    ]);
    expect(s.lunch).toMatchObject({ eligibleDays: 2, takenDays: 2, overruns: 1 });
  });

  it("serves pay periods, months, years and all time", async () => {
    const { client } = await seeded();
    const period = await client.json<StatsDto>("GET", "/api/stats?range=period");
    expect(period).toMatchObject({
      from: "2026-11-23",
      to: "2026-12-06",
      payday: "2026-12-10",
      label: "23 Nov – 6 Dec 2026",
    });
    // Days before tracking started don't count.
    expect(period.buckets.slice(0, 7).every((b) => b.status === "untracked")).toBe(true);
    expect(period.summary.workingDays).toBe(2);

    const month = await client.json<StatsDto>("GET", "/api/stats?range=month&key=2026-11");
    expect(month).toMatchObject({ label: "November 2026", nextKey: "2026-12" });
    expect(month.summary.creditedMs).toBe(H(9, 30));

    const year = await client.json<StatsDto>("GET", "/api/stats?range=year&key=2026");
    expect(year.granularity).toBe("week");
    expect(year.buckets[0]?.key).toBe("2025-12-29");
    expect(year.summary.creditedMs).toBe(H(15, 35));

    const all = await client.json<StatsDto>("GET", "/api/stats?range=all");
    expect(all).toMatchObject({ from: "2026-11-30", to: "2026-12-02", key: "all" });
    expect(all.records.longestDay).toEqual({ date: "2026-11-30", creditedMs: H(9) });
    expect(all.balanceLine.at(-1)?.balanceMs).toBe(-H(2, 25));
  });

  it("loads all time in chunks past the 400-day limit", async () => {
    setNow("2026-12-02T11:00:00Z");
    const client = await signUp();
    await setTrackingSince(await userIdOf(client), "2024-06-03");
    const all = await client.json<StatsDto>("GET", "/api/stats?range=all");
    expect(all.from).toBe("2024-06-03");
    // Every missed working day is a full shortfall.
    expect(all.summary.balanceMs).toBe(-all.summary.targetMs);
    expect(all.summary.workingDays).toBeGreaterThan(400);
  });

  it("validates the range and key", async () => {
    const client = await signUp();
    await client.error("GET", "/api/stats?range=decade", undefined, 400);
    await client.error("GET", "/api/stats?range=month&key=2026-13", undefined, 400);
  });

  it("only sees the signed-in user's days", async () => {
    await seeded();
    const other = await signUp();
    const s = await other.json<StatsDto>("GET", "/api/stats?range=week&key=2026-11-30");
    expect(s.summary.creditedMs).toBe(0);
    expect(s.lostByTag).toEqual([]);
  });

  it("needs a session", async () => {
    const { rawFetch } = await import("../helpers");
    const res = await rawFetch("/api/stats");
    expect(res.status).toBe(401);
  });
});
