import { describe, expect, it } from "vitest";
import {
  addDays,
  dayStart,
  diffDays,
  isBackfilled,
  isEntryEditable,
  isSupportedYear,
  isValidDate,
  isValidMonthKey,
  isValidWeekKey,
  lastWorkingDayBefore,
  lastWorkingDayLabel,
  lastWorkingDayOfMonth,
  localClock,
  localDate,
  localMinutes,
  monthLabel,
  monthRange,
  nextWorkingDayAfter,
  shiftMonth,
  shiftWeek,
  weekdayOf,
  weekKeyOf,
  weekLabel,
  weekRange,
  zonedParts,
  zonedTimeToUtc,
} from "../../src/shared/dates";
import { DEFAULT_WORKING_DAYS } from "../../src/shared/domain";
import { isSkipped, reviewWindow, weeksOfMonth } from "../../src/shared/periods";

const t = (iso: string) => Date.parse(iso);
const MON_FRI = DEFAULT_WORKING_DAYS;

describe("calendar dates", () => {
  it("validates real dates only", () => {
    expect(isValidDate("2026-02-28")).toBe(true);
    expect(isValidDate("2028-02-29")).toBe(true);
    expect(isValidDate("2026-02-29")).toBe(false);
    expect(isValidDate("2026-13-01")).toBe(false);
    expect(isValidDate("2026-1-01")).toBe(false);
  });

  it("adds and diffs days across months, years and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(diffDays("2026-11-23", "2026-11-30")).toBe(7);
    expect(diffDays("2026-11-30", "2026-11-23")).toBe(-7);
  });

  it("always formats four-digit years, and supports 1900–2999 only", () => {
    expect(addDays("0999-12-31", -1)).toBe("0999-12-30");
    expect(addDays("0100-01-01", 1)).toBe("0100-01-02");
    expect(weekKeyOf("0500-06-15")).toMatch(/^0500-W\d{2}$/);
    expect(shiftMonth("0999-12", -1)).toBe("0999-11");
    expect(isSupportedYear("1900-01-01")).toBe(true);
    expect(isSupportedYear("2999-12")).toBe(true);
    expect(isSupportedYear("1899-12-31")).toBe(false);
    expect(isSupportedYear("0999-W01")).toBe(false);
    expect(isSupportedYear("3000-01-01")).toBe(false);
    expect(isValidWeekKey("0999-W10")).toBe(false);
    expect(isValidMonthKey("0100-01")).toBe(false);
  });

  it("knows ISO weekdays", () => {
    expect(weekdayOf("2026-11-30")).toBe(1); // Monday
    expect(weekdayOf("2026-11-29")).toBe(7); // Sunday
  });
});

describe("zoned time", () => {
  it("reads wall-clock parts in a zone", () => {
    expect(zonedParts(t("2026-11-30T12:00:00Z"), "Asia/Tokyo")).toEqual({
      date: "2026-11-30",
      hour: 21,
      minute: 0,
      second: 0,
    });
    expect(zonedParts(t("2026-11-30T23:30:00Z"), "America/New_York").hour).toBe(18);
  });

  it("converts local times to instants", () => {
    expect(zonedTimeToUtc("2026-11-30", "08:30", "Europe/London")).toBe(t("2026-11-30T08:30:00Z"));
    expect(zonedTimeToUtc("2026-07-01", "08:30", "Europe/London")).toBe(t("2026-07-01T07:30:00Z"));
    expect(zonedTimeToUtc("2026-11-30", "08:30", "Asia/Kolkata")).toBe(t("2026-11-30T03:00:00Z"));
    expect(zonedTimeToUtc("2026-11-30", "00:00", "Pacific/Auckland")).toBe(
      t("2026-11-29T11:00:00Z"),
    );
  });

  it("maps a time inside a spring-forward gap past the gap", () => {
    // London: 2026-03-29 01:00 → 02:00. 01:30 does not exist.
    const at = zonedTimeToUtc("2026-03-29", "01:30", "Europe/London");
    expect(at).toBe(t("2026-03-29T01:30:00Z"));
    expect(zonedParts(at, "Europe/London")).toMatchObject({ hour: 2, minute: 30 });
    // New York: 2026-03-08 02:00 → 03:00.
    const ny = zonedTimeToUtc("2026-03-08", "02:15", "America/New_York");
    expect(zonedParts(ny, "America/New_York")).toMatchObject({ hour: 3, minute: 15 });
  });

  it("maps a repeated time in a fall-back overlap to its first occurrence", () => {
    // London: 2026-10-25 02:00 BST → 01:00 GMT, so 01:30 happens twice.
    expect(zonedTimeToUtc("2026-10-25", "01:30", "Europe/London")).toBe(t("2026-10-25T00:30:00Z"));
    // New York: 2026-11-01 01:30 happens at 05:30Z (EDT) and 06:30Z (EST).
    expect(zonedTimeToUtc("2026-11-01", "01:30", "America/New_York")).toBe(
      t("2026-11-01T05:30:00Z"),
    );
  });

  it("is unaffected by DST on ordinary times either side of a transition", () => {
    expect(zonedTimeToUtc("2026-03-28", "08:30", "Europe/London")).toBe(t("2026-03-28T08:30:00Z"));
    expect(zonedTimeToUtc("2026-03-29", "08:30", "Europe/London")).toBe(t("2026-03-29T07:30:00Z"));
    expect(localMinutes(t("2026-03-29T07:30:00Z"), "Europe/London")).toBe(8 * 60 + 30);
  });
});

