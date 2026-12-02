/** "Started earlier" one-tap choices (pure; shown by features/now/StartedEarlier.tsx). */

import { type Instant, MINUTE } from "../domain";

export interface EarlierOption {
  key: string;
  label: string;
  at: Instant;
}

/** The one-tap choices still in the past and after `notBefore` (the last clock-out). */
export function earlierOptions(
  now: Instant,
  expectedStart: Instant | null,
  notBefore: Instant | null,
  clock: (at: Instant) => string,
): EarlierOption[] {
  const out: EarlierOption[] = [];
  if (expectedStart !== null && expectedStart < now) {
    out.push({
      key: "scheduled",
      label: `At the scheduled start · ${clock(expectedStart)}`,
      at: expectedStart,
    });
  }
  for (const minutes of [15, 30]) {
    const at = now - minutes * MINUTE;
    out.push({ key: `m${minutes}`, label: `${minutes} minutes ago · ${clock(at)}`, at });
  }
  return out.filter((o) => notBefore === null || o.at > notBefore);
}
