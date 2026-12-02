import { afterEach, describe, expect, it } from "vitest";
import type { SubmissionDto, TimesheetDto } from "../../src/shared/api/timesheet";
import { copyHoursText } from "../../src/shared/export/timesheet";
import { resetNow, setNow, signUp } from "../helpers";

afterEach(resetNow);

const H = 3_600_000;
const at = (iso: string) => Date.parse(iso);

describe("GET /timesheet/:periodStart", () => {
  it("returns every day of the period with week subtotals, total, balance and payday", async () => {
    setNow("2026-12-02T10:00:00Z"); // Wednesday, 11:00 in Amsterdam
    const client = await signUp();
    await client.json("PATCH", "/api/settings", { trackingSince: "2026-11-23" });
    // Mon 30 Nov: 08:00–17:15 local (9:15), Tue 1 Dec: 08:00–16:00 (8:00), Thu 26 Nov: PTO.
    await client.json("POST", "/api/days/2026-11-30/segments", {
      start: at("2026-11-30T07:00:00Z"),
      end: at("2026-11-30T16:15:00Z"),
    });
    await client.json("POST", "/api/days/2026-12-01/segments", {
      start: at("2026-12-01T07:00:00Z"),
      end: at("2026-12-01T15:00:00Z"),
    });
    await client.json("PUT", "/api/days/2026-11-26/override", { type: "pto" });

    const ts = await client.json<TimesheetDto>("GET", "/api/timesheet/2026-11-23");
    expect(ts.period).toEqual({ start: "2026-11-23", end: "2026-12-06", payday: "2026-12-10" });
    expect(ts.submittedAt).toBeNull();
    expect(ts.days).toHaveLength(14);
    const { sheet } = ts;
    expect(sheet.rows).toHaveLength(14);
    expect(sheet.weeks.map((w) => [w.start, w.end])).toEqual([
      ["2026-11-23", "2026-11-29"],
      ["2026-11-30", "2026-12-06"],
    ]);
    const thu = sheet.rows.find((r) => r.date === "2026-11-26");
    expect(thu).toMatchObject({ cell: "", override: "pto" });
    expect(thu?.notes).toContain("PTO");
    expect(sheet.rows.find((r) => r.date === "2026-11-30")?.cell).toBe("9.25");
    expect(sheet.weeks[1]?.minutes).toBe(17 * 60 + 15);
    expect(sheet.total.minutes).toBe(17 * 60 + 15);
    expect(sheet.total.targetMs).toBe(80 * H);
    // Week 1: Mon–Wed, Fri missed (−9 −9 −9 −4), Thu PTO even. Week 2: +0:15, −1:00, today open.
    expect(sheet.total.balanceMs).toBe(-(31 * H) + 0.25 * H - H);
    expect(copyHoursText(sheet).split("\n")).toHaveLength(14);
    expect(copyHoursText(sheet).split("\n").slice(7, 9)).toEqual(["9.25", "8.00"]);
  });

  it("respects a Sunday week start and the rounding setting", async () => {
    setNow("2026-12-02T10:00:00Z");
    const client = await signUp();
    await client.json("PATCH", "/api/settings", { weekStartsOn: 7, display: { rounding: 15 } });
    await client.json("POST", "/api/days/2026-12-01/segments", {
      start: at("2026-12-01T07:00:00Z"),
      end: at("2026-12-01T15:08:00Z"),
    });
    const { sheet } = await client.json<TimesheetDto>("GET", "/api/timesheet/2026-11-23");
    expect(sheet.weeks.map((w) => [w.start, w.end])).toEqual([
      ["2026-11-23", "2026-11-28"],
      ["2026-11-29", "2026-12-05"],
      ["2026-12-06", "2026-12-06"],
    ]);
    expect(sheet.rows.find((r) => r.date === "2026-12-01")?.cell).toBe("8.25");
  });

  it("404s for a date that doesn't start a period", async () => {
    const client = await signUp();
    const err = await client.error("GET", "/api/timesheet/2026-11-24", undefined, 404);
    expect(err.error.code).toBe("not_a_period");
  });
});

describe("mark as submitted", () => {
  it("stamps and unstamps a period", async () => {
    setNow("2026-12-02T10:00:00Z");
    const client = await signUp();
    const stamped = await client.json<SubmissionDto>("POST", "/api/timesheet/2026-11-23/submitted");
    expect(stamped.submittedAt).toBe(Date.now());
    const ts = await client.json<TimesheetDto>("GET", "/api/timesheet/2026-11-23");
    expect(ts.submittedAt).toBe(Date.now());
    // Another user doesn't see it.
    const other = await signUp();
    expect(
      (await other.json<TimesheetDto>("GET", "/api/timesheet/2026-11-23")).submittedAt,
    ).toBeNull();
    await client.json("DELETE", "/api/timesheet/2026-11-23/submitted");
    expect(
      (await client.json<TimesheetDto>("GET", "/api/timesheet/2026-11-23")).submittedAt,
    ).toBeNull();
  });
});