describe("journal date and the 04:00 rollover", () => {
  it("belongs to the previous date before 04:00", () => {
    expect(localDate(t("2026-11-30T01:30:00Z"), "UTC")).toBe("2026-11-29");
    expect(localDate(t("2026-11-30T03:59:59Z"), "UTC")).toBe("2026-11-29");
    expect(localDate(t("2026-11-30T04:00:00Z"), "UTC")).toBe("2026-11-30");
  });

  it("uses the stored zone, not UTC", () => {
    // 22:00Z on the 29th is 07:00 on the 30th in Tokyo.
    expect(localDate(t("2026-11-29T22:00:00Z"), "Asia/Tokyo")).toBe("2026-11-30");
    // 06:00Z on the 30th is 01:00 on the 30th in New York → still the 29th.
    expect(localDate(t("2026-11-30T06:00:00Z"), "America/New_York")).toBe("2026-11-29");
  });

  it("rolls over at local 04:00 on DST days", () => {
    // London spring forward: 04:00 BST is 03:00Z.
    expect(dayStart("2026-03-29", "Europe/London")).toBe(t("2026-03-29T03:00:00Z"));
    expect(localDate(t("2026-03-29T02:59:00Z"), "Europe/London")).toBe("2026-03-28");
    expect(localDate(t("2026-03-29T03:00:00Z"), "Europe/London")).toBe("2026-03-29");
  });
});

describe("localClock", () => {
  it("gives the wall clock, without the rollover", () => {
    expect(localClock(t("2026-11-30T14:05:00Z"), "UTC")).toBe("14:05");
    expect(localClock(t("2026-11-30T00:00:00Z"), "UTC")).toBe("00:00");
    // 02:30Z is 03:30 in Amsterdam: still the previous journal day, but the clock reads 03:30.
    const instant = t("2026-11-30T02:30:00Z");
    expect(localDate(instant, "Europe/Amsterdam")).toBe("2026-11-29");
    expect(localClock(instant, "Europe/Amsterdam")).toBe("03:30");
  });
});

describe("working days", () => {
  it("finds the last and next working day", () => {
    expect(lastWorkingDayBefore("2026-11-30", MON_FRI)).toBe("2026-11-27"); // Mon → Fri
    expect(lastWorkingDayBefore("2026-12-01", MON_FRI)).toBe("2026-11-30");
    expect(nextWorkingDayAfter("2026-11-27", MON_FRI)).toBe("2026-11-30");
    expect(lastWorkingDayBefore("2026-11-30", [])).toBe("2026-11-29");
    expect(lastWorkingDayBefore("2026-11-30", [3])).toBe("2026-11-25");
  });

  it("labels the last working day", () => {
    expect(lastWorkingDayLabel("2026-12-01", "2026-11-30")).toBe("yesterday");
    expect(lastWorkingDayLabel("2026-11-30", "2026-11-27")).toBe("Friday");
  });

  it("finds a month's last working day", () => {
    expect(lastWorkingDayOfMonth("2026-11", MON_FRI)).toBe("2026-11-30"); // a Monday
    expect(lastWorkingDayOfMonth("2026-05", MON_FRI)).toBe("2026-05-29"); // 31st is a Sunday
    expect(lastWorkingDayOfMonth("2026-05", [])).toBe("2026-05-31");
  });
});

describe("entry rules", () => {
  it("allows today and the previous 7 days", () => {
    expect(isEntryEditable("2026-11-30", "2026-11-30")).toBe(true);
    expect(isEntryEditable("2026-11-23", "2026-11-30")).toBe(true);
    expect(isEntryEditable("2026-11-22", "2026-11-30")).toBe(false);
    expect(isEntryEditable("2026-12-01", "2026-11-30")).toBe(false);
  });

  it("marks entries created after their day ended as backfilled", () => {
    expect(isBackfilled("2026-11-29", t("2026-11-30T01:00:00Z"), "UTC")).toBe(false);
    expect(isBackfilled("2026-11-29", t("2026-11-30T04:00:00Z"), "UTC")).toBe(true);
    expect(isBackfilled("2026-11-30", t("2026-11-30T20:00:00Z"), "UTC")).toBe(false);
  });
});

