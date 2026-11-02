import { describe, expect, it } from "vitest";
import {
  addDays,
  dayOfWeek,
  daysBetween,
  isIsoDate,
  isMonday,
  isWeekday,
  mondayOf,
  nearestSprintDay,
  sprintDays,
  sprintEndDate,
} from "../../src/shared/dates";

describe("isIsoDate", () => {
  it("accepts well-formed calendar dates", () => {
    expect(isIsoDate("2026-03-02")).toBe(true);
    expect(isIsoDate("2026-12-31")).toBe(true);
    expect(isIsoDate("2026-01-01")).toBe(true);
  });

  it("rejects impossible days instead of rolling them over", () => {
    expect(isIsoDate("2026-02-31")).toBe(false);
    expect(isIsoDate("2026-04-31")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-00-10")).toBe(false);
    expect(isIsoDate("2026-01-00")).toBe(false);
  });

  it("knows about leap days", () => {
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(isIsoDate("2000-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("1900-02-29")).toBe(false);
  });

  it("rejects other formats", () => {
    for (const bad of [
      "",
      "2026-3-2",
      "2026/03/02",
      "20260302",
      "2026-03-02T00:00:00Z",
      " 2026-03-02",
      "abcd-ef-gh",
    ]) {
      expect(isIsoDate(bad), bad).toBe(false);
    }
  });
});

describe("addDays", () => {
  it("adds and subtracts within a month", () => {
    expect(addDays("2026-03-02", 0)).toBe("2026-03-02");
    expect(addDays("2026-03-02", 4)).toBe("2026-03-06");
    expect(addDays("2026-03-06", -4)).toBe("2026-03-02");
  });

  it("crosses month and year boundaries", () => {
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2026-01-01", 365)).toBe("2027-01-01");
  });

  it("is unaffected by DST transitions", () => {
    // US DST starts 2026-03-08, EU 2026-03-29; both end in autumn.
    expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDays("2026-10-24", 2)).toBe("2026-10-26");
    expect(addDays("2026-11-01", 1)).toBe("2026-11-02");
  });

  it("throws on invalid input", () => {
    expect(() => addDays("2026-02-31", 1)).toThrow(RangeError);
  });
});

describe("weekday helpers", () => {
  it("dayOfWeek / isMonday / isWeekday", () => {
    expect(dayOfWeek("2026-03-01")).toBe(0); // Sunday
    expect(dayOfWeek("2026-03-02")).toBe(1);
    expect(isMonday("2026-03-02")).toBe(true);
    expect(isMonday("2026-03-03")).toBe(false);
    expect(isWeekday("2026-03-06")).toBe(true);
    expect(isWeekday("2026-03-07")).toBe(false);
    expect(isWeekday("2026-03-08")).toBe(false);
  });

  it("daysBetween", () => {
    expect(daysBetween("2026-03-02", "2026-03-09")).toBe(7);
    expect(daysBetween("2026-03-09", "2026-03-02")).toBe(-7);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
  });
});

describe("mondayOf", () => {
  it("maps every day of a week to its Monday", () => {
    const week = [
      "2026-03-02",
      "2026-03-03",
      "2026-03-04",
      "2026-03-05",
      "2026-03-06",
      "2026-03-07",
      "2026-03-08",
    ];
    for (const day of week) expect(mondayOf(day), day).toBe("2026-03-02");
  });

  it("treats Sunday as the end of the week, not the start", () => {
    expect(mondayOf("2026-03-01")).toBe("2026-02-23");
  });

  it("crosses month and year boundaries", () => {
    expect(mondayOf("2027-01-01")).toBe("2026-12-28"); // a Friday
    expect(mondayOf("2026-03-01")).toBe("2026-02-23");
  });
});

describe("sprintDays", () => {
  it.each([1, 2, 3, 4])("has 5 × %i weekdays", (weeks) => {
    const days = sprintDays("2026-03-02", weeks);
    expect(days).toHaveLength(5 * weeks);
    expect(days.every(isWeekday)).toBe(true);
    expect(new Set(days).size).toBe(days.length);
    expect([...days].sort()).toEqual(days);
  });

  it("skips weekends", () => {
    expect(sprintDays("2026-03-02", 2)).toEqual([
      "2026-03-02",
      "2026-03-03",
      "2026-03-04",
      "2026-03-05",
      "2026-03-06",
      "2026-03-09",
      "2026-03-10",
      "2026-03-11",
      "2026-03-12",
      "2026-03-13",
    ]);
  });

  it("crosses a year boundary", () => {
    expect(sprintDays("2026-12-28", 2).slice(3, 6)).toEqual([
      "2026-12-31",
      "2027-01-01",
      "2027-01-04",
    ]);
  });
});

describe("sprintEndDate", () => {
  it("is the last Friday of the sprint", () => {
    expect(sprintEndDate("2026-03-02", 1)).toBe("2026-03-06");
    expect(sprintEndDate("2026-03-02", 2)).toBe("2026-03-13");
    expect(sprintEndDate("2026-03-02", 4)).toBe("2026-03-27");
    expect(sprintEndDate("2026-12-28", 1)).toBe("2027-01-01");
  });

  it("matches the last of sprintDays", () => {
    for (let weeks = 1; weeks <= 4; weeks++) {
      expect(sprintEndDate("2026-03-02", weeks)).toBe(sprintDays("2026-03-02", weeks).at(-1));
    }
  });
});

describe("nearestSprintDay", () => {
  const days = sprintDays("2026-03-02", 2);

  it("returns undefined for an empty sprint", () => {
    expect(nearestSprintDay([], "2026-03-02")).toBeUndefined();
  });

  it("clamps to the first day before the sprint", () => {
    expect(nearestSprintDay(days, "2026-02-27")).toBe("2026-03-02");
    expect(nearestSprintDay(days, "2025-01-01")).toBe("2026-03-02");
  });

  it("returns today on a sprint weekday", () => {
    expect(nearestSprintDay(days, "2026-03-02")).toBe("2026-03-02");
    expect(nearestSprintDay(days, "2026-03-04")).toBe("2026-03-04");
    expect(nearestSprintDay(days, "2026-03-09")).toBe("2026-03-09");
    expect(nearestSprintDay(days, "2026-03-13")).toBe("2026-03-13");
  });

  it("returns the preceding Friday on a mid-sprint weekend", () => {
    expect(nearestSprintDay(days, "2026-03-07")).toBe("2026-03-06");
    expect(nearestSprintDay(days, "2026-03-08")).toBe("2026-03-06");
  });

  it("clamps to the last day after the sprint", () => {
    expect(nearestSprintDay(days, "2026-03-14")).toBe("2026-03-13");
    expect(nearestSprintDay(days, "2027-01-01")).toBe("2026-03-13");
  });
});

describe("year bounds", () => {
  it("rejects dates whose sprints would overflow the four-digit format", async () => {
    const { isIsoDate } = await import("../../src/shared/dates");
    expect(isIsoDate("9999-12-20")).toBe(false);
    expect(isIsoDate("2999-12-30")).toBe(true);
    expect(isIsoDate("1899-12-31")).toBe(false);
  });
});
