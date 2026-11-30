import { describe, expect, it } from "vitest";
import { COACH_ERROR_KINDS } from "../../shared/coach";
import { automaticPausedCopy, coachFailureCopy, coachPausedCopy, formatCents } from "./coach-copy";

describe("coachFailureCopy", () => {
  it("stays silent when the coach is off or the entry is excluded", () => {
    expect(coachFailureCopy("not_configured")).toBeNull();
    expect(coachFailureCopy("disabled")).toBeNull();
    expect(coachFailureCopy("excluded")).toBeNull();
  });

  it("links invalid keys to Settings without a retry", () => {
    expect(coachFailureCopy("invalid_key")).toEqual({
      message: "Your Anthropic key isn't being accepted. It may have been revoked or mistyped.",
      linkToSettings: true,
      retryable: false,
    });
  });

  it("falls back to the quiet line for provider trouble and unknown errors", () => {
    const quiet = "The coach isn't available right now. Your entry is saved.";
    expect(coachFailureCopy("provider_down")?.message).toBe(quiet);
    expect(coachFailureCopy("malformed")?.message).toBe(quiet);
    expect(coachFailureCopy(null)?.message).toBe(quiet);
    expect(coachFailureCopy(null, "review")?.message).toBe(
      "The coach isn't available right now. Your review is saved.",
    );
  });

  it("has copy for every kind", () => {
    for (const kind of COACH_ERROR_KINDS) {
      const copy = coachFailureCopy(kind);
      if (copy) expect(copy.message.length).toBeGreaterThan(10);
    }
  });

  it("never uses exclamation marks", () => {
    for (const kind of COACH_ERROR_KINDS) {
      expect(coachFailureCopy(kind)?.message ?? "").not.toContain("!");
    }
  });
});

describe("helpers", () => {
  it("describes a paused coach", () => {
    expect(coachPausedCopy(null)).toBeNull();
    expect(coachPausedCopy("no_credit")).toContain("out of credit");
  });

  it("pauses automatic notes only for credit and spend caps (§7.5)", () => {
    expect(automaticPausedCopy("no_credit")).toContain("out of credit");
    expect(automaticPausedCopy("spend_cap")).toContain("spend limit");
    for (const kind of [null, "invalid_key", "no_access", "rate_limited"] as const) {
      expect(automaticPausedCopy(kind)).toBeNull();
    }
  });

  it("formats cents", () => {
    expect(formatCents(42)).toBe("$0.42");
    expect(formatCents(300)).toBe("$3.00");
  });
});
