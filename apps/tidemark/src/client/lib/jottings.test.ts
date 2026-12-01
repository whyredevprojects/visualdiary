import { describe, expect, it } from "vitest";
import type { JottingDto } from "../../shared/api";
import { ApiError } from "./api";
import {
  isJottingEditable,
  jotErrorKind,
  jottingCountLabel,
  keepJottingDraft,
  mergePending,
  needsSupport,
  newJottingDraft,
  visibleJottings,
} from "./jottings";
import type { LocalDraft } from "./local-drafts";

const server = (id: string, occurredAt: number, date = "2026-11-30"): JottingDto => ({
  id,
  date,
  localTime: "10:00",
  occurredAt,
  text: `server ${id}`,
  private: false,
  createdAt: occurredAt,
  updatedAt: occurredAt,
});

describe("visibleJottings", () => {
  it("shows everything up to the limit, else the latest few", () => {
    expect(visibleJottings([1, 2, 3], false)).toEqual({ shown: [1, 2, 3], hidden: 0 });
    expect(visibleJottings([1, 2, 3, 4, 5], false)).toEqual({ shown: [3, 4, 5], hidden: 2 });
    expect(visibleJottings([1, 2, 3, 4, 5], true)).toEqual({ shown: [1, 2, 3, 4, 5], hidden: 0 });
    expect(visibleJottings([], false)).toEqual({ shown: [], hidden: 0 });
  });
});

describe("mergePending", () => {
  it("adds this device's jottings for the day, by time, without duplicates", () => {
    const draft: LocalDraft = {
      ...newJottingDraft("u1", "b", "  offline thought ", true, "UTC", 2_000),
      date: "2026-11-30",
    };
    const otherDay: LocalDraft = {
      ...newJottingDraft("u1", "c", "another day", false, "UTC", 2_500),
      date: "2026-11-29",
    };
    const merged = mergePending(
      [server("a", 1_000), server("b", 2_000), server("d", 3_000)],
      [draft, otherDay],
      "2026-11-30",
    );
    expect(merged.map((j) => [j.id, j.pending])).toEqual([
      ["a", false],
      ["b", true],
      ["d", false],
    ]);
    expect(merged[1]).toMatchObject({ text: "offline thought", private: true });
  });

  it("leaves out jottings deleted on this device, server copy or not", () => {
    const deletes: LocalDraft[] = ["a", "b"].map((id) => ({
      kind: "jottingDelete",
      userId: "u1",
      id,
      date: "2026-11-30",
      savedAt: 5,
    }));
    const draft: LocalDraft = {
      ...newJottingDraft("u1", "b", "pending, then deleted", false, "UTC", 2_000),
      date: "2026-11-30",
    };
    const merged = mergePending(
      [server("a", 1_000), server("c", 3_000)],
      [draft, ...deletes],
      "2026-11-30",
    );
    expect(merged.map((j) => j.id)).toEqual(["c"]);
  });
});

describe("keepJottingDraft", () => {
  it("drops a device copy only when retrying can never work", () => {
    expect(keepJottingDraft(new ApiError(400, "bad_request", "x"))).toBe(false);
    expect(keepJottingDraft(new ApiError(409, "jotting_id_taken", "x"))).toBe(false);
  });

  it("keeps it for everything that might pass later", () => {
    for (const [status, code] of [
      [0, "network"],
      [401, "unauthorized"],
      [403, "forbidden"],
      [403, "jotting_too_old"],
      [404, "not_found"],
      [408, "timeout"],
      [409, "jotting_daily_cap"],
      [429, "rate_limited"],
      [500, "internal"],
      [503, "unavailable"],
    ] as const) {
      expect({ status, keep: keepJottingDraft(new ApiError(status, code, "x")) }).toEqual({
        status,
        keep: true,
      });
    }
    expect(keepJottingDraft(new Error("boom"))).toBe(true);
  });
});

describe("newJottingDraft", () => {
  it("uses the settings zone and the 04:00 rollover, like the server", () => {
    const at = Date.parse("2026-11-30T02:30:00Z");
    const d = newJottingDraft("u1", "id-1", " hi ", false, "Europe/Amsterdam", at);
    expect(d).toMatchObject({
      kind: "jotting",
      userId: "u1",
      id: "id-1",
      date: "2026-11-29",
      localTime: "03:30",
      occurredAt: at,
      input: { text: "hi", private: false },
      savedAt: at,
    });
  });
});

describe("jotErrorKind", () => {
  it("maps errors to what the composer says", () => {
    expect(jotErrorKind(new ApiError(0, "network", "x"))).toBe("offline");
    expect(jotErrorKind(new ApiError(500, "internal", "x"), false)).toBe("offline");
    expect(jotErrorKind(new ApiError(409, "jotting_daily_cap", "x"))).toBe("cap");
    expect(jotErrorKind(new ApiError(403, "jotting_too_old", "x"))).toBe("too_old");
    expect(jotErrorKind(new ApiError(404, "not_found", "x"))).toBe("gone");
    expect(jotErrorKind(new ApiError(500, "internal", "x"))).toBe("other");
    expect(jotErrorKind(new Error("boom"))).toBe("other");
  });
});

describe("small rules", () => {
  it("needs support when the server or the local backstop says so", () => {
    expect(needsSupport("fine", true)).toBe(true);
    expect(needsSupport("I want to die", false)).toBe(true);
    expect(needsSupport("this deploy is killing me", false)).toBe(false);
  });

  it("labels counts and the editing window", () => {
    expect(jottingCountLabel(1)).toBe("1 jotting");
    expect(jottingCountLabel(3)).toBe("3 jottings");
    expect(isJottingEditable("2026-11-23", "2026-11-30")).toBe(true);
    expect(isJottingEditable("2026-11-22", "2026-11-30")).toBe(false);
  });
});