describe("weeks and months", () => {
  it("computes ISO week keys, including year edges", () => {
    expect(weekKeyOf("2026-11-30")).toBe("2026-W49");
    expect(weekKeyOf("2026-11-29")).toBe("2026-W48");
    expect(weekKeyOf("2027-01-01")).toBe("2026-W53"); // 2026 has 53 weeks
    expect(weekKeyOf("2027-01-04")).toBe("2027-W01");
    expect(weekKeyOf("2024-12-30")).toBe("2025-W01");
  });

  it("validates week keys against the year's week count", () => {
    expect(isValidWeekKey("2026-W53")).toBe(true);
    expect(isValidWeekKey("2025-W53")).toBe(false);
    expect(isValidWeekKey("2026-W00")).toBe(false);
    expect(isValidMonthKey("2026-11")).toBe(true);
    expect(isValidMonthKey("2026-13")).toBe(false);
  });

  it("gives ranges and shifts", () => {
    expect(weekRange("2026-W49")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(weekRange("2026-W01")).toEqual({ from: "2025-12-29", to: "2026-01-04" });
    expect(shiftWeek("2026-W53", 1)).toBe("2027-W01");
    expect(shiftWeek("2026-W01", -1)).toBe("2025-W52");
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(weeksOfMonth("2026-11")).toEqual([
      "2026-W44",
      "2026-W45",
      "2026-W46",
      "2026-W47",
      "2026-W48",
      "2026-W49",
    ]);
  });

  it("labels periods", () => {
    expect(weekLabel("2026-W48")).toBe("23–29 Nov 2026");
    expect(weekLabel("2026-W49")).toBe("30 Nov – 6 Dec 2026");
    expect(weekLabel("2026-W01")).toBe("29 Dec 2025 – 4 Jan 2026");
    expect(monthLabel("2026-11")).toBe("November 2026");
  });
});

describe("review windows", () => {
  const tz = "Europe/London";

  it("opens a week on Friday 12:00 local and closes 14 days after it ends", () => {
    const w = (iso: string) => reviewWindow("week", "2026-W48", tz, MON_FRI, t(iso));
    expect(w("2026-11-27T11:59:00Z").state).toBe("not_open");
    expect(w("2026-11-27T12:00:00Z").state).toBe("open");
    // Week ends Sun 29th; open through journal day 13 Dec (until 04:00 on the 14th).
    expect(w("2026-12-14T03:59:00Z").state).toBe("open");
    expect(w("2026-12-14T04:00:00Z").state).toBe("closed");
    expect(w("2026-11-27T12:00:00Z").opensAt).toBe(t("2026-11-27T12:00:00Z"));
  });

  it("opens a month on its last working day at noon and closes at the end of the next month", () => {
    const m = (iso: string) => reviewWindow("month", "2026-05", tz, MON_FRI, t(iso));
    // Last working day of May 2026 is Friday the 29th; London is on BST (UTC+1).
    expect(m("2026-05-29T10:59:00Z").state).toBe("not_open");
    expect(m("2026-05-29T11:00:00Z").state).toBe("open");
    expect(m("2026-07-01T02:59:00Z").state).toBe("open");
    expect(m("2026-07-01T03:00:00Z").state).toBe("closed");
  });

  it("follows the user's zone", () => {
    const tokyo = reviewWindow("week", "2026-W48", "Asia/Tokyo", MON_FRI, 0);
    expect(tokyo.opensAt).toBe(t("2026-11-27T03:00:00Z"));
  });
});

describe("skipped review periods", () => {
  it("covers the skipped period and older ones of its kind, across year ends", () => {
    const skipped = { week: "2026-W53", month: "2026-12" } as const;
    expect(isSkipped(skipped, "week", "2026-W53")).toBe(true);
    expect(isSkipped(skipped, "week", "2026-W52")).toBe(true);
    expect(isSkipped(skipped, "week", "2027-W01")).toBe(false);
    expect(isSkipped(skipped, "month", "2026-12")).toBe(true);
    expect(isSkipped(skipped, "month", "2026-11")).toBe(true);
    expect(isSkipped(skipped, "month", "2027-01")).toBe(false);
    // A skip in the new year covers the old year's last period.
    expect(isSkipped({ week: "2027-W01" }, "week", "2026-W53")).toBe(true);
    expect(isSkipped({ month: "2027-01" }, "month", "2026-12")).toBe(true);
    // Kinds don't mix, and no skip covers nothing.
    expect(isSkipped({ week: "2027-W01" }, "month", "2026-12")).toBe(false);
    expect(isSkipped({}, "week", "2026-W01")).toBe(false);
  });
});
