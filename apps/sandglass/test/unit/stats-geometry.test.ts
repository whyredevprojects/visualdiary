import { describe, expect, it } from "vitest";
import {
  barParts,
  labelEvery,
  niceScale,
  pct,
  signedScale,
  stepIndex,
} from "../../src/shared/stats/chart";
import { H } from "./domain-fixtures";

describe("niceScale", () => {
  it("picks clean hour ticks with the top at or above the value", () => {
    expect(niceScale(H(9)).ticks).toEqual([0, H(3), H(6), H(9)]);
    expect(niceScale(H(10)).maxMs).toBe(H(12));
    expect(niceScale(H(43)).ticks).toEqual([0, H(20), H(40), H(60)]);
    expect(niceScale(0).maxMs).toBe(H(1));
  });
});

describe("barParts", () => {
  it("stacks override, work and allowance below the target", () => {
    expect(
      barParts({ targetMs: H(9), workedMs: H(8), allowanceMs: H(0, 30), overrideCreditMs: 0 }),
    ).toEqual([
      { kind: "work", fromMs: 0, toMs: H(8) },
      { kind: "allowance", fromMs: H(8), toMs: H(8, 30) },
    ]);
  });

  it("turns anything above the target into one overtime part", () => {
    expect(
      barParts({ targetMs: H(9), workedMs: H(9), allowanceMs: H(0, 30), overrideCreditMs: 0 }),
    ).toEqual([
      { kind: "work", fromMs: 0, toMs: H(9) },
      { kind: "over", fromMs: H(9), toMs: H(9, 30) },
    ]);
    expect(barParts({ targetMs: 0, workedMs: H(2), allowanceMs: 0, overrideCreditMs: 0 })).toEqual([
      { kind: "over", fromMs: 0, toMs: H(2) },
    ]);
  });

  it("puts PTO credit at the bottom", () => {
    expect(
      barParts({ targetMs: H(9), workedMs: 0, allowanceMs: 0, overrideCreditMs: H(9) }),
    ).toEqual([{ kind: "override", fromMs: 0, toMs: H(9) }]);
  });
});

describe("helpers", () => {
  it("clamps percentages and spaces labels", () => {
    expect(pct(H(12), H(9))).toBe(100);
    expect(pct(H(3), 0)).toBe(0);
    expect(labelEvery(31, 10)).toBe(4);
    expect(labelEvery(7, 7)).toBe(1);
  });

  it("keeps zero inside a signed scale", () => {
    const s = signedScale([-H(2), H(1)]);
    expect(s.minMs).toBeLessThan(-H(2));
    expect(s.maxMs).toBeGreaterThan(H(1));
    expect(signedScale([H(1)]).minMs).toBe(0);
  });

  it("moves the active index with the keyboard", () => {
    expect(stepIndex("ArrowRight", null, 5)).toBe(0);
    expect(stepIndex("ArrowLeft", null, 5)).toBe(4);
    expect(stepIndex("ArrowRight", 4, 5)).toBe(4);
    expect(stepIndex("End", 0, 5)).toBe(4);
    expect(stepIndex("a", 0, 5)).toBeNull();
    expect(stepIndex("Home", null, 0)).toBeNull();
  });
});
