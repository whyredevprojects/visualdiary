import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTINE } from "../../shared/domain";
import { hourInZone, primaryEntry, routineOf } from "./today";

const BOTH = { morning: true, evening: true };
const MORNING_ONLY = { morning: true, evening: false };
const EVENING_ONLY = { morning: false, evening: true };
const NEITHER = { morning: false, evening: false };

describe("primaryEntry", () => {
  it("leads with the morning before noon", () => {
    expect(primaryEntry(8, "none", "none", BOTH)).toBe("morning");
    expect(primaryEntry(11, "draft", "none", BOTH)).toBe("morning");
  });

  it("leads with the evening after 15:00", () => {
    expect(primaryEntry(17, "none", "none", BOTH)).toBe("evening");
    expect(primaryEntry(17, "done", "draft", BOTH)).toBe("evening");
  });

  it("treats the small hours as the previous evening", () => {
    expect(primaryEntry(1, "none", "none", BOTH)).toBe("evening");
  });

  it("falls back to whichever is still open", () => {
    expect(primaryEntry(13, "none", "none", BOTH)).toBe("morning");
    expect(primaryEntry(13, "done", "none", BOTH)).toBe("evening");
    expect(primaryEntry(9, "done", "none", BOTH)).toBe("evening");
    expect(primaryEntry(18, "none", "done", BOTH)).toBe("morning");
  });

  it("returns null when both are done", () => {
    expect(primaryEntry(20, "done", "done", BOTH)).toBeNull();
  });

  it("with the evening optional, leads with the morning at any hour until it is done", () => {
    for (const hour of [1, 8, 13, 17, 23]) {
      expect(primaryEntry(hour, "none", "none", MORNING_ONLY)).toBe("morning");
      expect(primaryEntry(hour, "draft", "draft", MORNING_ONLY)).toBe("morning");
      expect(primaryEntry(hour, "done", "none", MORNING_ONLY)).toBeNull();
      expect(primaryEntry(hour, "done", "draft", MORNING_ONLY)).toBeNull();
    }
  });

  it("with the morning optional, leads with the evening at any hour until it is done", () => {
    for (const hour of [1, 8, 13, 17]) {
      expect(primaryEntry(hour, "none", "none", EVENING_ONLY)).toBe("evening");
      expect(primaryEntry(hour, "draft", "none", EVENING_ONLY)).toBe("evening");
      expect(primaryEntry(hour, "none", "done", EVENING_ONLY)).toBeNull();
    }
  });

  it("never leads with an optional entry", () => {
    for (const hour of [1, 8, 13, 17]) {
      expect(primaryEntry(hour, "none", "none", NEITHER)).toBeNull();
      expect(primaryEntry(hour, "draft", "draft", NEITHER)).toBeNull();
    }
  });
});

describe("routineOf", () => {
  it("falls back to the default routine", () => {
    expect(routineOf({})).toEqual(DEFAULT_ROUTINE);
    const routine = { ...DEFAULT_ROUTINE, evening: false };
    expect(routineOf({ routine })).toBe(routine);
  });
});

describe("hourInZone", () => {
  it("reads the hour in a time zone", () => {
    const noonUtc = new Date(Date.UTC(2026, 10, 30, 12, 0));
    expect(hourInZone(noonUtc, "UTC")).toBe(12);
    expect(hourInZone(noonUtc, "Asia/Tokyo")).toBe(21);
  });
});
