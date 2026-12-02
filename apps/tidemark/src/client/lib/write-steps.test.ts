import { describe, expect, it } from "vitest";
import type { EntryDto } from "../../shared/api";
import { DEFAULT_ROUTINE } from "../../shared/domain";
import {
  buildSteps,
  clampStep,
  completionLine,
  emptyDraft,
  hasText,
  morningForm,
  sameDraft,
  showCounter,
  stoneLabel,
  withoutEndPunctuation,
} from "./write-steps";

const evening = (doDifferently: string): EntryDto => ({
  id: "e1",
  date: "2026-11-27",
  type: "evening",
  form: null,
  wentWell: "Shipped",
  didntGo: "",
  doDifferently,
  intentionOutcome: null,
  feel: 4,
  status: "done",
  backfilled: false,
  private: false,
  createdAt: 0,
  updatedAt: 0,
  completedAt: 0,
});

describe("buildSteps", () => {
  it("asks three questions in the full morning, adjusting 'yesterday'", () => {
    const steps = buildSteps("morning", { intention: null, lastDayPhrase: "on Friday" });
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatchObject({ kind: "text", prompt: "What went well on Friday?" });
    expect(steps[2]).toMatchObject({ field: "doDifferently", max: 200 });
  });

  it("keeps 'yesterday' when it was yesterday", () => {
    const steps = buildSteps("morning", { intention: null, lastDayPhrase: "yesterday" });
    expect(steps[0]).toMatchObject({ prompt: "What went well yesterday?" });
  });

  it("adds the intention check only when there is an intention", () => {
    const without = buildSteps("evening", { intention: null, lastDayPhrase: "yesterday" });
    expect(without.map((s) => s.kind)).toEqual(["text", "text", "text", "feel"]);

    const withIntention = buildSteps("evening", {
      intention: { text: "Ship the API", source: "morning", fromDate: "2026-11-30" },
      lastDayPhrase: "yesterday",
    });
    expect(withIntention.map((s) => s.kind)).toEqual([
      "text",
      "text",
      "text",
      "intentionCheck",
      "feel",
    ]);
    expect(withIntention[3]).toMatchObject({ lead: "This morning you set:" });
  });
});

describe("drafts", () => {
  it("needs at least one non-empty text field", () => {
    expect(hasText(emptyDraft())).toBe(false);
    expect(hasText({ ...emptyDraft(), feel: 3 })).toBe(false);
    expect(hasText({ ...emptyDraft(), didntGo: " x " })).toBe(true);
  });

  it("compares drafts by value", () => {
    expect(sameDraft(emptyDraft(), emptyDraft())).toBe(true);
    expect(sameDraft(emptyDraft(), { ...emptyDraft(), feel: 2 })).toBe(false);
  });

  it("picks the morning form", () => {
    expect(morningForm(null, null)).toBe("full");
    expect(morningForm(evening(""), null)).toBe("full");
    expect(morningForm(evening("Start with the review"), null)).toBe("short");
    expect(morningForm(evening("x"), { ...evening("y"), type: "morning", form: "full" })).toBe(
      "full",
    );
  });
});

describe("small rules", () => {
  it("shows the counter in the last 100 characters", () => {
    expect(showCounter(99, 200)).toBe(false);
    expect(showCounter(100, 200)).toBe(true);
  });

  it("clamps step indexes", () => {
    expect(clampStep(-1, [1, 2])).toBe(0);
    expect(clampStep(5, [1, 2])).toBe(1);
  });

  it("chooses the completion line", () => {
    const routine = DEFAULT_ROUTINE;
    expect(
      completionLine("morning", { weekReviewOpen: true, isLastWorkingDayOfWeek: true, routine }),
    ).toBe("Intention set. See you this evening.");
    expect(
      completionLine("evening", { weekReviewOpen: false, isLastWorkingDayOfWeek: false, routine }),
    ).toBe("That's today. Rest well.");
    expect(
      completionLine("evening", { weekReviewOpen: true, isLastWorkingDayOfWeek: true, routine }),
    ).toBe("That's the week's last entry. The review is open when you want it.");
  });

  it("drops 'See you this evening.' when the evening is optional", () => {
    const routine = { ...DEFAULT_ROUTINE, evening: false };
    expect(
      completionLine("morning", { weekReviewOpen: false, isLastWorkingDayOfWeek: false, routine }),
    ).toBe("Intention set.");
    // The morning is the week's last routine entry, so it mentions the review.
    expect(
      completionLine("morning", { weekReviewOpen: true, isLastWorkingDayOfWeek: true, routine }),
    ).toBe("Intention set. The review is open when you want it.");
    // An evening written anyway closes the day as usual.
    expect(
      completionLine("evening", { weekReviewOpen: false, isLastWorkingDayOfWeek: true, routine }),
    ).toBe("That's today. Rest well.");
  });

  it("doesn't mention the review when the weekly review is optional", () => {
    const routine = { ...DEFAULT_ROUTINE, weekly: false };
    expect(
      completionLine("evening", { weekReviewOpen: true, isLastWorkingDayOfWeek: true, routine }),
    ).toBe("That's today. Rest well.");
    expect(
      completionLine("morning", {
        weekReviewOpen: true,
        isLastWorkingDayOfWeek: true,
        routine: { ...routine, evening: false },
      }),
    ).toBe("Intention set.");
  });

  it("trims end punctuation from quoted intentions", () => {
    expect(withoutEndPunctuation("Ask Sam about CI. ")).toBe("Ask Sam about CI");
    expect(withoutEndPunctuation("Really?!")).toBe("Really");
    expect(withoutEndPunctuation("No dot")).toBe("No dot");
  });

  it("names the stones", () => {
    expect(stoneLabel(1)).toBe("1 of 5, Rough");
    expect(stoneLabel(3)).toBe("3 of 5");
    expect(stoneLabel(5)).toBe("5 of 5, Good");
  });
});
