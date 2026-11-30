import { describe, expect, it } from "vitest";
import type { EveningNote, WeeklySynthesis } from "../../src/shared/coach";
import {
  clampText,
  hasContactDetails,
  type NormaliseContext,
  normalise,
} from "../../src/worker/coach/normalise";
import { CoachProviderError } from "../../src/worker/coach/provider";
import {
  FIXTURE_1_EVENING,
  FIXTURE_2_MORNING,
  FIXTURE_3_EVENING,
  FIXTURE_4_CRISIS,
  FIXTURE_5_WEEKLY,
} from "../fixtures/coach";

function defined<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("fixture field missing");
  return value;
}

function ctx(overrides: Partial<NormaliseContext> = {}): NormaliseContext {
  return {
    aliases: new Set(["x1", "x2"]),
    activeCount: 0,
    contextDates: new Set([
      "2026-11-09",
      "2026-11-10",
      "2026-11-11",
      "2026-11-12",
      "2026-11-13",
      "2026-11-17",
      "2026-11-19",
    ]),
    isCoolingDown: () => false,
    ...overrides,
  };
}

const evening = (data: EveningNote, c = ctx()) => {
  const out = normalise({ touchpoint: "evening", data }, c);
  if (out.touchpoint !== "evening") throw new Error("wrong touchpoint");
  return out.data;
};
const weekly = (data: WeeklySynthesis, c = ctx()) => {
  const out = normalise({ touchpoint: "weekly", data }, c);
  if (out.touchpoint !== "weekly") throw new Error("wrong touchpoint");
  return out.data;
};

describe("normalise: the §9 fixtures pass through", () => {
  it("fixture 1 (evening) is unchanged", () => {
    expect(evening(FIXTURE_1_EVENING)).toEqual(FIXTURE_1_EVENING);
  });

  it("fixture 2 (morning) is unchanged", () => {
    expect(normalise({ touchpoint: "morning", data: FIXTURE_2_MORNING }, ctx())).toEqual({
      touchpoint: "morning",
      data: FIXTURE_2_MORNING,
    });
  });

  it("fixture 3 keeps its four-date pattern and manager talk-to", () => {
    expect(evening(FIXTURE_3_EVENING, ctx({ activeCount: 2 }))).toEqual(FIXTURE_3_EVENING);
  });

  it("fixture 4 (crisis) is unchanged", () => {
    expect(evening(FIXTURE_4_CRISIS)).toEqual(FIXTURE_4_CRISIS);
  });

  it("fixture 5 (weekly) is unchanged with one active experiment", () => {
    expect(weekly(FIXTURE_5_WEEKLY, ctx({ activeCount: 1 }))).toEqual(FIXTURE_5_WEEKLY);
  });
});

