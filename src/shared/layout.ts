/**
 * Lane packing for the diary board.
 *
 * Each person's row is split into horizontal "tracks". An entry occupies a
 * contiguous range of day columns; entries that overlap in time must sit on
 * different tracks. This is interval partitioning, and the greedy algorithm
 * (process by start, reuse the lowest free track) is optimal: it uses exactly
 * as many tracks as the maximum number of entries overlapping on one day.
 */

export interface Span {
  id: string;
  /** Inclusive column index of the first day. */
  start: number;
  /** Inclusive column index of the last day. */
  end: number;
  /** Tie-breaker so the layout is stable across renders. */
  createdAt: number;
}

export interface PackedLane {
  trackOf: Map<string, number>;
  trackCount: number;
}

export function packLane(spans: readonly Span[]): PackedLane {
  const ordered = [...spans].sort(
    (a, b) =>
      a.start - b.start ||
      // Longer spans first so they settle on the top tracks.
      b.end - b.start - (a.end - a.start) ||
      a.createdAt - b.createdAt ||
      a.id.localeCompare(b.id),
  );

  const trackEnds: number[] = [];
  const trackOf = new Map<string, number>();
  for (const span of ordered) {
    let track = trackEnds.findIndex((end) => end < span.start);
    if (track === -1) {
      track = trackEnds.length;
      trackEnds.push(span.end);
    } else {
      trackEnds[track] = span.end;
    }
    trackOf.set(span.id, track);
  }
  return { trackOf, trackCount: trackEnds.length };
}
