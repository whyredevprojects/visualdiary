import { describe, expect, it } from "vitest";
import { hourInZone, primaryEntry } from "./today";

describe("primaryEntry", () => {
  it("leads with the morning before noon", () => {
    expect(primaryEntry(8, "none", "none")).toBe("morning");
    expect(primaryEntry(11, "draft", "none")).toBe("morning");
  });

  it("leads with the evening after 15:00", () => {
    expect(primaryEntry(17, "none", "none")).toBe("evening");
    expect(primaryEntry(17, "done", "draft")).toBe("evening");
  });

  it("treats the small hours as the previous evening", () => {
    expect(primaryEntry(1, "none", "none")).toBe("evening");
  });

  it("falls back to whichever is still open", () => {
    expect(primaryEntry(13, "none", "none")).toBe("morning");
    expect(primaryEntry(13, "done", "none")).toBe("evening");
    expect(primaryEntry(9, "done", "none")).toBe("evening");
    expect(primaryEntry(18, "none", "done")).toBe("morning");
  });

  it("returns null when both are done", () => {
    expect(primaryEntry(20, "done", "done")).toBeNull();
  });
});

describe("hourInZone", () => {
  it("reads the hour in a time zone", () => {
    const noonUtc = new Date(Date.UTC(2026, 10, 30, 12, 0));
    expect(hourInZone(noonUtc, "UTC")).toBe(12);
    expect(hourInZone(noonUtc, "Asia/Tokyo")).toBe(21);
  });
});