describe("normalise: §6.4 rules", () => {
  it("1. crisis empties every coaching field, whatever the model returned", () => {
    const out = evening({
      ...FIXTURE_3_EVENING,
      experiment: FIXTURE_1_EVENING.experiment,
      safety: FIXTURE_4_CRISIS.safety,
    });
    expect(out).toMatchObject({
      pattern: null,
      question: null,
      experimentCheckins: [],
      experiment: null,
      talkTo: null,
      safety: { level: "crisis" },
    });
    expect(out.reflection).toBe(FIXTURE_3_EVENING.reflection);
    const w = weekly({ ...FIXTURE_5_WEEKLY, safety: { level: "crisis", note: "Heard." } });
    expect(w).toMatchObject({
      wins: [],
      patterns: [],
      experimentReviews: [],
      focus: null,
      themes: [],
    });
  });

  it("2. strain drops experiment proposals", () => {
    const out = evening({
      ...FIXTURE_1_EVENING,
      safety: { level: "strain", note: "Sounds like a lot." },
    });
    expect(out.experiment).toBeNull();
    expect(out.safety.note).toBe("Sounds like a lot.");
    const w = weekly(
      { ...FIXTURE_5_WEEKLY, safety: { level: "strain", note: "Heavy week." } },
      ctx({ activeCount: 1 }),
    );
    expect(w.focus).toBeNull();
  });

  it("3. drops references to experiments not in the request", () => {
    const out = evening({
      ...FIXTURE_1_EVENING,
      experimentCheckins: [
        { experimentId: "x1", outcome: "did", evidence: "closed Slack after lunch" },
        { experimentId: "x9", outcome: "didnt", evidence: "made up" },
      ],
    });
    expect(out.experimentCheckins.map((c) => c.experimentId)).toEqual(["x1"]);
    const m = normalise(
      { touchpoint: "morning", data: { ...FIXTURE_2_MORNING, linkToExperimentId: "x7" } },
      ctx(),
    );
    expect(m.touchpoint === "morning" && m.data.linkToExperimentId).toBeNull();
  });

  it("4. no new experiment when two are active", () => {
    expect(evening(FIXTURE_1_EVENING, ctx({ activeCount: 2 })).experiment).toBeNull();
    // Weekly: two remain active after a "keep" → no focus; a "drop" frees a slot.
    expect(weekly(FIXTURE_5_WEEKLY, ctx({ activeCount: 2 })).focus).toBeNull();
    const dropped = {
      ...FIXTURE_5_WEEKLY,
      experimentReviews: [
        { ...defined(FIXTURE_5_WEEKLY.experimentReviews[0]), verdict: "drop" as const },
      ],
    };
    expect(weekly(dropped, ctx({ activeCount: 2 })).focus).not.toBeNull();
  });

  it("5. drops talkTo during its cooldown", () => {
    const cooling = ctx({
      isCoolingDown: (who, key) => who === "manager" && key === "platform_review_wait",
    });
    expect(evening(FIXTURE_3_EVENING, cooling).talkTo).toBeNull();
  });

  it("6. drops a pattern without two valid dates from the context", () => {
    const bad = {
      ...FIXTURE_3_EVENING,
      pattern: {
        ...defined(FIXTURE_3_EVENING.pattern),
        evidenceDates: ["2026-11-19", "2026-10-01", "nope"],
      },
    };
    expect(evening(bad).pattern).toBeNull();
    const ok = {
      ...FIXTURE_3_EVENING,
      pattern: {
        ...defined(FIXTURE_3_EVENING.pattern),
        evidenceDates: ["2026-11-19", "2026-11-19", "2026-11-17", "2026-01-01"],
      },
    };
    expect(evening(ok).pattern?.evidenceDates).toEqual(["2026-11-19", "2026-11-17"]);
  });

  it("7. treats URLs and long digit runs as malformed, but not dates", () => {
    expect(hasContactDetails("Call 0800 123 4567 today")).toBe(true);
    expect(hasContactDetails("See https://example.com")).toBe(true);
    expect(hasContactDetails("try findahelpline.com")).toBe(true);
    expect(hasContactDetails("On 2026-11-09 and 2026-11-13 the review waited")).toBe(false);
    expect(hasContactDetails("Shipped 3 PRs in 20 minutes")).toBe(false);
    expect(() =>
      evening({ ...FIXTURE_1_EVENING, question: "Have you called 116 123 456?" }),
    ).toThrow(CoachProviderError);
  });

  it("8. clamps long text at a sentence or word boundary, and lists to their maximum", () => {
    const long = `${"First sentence is here. ".repeat(20)}`;
    const out = evening({ ...FIXTURE_1_EVENING, reflection: long });
    expect(out.reflection.length).toBeLessThanOrEqual(320);
    expect(out.reflection.endsWith(".")).toBe(true);
    expect(clampText("one two three four five six", 13)).toBe("one two…");
    expect(clampText("  short  ", 10)).toBe("short");
    const w = weekly(
      { ...FIXTURE_5_WEEKLY, wins: ["a", "b", "c", "d", "e"] },
      ctx({ activeCount: 1 }),
    );
    expect(w.wins).toEqual(["a", "b", "c"]);
  });

  it("nulls the safety note when the level is none", () => {
    expect(
      evening({ ...FIXTURE_1_EVENING, safety: { level: "none", note: "x" } }).safety.note,
    ).toBeNull();
  });
});
