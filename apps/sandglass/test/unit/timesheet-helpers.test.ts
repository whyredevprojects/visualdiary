import { describe, expect, it } from "vitest";
import { instantFor, timeOf } from "../../src/shared/export/edit-time";
import {
  hoursInputValue,
  longDate,
  parseHoursInput,
  rangeLabel,
  shortDate,
} from "../../src/shared/export/labels";

describe("typed times on a work day", () => {
  it("reads times in the day's zone, before 04:00 as the next morning", () => {
    const start = instantFor("2026-12-01", "09:00", "Europe/Amsterdam", 4);
    expect(start).toBe(Date.parse("2026-12-01T08:00:00Z"));
    expect(instantFor("2026-12-01", "01:30", "Europe/Amsterdam", 4)).toBe(
      Date.parse("2026-12-02T00:30:00Z"),
    );
    expect(instantFor("2026-12-01", "9:00", "Europe/Amsterdam", 4)).toBeNull();
    expect(instantFor("2026-12-01", "", "Europe/Amsterdam", 4)).toBeNull();
    expect(timeOf(start, "Europe/Amsterdam")).toBe("09:00");
    expect(timeOf(null, "Europe/Amsterdam")).toBe("");
  });

  it("handles a DST day (spring forward in Amsterdam)", () => {
    const a = instantFor("2026-03-29", "09:00", "Europe/Amsterdam", 4);
    expect(a).toBe(Date.parse("2026-03-29T07:00:00Z"));
  });
});

describe("hours fields", () => {
  it("parses decimal and H:MM hours", () => {
    expect(parseHoursInput("7.5")).toBe(450);
    expect(parseHoursInput("7,25")).toBe(435);
    expect(parseHoursInput("7:30")).toBe(450);
    expect(parseHoursInput("9")).toBe(540);
    expect(parseHoursInput("")).toBeNull();
    expect(parseHoursInput("25")).toBeNull();
    expect(parseHoursInput("abc")).toBeNull();
    expect(hoursInputValue(540)).toBe("9");
    expect(hoursInputValue(450)).toBe("7.5");
  });
});

describe("date labels", () => {
  it("formats days and ranges", () => {
    expect(longDate("2026-12-01")).toBe("Tuesday 1 December 2026");
    expect(shortDate("2026-12-01")).toBe("Tue 1 Dec");
    expect(rangeLabel("2026-11-23", "2026-12-06")).toBe("23 Nov – 6 Dec 2026");
    expect(rangeLabel("2026-12-01", "2026-12-15")).toBe("1–15 Dec 2026");
    expect(rangeLabel("2026-12-28", "2027-01-10")).toBe("28 Dec 2026 – 10 Jan 2027");
  });
});
