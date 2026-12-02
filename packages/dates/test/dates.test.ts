import { describe, expect, it } from "vitest";
import {
  addDays,
  DEFAULT_ROLLOVER_HOUR,
  dayEnd,
  dayStart,
  localDate,
  weekStartOf,
  zonedTimeToUtc,
} from "../src/index";

const t = (iso: string) => Date.parse(iso);

describe("@workspace/dates", () => {
  it("rolls the day over at 04:00 by default", () => {
    expect(DEFAULT_ROLLOVER_HOUR).toBe(4);
    expect(localDate(t("2026-12-02T01:30:00Z"), "UTC")).toBe("2026-12-01");
    expect(localDate(t("2026-12-02T04:00:00Z"), "UTC")).toBe("2026-12-02");
  });

  it("takes a custom rollover hour", () => {
    expect(localDate(t("2026-12-02T01:30:00Z"), "UTC", 0)).toBe("2026-12-02");
    expect(localDate(t("2026-12-02T05:30:00Z"), "UTC", 6)).toBe("2026-12-01");
    expect(dayStart("2026-12-02", "UTC", 6)).toBe(t("2026-12-02T06:00:00Z"));
  });

  it("makes days 23 and 25 hours long across DST in Europe/Amsterdam", () => {
    const zone = "Europe/Amsterdam";
    // Spring forward on Sun 29 Mar 2026 at 02:00 → 03:00. With a 04:00 rollover the
    // short day is Saturday's (Sat 04:00 CET → Sun 04:00 CEST).
    expect(dayEnd("2026-03-28", zone) - dayStart("2026-03-28", zone)).toBe(23 * 3_600_000);
    expect(dayEnd("2026-03-29", zone) - dayStart("2026-03-29", zone)).toBe(24 * 3_600_000);
    // Fall back on Sun 25 Oct 2026 at 03:00 → 02:00: Saturday's day is 25 hours.
    expect(dayEnd("2026-10-24", zone) - dayStart("2026-10-24", zone)).toBe(25 * 3_600_000);
    // With a midnight rollover the Sunday itself is the odd day.
    expect(dayEnd("2026-10-25", zone, 0) - dayStart("2026-10-25", zone, 0)).toBe(25 * 3_600_000);
    expect(zonedTimeToUtc("2026-03-29", "02:30", zone)).toBe(t("2026-03-29T01:30:00Z"));
  });

  it("finds the start of a Monday- or Sunday-start week", () => {
    expect(weekStartOf("2026-12-02")).toBe("2026-11-30");
    expect(weekStartOf("2026-11-30", 1)).toBe("2026-11-30");
    expect(weekStartOf("2026-12-06", 1)).toBe("2026-11-30");
    expect(weekStartOf("2026-12-02", 7)).toBe("2026-11-29");
    expect(weekStartOf("2026-11-29", 7)).toBe("2026-11-29");
    expect(addDays(weekStartOf("2026-12-05", 7), 6)).toBe("2026-12-05");
  });
});
