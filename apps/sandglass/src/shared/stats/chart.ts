/**
 * Pure chart geometry for the Stats page (no DOM): scales, ticks and how a
 * bar splits into credited parts and overtime. Unit-tested in
 * test/unit/stats-geometry.test.ts.
 */

import type { StatsBucketDto } from "../api/stats";
import { HOUR } from "../domain";

/** A clean axis maximum and its ticks, in ms. */
export interface Scale {
  maxMs: number;
  ticks: number[];
}

/**
 * Ticks every 1, 2, 3, 5, 10, 20… hours so there are at most `maxTicks`
 * steps above zero, and the top tick is at or above `valueMs`.
 */
export function niceScale(valueMs: number, maxTicks = 4): Scale {
  const steps = [1, 2, 3, 5, 10, 20, 25, 50, 100, 200, 500, 1000];
  const hours = Math.max(valueMs / HOUR, 1);
  const step = steps.find((s) => Math.ceil(hours / s) <= maxTicks) ?? steps[steps.length - 1] ?? 1;
  const top = Math.max(1, Math.ceil(hours / step)) * step;
  const ticks: number[] = [];
  for (let h = 0; h <= top; h += step) ticks.push(h * HOUR);
  return { maxMs: top * HOUR, ticks };
}

/** A padded range for a signed line, always including zero. */
export function signedScale(values: readonly number[]): { minMs: number; maxMs: number } {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const pad = Math.max((hi - lo) * 0.1, HOUR / 2);
  return { minMs: lo < 0 ? lo - pad : 0, maxMs: hi + pad };
}

export type PartKind = "override" | "work" | "allowance" | "over";

export interface BarPart {
  kind: PartKind;
  fromMs: number;
  toMs: number;
}

/**
 * One bar, bottom up: override credit (PTO, sick), worked time, then the
 * lunch allowance; whatever rises above the target becomes overtime. Parts
 * of zero length are left out.
 */
export function barParts(
  b: Pick<StatsBucketDto, "targetMs" | "workedMs" | "allowanceMs" | "overrideCreditMs">,
): BarPart[] {
  const order: [PartKind, number][] = [
    ["override", b.overrideCreditMs],
    ["work", b.workedMs],
    ["allowance", b.allowanceMs],
  ];
  const out: BarPart[] = [];
  let at = 0;
  for (const [kind, ms] of order) {
    if (ms <= 0) continue;
    const end = at + ms;
    if (at < b.targetMs) out.push({ kind, fromMs: at, toMs: Math.min(end, b.targetMs) });
    if (end > b.targetMs) {
      const from = Math.max(at, b.targetMs);
      const last = out[out.length - 1];
      if (last?.kind === "over") last.toMs = end;
      else out.push({ kind: "over", fromMs: from, toMs: end });
    }
    at = end;
  }
  return out;
}

/** 0–100 for CSS, clamped. */
export function pct(ms: number, maxMs: number): number {
  if (maxMs <= 0) return 0;
  return Math.max(0, Math.min(100, (ms / maxMs) * 100));
}

/** Show every n-th x label so at most `max` labels fit. */
export function labelEvery(count: number, max: number): number {
  return Math.max(1, Math.ceil(count / max));
}

/** The index a key press moves to (arrows, Home, End), or null for other keys. */
export function stepIndex(key: string, index: number | null, count: number): number | null {
  if (count === 0) return null;
  const last = count - 1;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return index === null ? 0 : Math.min(last, index + 1);
    case "ArrowLeft":
    case "ArrowUp":
      return index === null ? last : Math.max(0, index - 1);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}
