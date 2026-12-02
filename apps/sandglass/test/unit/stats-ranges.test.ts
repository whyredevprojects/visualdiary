import { describe, expect, it } from "vitest";
import { DEFAULT_PAY_PERIOD } from "../../src/shared/domain";
import {
  keyContaining,
  type RangeOptions,
  resolveRange,
  spanLabel,
} from "../../src/shared/stats/ranges";

const OPTS: RangeOptions = {
  weekStartsOn: 1,
  payPeriod: DEFAULT_PAY_PERIOD,
  trackingSince: "2026-11-01",
};
const TODAY = "2026-12-02"; // Wednesday

describe("resolveRange", () => {
  it("defaults to the range holding today", () => {
    const week = resolveRange("week", undefined, TODAY, OPTS);
    expect(week).toMatchObject({
      key: "2026-11-30",
      from: "2026-11-30",
      to: "2026-12-06",
      label: "30 Nov – 6 Dec 2026",
      isCurrent: true,
      nextKey: null,
      prevKey: "2026-11-23",
      granularity: "day",
    });
  });

  it("resolves pay periods from the anchor, with payday end + 4", () => {
    const p = resolveRange("period", undefined, TODAY, OPTS);
    expect(p).toMatchObject({ from: "2026-11-23", to: "2026-12-06", payday: "2026-12-10" });
    expect(p?.prevKey).toBe("2026-11-09");
    const prev = resolveRange("period", "2026-11-09", TODAY, OPTS);
    expect(prev).toMatchObject({ to: "2026-11-22", payday: "2026-11-26", nextKey: "2026-11-23" });
    // Previous stops at the period holding the first tracked date.
    expect(prev?.prevKey).toBe("2026-10-26");
    expect(resolveRange("period", "2026-10-26", TODAY, OPTS)?.prevKey).toBeNull();
  });

  it("moves a mid-range date to its range start", () => {
    expect(resolveRange("week", "2026-12-03", TODAY, OPTS)?.key).toBe("2026-11-30");
    expect(resolveRange("week", "2026-12-03", TODAY, { ...OPTS, weekStartsOn: 7 })?.key).toBe(
      "2026-11-29",
    );
  });

  it("handles months, years and all time", () => {
    expect(resolveRange("month", "2026-11", TODAY, OPTS)).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
      label: "November 2026",
      nextKey: "2026-12",
      prevKey: null,
    });
    expect(resolveRange("year", undefined, TODAY, OPTS)).toMatchObject({
      key: "2026",
      from: "2026-01-01",
      to: "2026-12-31",
      granularity: "week",
      nextKey: null,
      prevKey: null,
    });
    expect(resolveRange("all", "whatever", TODAY, OPTS)).toMatchObject({
      key: "all",
      from: "2026-11-01",
      to: TODAY,
      label: "Since 1 Nov 2026",
      prevKey: null,
      nextKey: null,
    });
  });

  it("rejects malformed keys", () => {
    expect(resolveRange("week", "2026-13-01", TODAY, OPTS)).toBeNull();
    expect(resolveRange("month", "2026-1", TODAY, OPTS)).toBeNull();
    expect(resolveRange("year", "26", TODAY, OPTS)).toBeNull();
  });

  it("keys the range containing a date", () => {
    expect(keyContaining("period", "2026-12-07", OPTS)).toBe("2026-12-07");
    expect(keyContaining("month", "2026-12-07", OPTS)).toBe("2026-12");
  });
});

describe("spanLabel", () => {
  it("collapses shared month and year", () => {
    expect(spanLabel("2026-12-01", "2026-12-15")).toBe("1–15 Dec 2026");
    expect(spanLabel("2025-12-29", "2026-01-04")).toBe("29 Dec 2025 – 4 Jan 2026");
  });
});
