import { describe, expect, it } from "vitest";
import { packLane, type Span } from "../../src/shared/layout";

const span = (id: string, start: number, end: number, createdAt = 0): Span => ({
  id,
  start,
  end,
  createdAt,
});

/** Deterministic PRNG (mulberry32) so failures are reproducible. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function maxOverlap(spans: readonly Span[]): number {
  let best = 0;
  const lastDay = Math.max(-1, ...spans.map((s) => s.end));
  for (let day = 0; day <= lastDay; day++) {
    best = Math.max(best, spans.filter((s) => s.start <= day && day <= s.end).length);
  }
  return best;
}

describe("packLane", () => {
  it("handles an empty lane", () => {
    const { trackOf, trackCount } = packLane([]);
    expect(trackCount).toBe(0);
    expect(trackOf.size).toBe(0);
  });

  it("puts non-overlapping spans on a single track", () => {
    const { trackOf, trackCount } = packLane([span("a", 0, 1), span("b", 2, 4), span("c", 5, 5)]);
    expect(trackCount).toBe(1);
    expect([...trackOf.values()]).toEqual([0, 0, 0]);
  });

  it("treats end as inclusive: touching spans overlap", () => {
    const { trackOf, trackCount } = packLane([span("a", 0, 2), span("b", 2, 3)]);
    expect(trackCount).toBe(2);
    expect(trackOf.get("a")).toBe(0);
    expect(trackOf.get("b")).toBe(1);
  });

  it("stacks fully overlapping spans", () => {
    const { trackOf, trackCount } = packLane([span("a", 0, 4), span("b", 1, 2), span("c", 2, 3)]);
    expect(trackCount).toBe(3);
    expect(new Set(trackOf.values()).size).toBe(3);
  });

  it("reuses the lowest free track", () => {
    // a: 0-1 (t0), b: 0-4 (longer → t0 first), so a → t1; c: 2-3 reuses t1.
    const { trackOf, trackCount } = packLane([span("a", 0, 1), span("b", 0, 4), span("c", 2, 3)]);
    expect(trackCount).toBe(2);
    expect(trackOf.get("b")).toBe(0);
    expect(trackOf.get("a")).toBe(1);
    expect(trackOf.get("c")).toBe(1);
  });

  it("puts longer spans first when they start together", () => {
    const { trackOf } = packLane([span("short", 3, 3), span("long", 3, 7)]);
    expect(trackOf.get("long")).toBe(0);
    expect(trackOf.get("short")).toBe(1);
  });

  it("breaks ties by createdAt, then id", () => {
    const byCreated = packLane([span("x", 0, 2, 20), span("y", 0, 2, 10)]);
    expect(byCreated.trackOf.get("y")).toBe(0);
    expect(byCreated.trackOf.get("x")).toBe(1);

    const byId = packLane([span("b", 0, 2, 5), span("a", 0, 2, 5)]);
    expect(byId.trackOf.get("a")).toBe(0);
    expect(byId.trackOf.get("b")).toBe(1);
  });

  it("is independent of input order", () => {
    const spans = [
      span("a", 0, 3, 1),
      span("b", 1, 1, 2),
      span("c", 1, 5, 3),
      span("d", 4, 6, 4),
      span("e", 0, 3, 1),
    ];
    const expected = packLane(spans).trackOf;
    const random = rng(7);
    for (let i = 0; i < 20; i++) {
      const shuffled = [...spans].sort(() => random() - 0.5);
      expect(packLane(shuffled).trackOf).toEqual(expected);
    }
  });

  it("does not mutate its input", () => {
    const spans = [span("b", 2, 3), span("a", 0, 1)];
    packLane(spans);
    expect(spans.map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("property: valid packing with trackCount equal to max overlap", () => {
    const random = rng(42);
    for (let round = 0; round < 300; round++) {
      const n = Math.floor(random() * 12);
      const spans: Span[] = [];
      for (let i = 0; i < n; i++) {
        const start = Math.floor(random() * 20);
        const end = start + Math.floor(random() * 6);
        spans.push(span(`s${i}`, start, end, Math.floor(random() * 5)));
      }
      const { trackOf, trackCount } = packLane(spans);

      expect(trackOf.size).toBe(n);
      expect(trackCount).toBe(maxOverlap(spans));
      for (const s of spans) {
        const t = trackOf.get(s.id) ?? -1;
        expect(t).toBeGreaterThanOrEqual(0);
        expect(t).toBeLessThan(trackCount);
      }
      // No two spans on the same track overlap.
      for (const a of spans) {
        for (const b of spans) {
          if (a.id < b.id && trackOf.get(a.id) === trackOf.get(b.id)) {
            expect(a.end < b.start || b.end < a.start, `${a.id}/${b.id} round ${round}`).toBe(true);
          }
        }
      }
    }
  });
});
